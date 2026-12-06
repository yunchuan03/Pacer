from datetime import date, datetime
from typing import Any, List, Optional

from sqlalchemy.orm import Session

from app.db.repositories.event import EventRepository
from app.db.repositories.phase import PhaseRepository
from app.db.repositories.project import ProjectRepository
from app.db.repositories.task import TaskRepository
from app.db.repositories.user import UserRepository
from app.db.utils import db_phase_to_model, db_project_to_model, db_task_to_model
from app.models.common import ProjectStatus, SourceType
from app.models.project import (
    CreatePhaseRequest,
    CreatePhaseResponse,
    CreateProjectRequest,
    ExpandPhaseRequest,
    ExpandPhaseResponse,
    GenerateNextPhaseRequest,
    Project,
    ProjectListResponse,
    ProjectPhase,
    UpdateProjectRequest,
)
from app.models.task import TaskListResponse, TaskSchedule


class ProjectService:
    """项目领域服务，负责项目校验、阶段展开、状态流转与列表统计装配。"""

    def __init__(
        self,
        db: Session,
        project_repo: Optional[ProjectRepository] = None,
        user_repo: Optional[UserRepository] = None,
        task_repo: Optional[TaskRepository] = None,
        phase_repo: Optional[PhaseRepository] = None,
    ):
        self.db = db
        self.project_repo = project_repo or ProjectRepository(db)
        self.user_repo = user_repo or UserRepository(db)
        self.task_repo = task_repo or TaskRepository(db)
        self.phase_repo = phase_repo or PhaseRepository(db)

    def create_project(self, request: CreateProjectRequest) -> Project:
        if not self.user_repo.get(id=request.user_id):
            raise LookupError("用户不存在")
        db_project = self.project_repo.create(obj_in=request, user_id=request.user_id)
        return db_project_to_model(db_project, self.db)

    def update_project_status(self, project_id: int, status: ProjectStatus) -> Optional[Project]:
        db_project = self.project_repo.update_status(project_id=project_id, status=status)
        if not db_project:
            return None
        return db_project_to_model(db_project, self.db)

    def list_projects(
        self,
        user_id: Optional[int] = None,
        status: Optional[str] = None,
    ) -> ProjectListResponse:
        if user_id and not self.user_repo.get(id=user_id):
            raise LookupError("用户不存在")

        projects = [
            db_project_to_model(project, task_counts=counts)
            for project, counts in self.project_repo.get_projects_with_task_counts(user_id or None, status)
        ]
        return ProjectListResponse(projects=projects, total_count=len(projects))

    def get_project(self, project_id: int) -> Optional[Project]:
        if hasattr(self.project_repo, "get_with_details"):
            db_project = self.project_repo.get_with_details(project_id=project_id)
        else:
            db_project = self.project_repo.get(project_id)
        if not db_project:
            return None
        return db_project_to_model(db_project, self.db)

    def get_project_phases(self, project_id: int) -> List[ProjectPhase]:
        if not self.project_repo.get(project_id):
            raise LookupError("项目未找到")
        db_phases = self.phase_repo.get_by_project(project_id=project_id)
        return [db_phase_to_model(db_phase) for db_phase in db_phases]

    def create_phase(self, *, project_id: int, request: CreatePhaseRequest) -> CreatePhaseResponse:
        db_project = self.project_repo.get(project_id)
        if not db_project:
            raise LookupError("项目未找到")

        db_phase = self.phase_repo.create_phase(
            project_id=project_id,
            title=request.title,
            description=request.description,
            deliverable=request.deliverable,
            estimated_hours=request.estimated_hours,
            order=request.order,
            is_expanded=False,
        )
        refreshed_phase = self.phase_repo.get_with_tasks(phase_id=db_phase.id) or db_phase
        refreshed_project = self.project_repo.get_with_details(project_id=project_id) or db_project
        return CreatePhaseResponse(
            phase=db_phase_to_model(refreshed_phase),
            project=db_project_to_model(refreshed_project, self.db),
        )

    async def generate_next_phase(
        self,
        *,
        project_id: int,
        ai_service: Any,
        request: Optional[GenerateNextPhaseRequest] = None,
    ) -> ExpandPhaseResponse:
        db_project = self.project_repo.get_with_details(project_id=project_id)
        if not db_project:
            raise LookupError("项目未找到")

        existing_phases = self.phase_repo.get_by_project(project_id=project_id)
        next_order = (max((p.order or 0 for p in existing_phases), default=0)) + 1
        all_phases = [
            {
                "order": p.order,
                "title": p.title,
                "description": p.description,
                "deliverable": p.deliverable,
                "estimated_hours": float(p.estimated_hours or 0),
                "is_expanded": bool(p.is_expanded),
                "status": p.status.value if hasattr(p.status, "value") else str(p.status),
            }
            for p in existing_phases
        ]
        existing_tasks_payload = [
            {
                "title": t.title,
                "phase_id": getattr(t, "phase_id", None),
                "status": t.status.value if hasattr(t.status, "value") else str(t.status),
            }
            for t in (getattr(db_project, "tasks", None) or [])
        ]
        auto_expand = True if request is None else bool(request.auto_expand)

        ai_phase, ai_tasks = await ai_service.generate_next_phase_with_ai(
            project_name=db_project.name,
            project_description=db_project.description or "",
            project_type=db_project.type.value if hasattr(db_project.type, "value") else str(db_project.type),
            all_phases=all_phases,
            existing_tasks=existing_tasks_payload,
            next_order=next_order,
            additional_context=request.additional_context if request else None,
            daily_hours=request.daily_hours if request else None,
            auto_expand=auto_expand,
        )

        db_phase = self.phase_repo.create_phase(
            project_id=project_id,
            title=ai_phase.title,
            description=ai_phase.description,
            deliverable=ai_phase.deliverable,
            estimated_hours=ai_phase.estimated_hours,
            order=next_order,
            is_expanded=bool(auto_expand and ai_tasks),
        )

        created_db_tasks = []
        if auto_expand and ai_tasks:
            tasks_to_create = []
            dependencies: list[tuple[int, int]] = []
            for ai_task in ai_tasks:
                task_dict = ai_task.model_dump()
                for dep_order in task_dict.get("dependencies", []):
                    dependencies.append((ai_task.order, dep_order))
                tasks_to_create.append(task_dict)

            created_db_tasks = self.phase_repo.create_tasks_for_phase(
                phase=db_phase,
                tasks_data=tasks_to_create,
                dependencies=dependencies,
            )

        refreshed_phase = self.phase_repo.get_with_tasks(phase_id=db_phase.id) or db_phase
        refreshed_project = self.project_repo.get_with_details(project_id=project_id) or db_project
        return ExpandPhaseResponse(
            phase=db_phase_to_model(refreshed_phase),
            created_tasks=[db_task_to_model(t, with_subtasks=True) for t in created_db_tasks],
            project=db_project_to_model(refreshed_project, self.db),
        )

    async def expand_phase(
        self,
        *,
        project_id: int,
        phase_id: int,
        ai_service: Any,
        request: Optional[ExpandPhaseRequest] = None,
    ) -> ExpandPhaseResponse:
        db_project = self.project_repo.get_with_details(project_id=project_id)
        if not db_project:
            raise LookupError("项目未找到")

        db_phase = self.phase_repo.get_with_tasks(phase_id=phase_id)
        if not db_phase or db_phase.project_id != project_id:
            raise LookupError("项目阶段未找到")

        if db_phase.is_expanded and getattr(db_phase, "tasks", None):
            raise ValueError("该阶段已展开任务，无需重复生成")

        all_phases = [
            {
                "order": p.order,
                "title": p.title,
                "description": p.description,
                "deliverable": p.deliverable,
                "estimated_hours": float(p.estimated_hours or 0),
                "is_expanded": bool(p.is_expanded),
            }
            for p in self.phase_repo.get_by_project(project_id=project_id)
        ]
        target_phase_payload = {
            "order": db_phase.order,
            "title": db_phase.title,
            "description": db_phase.description,
            "deliverable": db_phase.deliverable,
            "estimated_hours": float(db_phase.estimated_hours or 0),
        }
        existing_tasks_payload = [
            {
                "title": t.title,
                "phase_id": getattr(t, "phase_id", None),
                "status": t.status.value if hasattr(t.status, "value") else str(t.status),
            }
            for t in (getattr(db_project, "tasks", None) or [])
        ]

        ai_tasks = await ai_service.expand_phase_tasks_with_ai(
            project_name=db_project.name,
            project_description=db_project.description or "",
            project_type=db_project.type.value if hasattr(db_project.type, "value") else str(db_project.type),
            all_phases=all_phases,
            target_phase=target_phase_payload,
            existing_tasks=existing_tasks_payload,
            additional_context=request.additional_context if request else None,
            daily_hours=request.daily_hours if request else None,
        )

        tasks_to_create = []
        dependencies: list[tuple[int, int]] = []
        for ai_task in ai_tasks:
            task_dict = ai_task.model_dump()
            for dep_order in task_dict.get("dependencies", []):
                dependencies.append((ai_task.order, dep_order))
            tasks_to_create.append(task_dict)

        created_db_tasks = self.phase_repo.create_tasks_for_phase(
            phase=db_phase,
            tasks_data=tasks_to_create,
            dependencies=dependencies,
        )

        refreshed_phase = self.phase_repo.get_with_tasks(phase_id=phase_id) or db_phase
        refreshed_project = self.project_repo.get_with_details(project_id=project_id) or db_project
        return ExpandPhaseResponse(
            phase=db_phase_to_model(refreshed_phase),
            created_tasks=[db_task_to_model(t, with_subtasks=True) for t in created_db_tasks],
            project=db_project_to_model(refreshed_project, self.db),
        )

    def update_project(self, project_id: int, request: UpdateProjectRequest) -> Optional[Project]:
        update_data = request.model_dump(exclude_unset=True)
        if not update_data:
            raise ValueError("没有提供任何更新数据")

        for key in ("priority", "status", "type"):
            if key in update_data and update_data[key] is not None:
                val = update_data[key]
                update_data[key] = val.value if hasattr(val, "value") else val

        db_project_to_update = self.project_repo.get(project_id)
        if not db_project_to_update:
            return None

        db_project = self.project_repo.update(db_obj=db_project_to_update, obj_in=update_data)
        if not db_project:
            return None
        return db_project_to_model(db_project, self.db)

    def delete_project(self, project_id: int) -> bool:
        return self.project_repo.remove(id=project_id) is not None

    def get_project_tasks(self, project_id: int, status: Optional[str] = None) -> TaskListResponse:
        project = self.project_repo.get(project_id)
        if not project:
            raise LookupError("项目未找到")

        db_tasks = self.task_repo.get_tasks(project_id=project_id, status=status)
        tasks = [db_task_to_model(db_task, with_subtasks=True) for db_task in db_tasks]
        if tasks:
            events = EventRepository(self.db).get_by_project(
                user_id=project.user_id, project_id=project.id,
                since=datetime.combine(date.today(), datetime.min.time()),
            )
            placements = {}
            for event in events:
                if (event.work_log or {}).get("completion") == "segment":
                    continue
                placements.setdefault((event.source_type, event.source_id), event)
            blockers = self.task_repo.get_blocking_task_titles([task.id for task in tasks])
            for task in tasks:
                task.blocking_tasks = blockers.get(task.id, [])
                if event := placements.get((SourceType.TASK, task.id)):
                    task.next_schedule = TaskSchedule.model_validate(event)
                for subtask in task.subtasks:
                    if event := placements.get((SourceType.SUBTASK, subtask.id)):
                        subtask.next_schedule = TaskSchedule.model_validate(event)
        return TaskListResponse(tasks=tasks, total_count=len(tasks))
