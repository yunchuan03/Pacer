from collections import Counter
from typing import Any, Mapping, Optional, Sequence
from sqlalchemy.orm import Session
import json

from app.db.models import UserDB, ProjectDB, ProjectPhaseDB, TaskDB, TaskDependencyDB
from app.db.models.projectdb import TaskLaunchLinkDB
from app.models.user import User
from app.models.project import Project, ProjectPhase
from app.models.task import Task, TaskDependency, Subtask, TaskWithSubtasks
from app.models.common import PhaseStatus, ProjectType, ProjectStatus, Priority, TaskStatus

def db_user_to_model(db_user: UserDB) -> User:
    return User(
        id=db_user.id,
        username=db_user.username,
        email=db_user.email,
        created_at=db_user.created_at
    )

def db_phase_to_model(
    db_phase: ProjectPhaseDB,
    tasks: Optional[Sequence[Any]] = None,
) -> ProjectPhase:
    """将数据库阶段模型转换为 Pydantic 模型并计算阶段进度。"""
    if tasks is None:
        loaded_phase_tasks = db_phase.__dict__.get("tasks") if hasattr(db_phase, "__dict__") else None
        tasks = loaded_phase_tasks if isinstance(loaded_phase_tasks, (list, tuple)) else ()

    completed_tasks = sum(
        1 for task in tasks if _is_completed(task.status)
    )
    return _phase_with_counts(db_phase, len(tasks), completed_tasks)


def _is_completed(status: Any) -> bool:
    return (status.value if hasattr(status, "value") else str(status)).lower() == TaskStatus.COMPLETED.value


def _phase_with_counts(db_phase: ProjectPhaseDB, total_tasks: int, completed_tasks: int) -> ProjectPhase:
    progress = round((completed_tasks / total_tasks) * 100, 2) if total_tasks > 0 else 0.0

    raw_status = getattr(db_phase, "status", None)
    status_value = raw_status.value if hasattr(raw_status, "value") else (raw_status or PhaseStatus.OUTLINE.value)
    is_expanded = bool(getattr(db_phase, "is_expanded", False))
    if is_expanded and total_tasks > 0 and completed_tasks == total_tasks:
        status_value = PhaseStatus.COMPLETED.value
    elif is_expanded and status_value == PhaseStatus.OUTLINE.value:
        status_value = PhaseStatus.ACTIVE.value

    return ProjectPhase(
        id=db_phase.id,
        project_id=db_phase.project_id,
        title=db_phase.title,
        description=getattr(db_phase, "description", None),
        deliverable=getattr(db_phase, "deliverable", None),
        order=getattr(db_phase, "order", 1) or 1,
        estimated_hours=float(getattr(db_phase, "estimated_hours", 0) or 0),
        status=PhaseStatus(status_value),
        is_expanded=is_expanded,
        total_tasks=total_tasks,
        completed_tasks=completed_tasks,
        progress=progress,
        created_at=db_phase.created_at,
        updated_at=db_phase.updated_at,
    )


def db_project_to_model(
    db_project: ProjectDB,
    db: Optional[Session] = None,
    *,
    task_counts: Optional[Mapping[tuple[Optional[int], TaskStatus], int]] = None,
) -> Project:
    """将数据库项目模型转换为Pydantic模型，并计算统计信息"""
    loaded_tasks = db_project.__dict__.get("tasks") if hasattr(db_project, "__dict__") else None
    if task_counts is None:
        if isinstance(loaded_tasks, (list, tuple)):
            tasks = loaded_tasks
        elif db is not None:
            tasks = db.query(TaskDB).filter(TaskDB.project_id == db_project.id).all()
        else:
            tasks = getattr(db_project, "tasks", []) or []
        task_counts = Counter((getattr(task, "phase_id", None), task.status) for task in tasks)

    loaded_phases = db_project.__dict__.get("phases") if hasattr(db_project, "__dict__") else None
    if isinstance(loaded_phases, (list, tuple)):
        raw_phases = loaded_phases
    elif loaded_tasks is None and db is not None:
        raw_phases = (
            db.query(ProjectPhaseDB)
            .filter(ProjectPhaseDB.project_id == db_project.id)
            .order_by(ProjectPhaseDB.order, ProjectPhaseDB.id)
            .all()
        )
    else:
        raw_phases = []

    counts_by_status = Counter()
    phase_totals = Counter()
    phase_completed = Counter()
    for (phase_id, status), count in task_counts.items():
        counts_by_status[status] += count
        if isinstance(phase_id, int):
            phase_totals[phase_id] += count
            if _is_completed(status):
                phase_completed[phase_id] += count

    phases = [
        _phase_with_counts(db_phase, phase_totals[db_phase.id], phase_completed[db_phase.id])
        for db_phase in sorted(raw_phases, key=lambda p: (getattr(p, "order", 0) or 0, getattr(p, "id", 0) or 0))
    ]

    total_tasks = sum(counts_by_status.values())
    completed_tasks = counts_by_status[TaskStatus.COMPLETED]
    progress = round((completed_tasks / total_tasks) * 100, 2) if total_tasks else 0.0

    return Project(
        id=db_project.id,
        user_id=db_project.user_id,
        name=db_project.name,
        description=db_project.description,
        type=ProjectType(db_project.type) if db_project.type else ProjectType.OTHER, # Add type mapping
        status=ProjectStatus(db_project.status) if db_project.status else ProjectStatus.IN_PROGRESS, # Ensure correct mapping
        priority=Priority(db_project.priority) if db_project.priority else Priority.MEDIUM,
        start_date=db_project.start_date,
        end_date=db_project.end_date,
        total_estimated_hours=db_project.total_estimated_hours,
        success_metrics=db_project.success_metrics,
        created_at=db_project.created_at,
        updated_at=db_project.updated_at,
        total_tasks=total_tasks,
        completed_tasks=completed_tasks,
        in_progress_tasks=counts_by_status[TaskStatus.IN_PROGRESS],
        pending_tasks=counts_by_status[TaskStatus.PENDING],
        progress=progress,
        phases=phases,
    )

def db_subtask_to_model(db_subtask: TaskDB) -> Subtask:
    return Subtask(
        id=db_subtask.id,
        task_id=db_subtask.task_id,
        title=db_subtask.title,
        description=db_subtask.description,
        status=TaskStatus(db_subtask.status) if db_subtask.status else TaskStatus.PENDING,
        estimated_hours=db_subtask.estimated_hours,
        remaining_minutes=vars(db_subtask).get("remaining_minutes"),
        defer_until=vars(db_subtask).get("defer_until"),
        order=db_subtask.order or 1,
        created_at=db_subtask.created_at,
        updated_at=db_subtask.updated_at
    )

def db_task_to_model(
    db_task: TaskDB,
    with_subtasks: bool = False,
    visible_subtasks: Optional[Sequence[Any]] = None,
    is_overdue_scheduled: bool = False,
) -> Task | TaskWithSubtasks:
    """将数据库任务模型转换为Pydantic模型"""
    # 处理learning_resources字段的反序列化
    learning_resources = []
    if db_task.learning_resources:
        if isinstance(db_task.learning_resources, str):
            try:
                learning_resources = json.loads(db_task.learning_resources)
            except (json.JSONDecodeError, TypeError):
                # 如果解析失败，按行分割
                learning_resources = [line.strip() for line in db_task.learning_resources.split('\n') if line.strip()]
        elif isinstance(db_task.learning_resources, list):
            learning_resources = db_task.learning_resources

    # 确保状态被正确处理，无论是字符串还是枚举成员
    task_status = db_task.status
    if not isinstance(task_status, TaskStatus):
        task_status = TaskStatus(task_status) if task_status else TaskStatus.PENDING

    raw_phase_id = db_task.__dict__.get("phase_id") if hasattr(db_task, "__dict__") else None
    phase_id = raw_phase_id if isinstance(raw_phase_id, int) else None
    loaded_phase = db_task.__dict__.get("phase") if hasattr(db_task, "__dict__") else None
    phase_title = getattr(loaded_phase, "title", None) if loaded_phase is not None else None
    phase_order = getattr(loaded_phase, "order", None) if loaded_phase is not None else None
    if not isinstance(phase_title, str):
        phase_title = None
    if not isinstance(phase_order, int):
        phase_order = None

    loaded_project = db_task.__dict__.get("project") if hasattr(db_task, "__dict__") else None
    project_name = getattr(loaded_project, "name", None) if loaded_project is not None else None
    raw_project_priority = getattr(loaded_project, "priority", None) if loaded_project is not None else None
    project_priority = (
        raw_project_priority.value
        if hasattr(raw_project_priority, "value")
        else (raw_project_priority if isinstance(raw_project_priority, str) else None)
    )
    if not isinstance(project_name, str):
        project_name = None

    launch_link = getattr(db_task, "launch_link", None)
    task_data = {
        "id": db_task.id,
        "project_id": db_task.project_id,
        "project_name": project_name,
        "project_priority": project_priority,
        "phase_id": phase_id,
        "phase_title": phase_title,
        "phase_order": phase_order,
        "title": db_task.title,
        "description": db_task.description,
        "status": task_status,
        "estimated_hours": db_task.estimated_hours,
        "remaining_minutes": vars(db_task).get("remaining_minutes"),
        "defer_until": vars(db_task).get("defer_until"),
        "order": db_task.order or 1,
        "learning_resources": learning_resources,
        "launch_link": launch_link if isinstance(launch_link, TaskLaunchLinkDB) else None,
        "is_overdue_scheduled": bool(is_overdue_scheduled),
        "created_at": db_task.created_at,
        "updated_at": db_task.updated_at
    }

    if with_subtasks:
        if visible_subtasks is not None:
            resolved_subtasks = list(visible_subtasks)
        else:
            cached_visible = db_task.__dict__.get("_visible_subtasks") if hasattr(db_task, "__dict__") else None
            if isinstance(cached_visible, (list, tuple)):
                resolved_subtasks = list(cached_visible)
            else:
                resolved_subtasks = list(getattr(db_task, "subtasks", None) or [])
        subtasks = [db_subtask_to_model(sub) for sub in resolved_subtasks]
        return TaskWithSubtasks(**task_data, subtasks=subtasks)
    else:
        return Task(**task_data)


def db_task_dependency_to_model(db_dependency: TaskDependencyDB) -> TaskDependency:
    return TaskDependency(
        id=db_dependency.id,
        depends_on_id=db_dependency.depends_on_id
    )
