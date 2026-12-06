from datetime import date, datetime, time
import json
import logging
from typing import List, Optional

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db.repositories.event import EventRepository
from app.db.repositories.project import ProjectRepository
from app.db.repositories.subtask import SubtaskRepository
from app.db.repositories.task import TaskRepository
from app.db.utils import db_subtask_to_model, db_task_dependency_to_model, db_task_to_model
from app.models.common import EventStatus, SourceType, TaskStatus
from app.models.schedule import EventWorkLog
from app.models.task import (
    CreateSubtaskRequest,
    CreateTaskRequest,
    Subtask,
    Task,
    TaskDependency,
    TaskWithSubtasks,
    UpdateSubtaskRequest,
    UpdateTaskRequest,
)

logger = logging.getLogger(__name__)


class TaskService:
    """任务、子任务与任务依赖业务服务。"""

    def __init__(
        self,
        db: Session,
        task_repo: Optional[TaskRepository] = None,
        project_repo: Optional[ProjectRepository] = None,
        subtask_repo: Optional[SubtaskRepository] = None,
        event_repo: Optional[EventRepository] = None,
    ):
        self.db = db
        self.task_repo = task_repo or TaskRepository(db)
        self.project_repo = project_repo or ProjectRepository(db)
        self.subtask_repo = subtask_repo or SubtaskRepository(db)
        self.event_repo = event_repo or EventRepository(db)

    def _finish_placements(self, user_id, source_type, source_ids, current_event_id):
        now = datetime.now()
        for event in self.event_repo.get_open_placements(
            user_id=user_id, source_type=source_type, source_ids=source_ids,
            since=datetime.combine(date.today(), time.min),
        ):
            if event.id == current_event_id:
                continue
            event.status = EventStatus.COMPLETED
            if event.actual_start_time and not event.actual_end_time:
                event.actual_end_time = now
                work_log = getattr(event, "work_log", None)
                if isinstance(work_log, dict) and work_log.get("planned_seconds") is not None:
                    log = EventWorkLog.model_validate(work_log)
                    log.close_interval(now)
                    log.completion = "task"
                    event.work_log = log.model_dump(mode="json")

    def apply_task_status(self, task, status: TaskStatus, *, current_event_id: Optional[int] = None):
        task.status = status
        if status == TaskStatus.COMPLETED:
            self._finish_placements(task.project.user_id, SourceType.TASK, [task.id], current_event_id)
            for subtask in task.subtasks:
                subtask.status = TaskStatus.COMPLETED
            if task.subtasks:
                self._finish_placements(
                    task.project.user_id, SourceType.SUBTASK, [subtask.id for subtask in task.subtasks], current_event_id,
                )

    def apply_subtask_status(self, subtask, status: TaskStatus, *, current_event_id: Optional[int] = None):
        subtask.status = status
        task = subtask.task
        if status == TaskStatus.COMPLETED:
            self._finish_placements(task.project.user_id, SourceType.SUBTASK, [subtask.id], current_event_id)
        child_statuses = {child.status for child in task.subtasks}
        if child_statuses == {TaskStatus.COMPLETED}:
            self.apply_task_status(task, TaskStatus.COMPLETED, current_event_id=current_event_id)
        elif child_statuses - {TaskStatus.PENDING}:
            task.status = TaskStatus.IN_PROGRESS
        else:
            task.status = TaskStatus.PENDING

    # --- Task ---
    def create_task(self, request: CreateTaskRequest) -> Task:
        if not self.project_repo.get(id=request.project_id):
            raise ValueError("项目不存在")
        db_task = self.task_repo.create(obj_in=request)
        return db_task_to_model(db_task)

    def get_unscheduled_tasks(self, project_status: Optional[str] = None) -> List[TaskWithSubtasks]:
        entries = self.task_repo.get_unscheduled_task_entries(project_status=project_status)
        return [
            db_task_to_model(task, with_subtasks=True, visible_subtasks=visible_subtasks)
            for task, visible_subtasks in entries
        ]

    def get_task(self, task_id: int) -> Optional[Task]:
        db_task = self.task_repo.get(id=task_id)
        if not db_task:
            return None
        return db_task_to_model(db_task)

    def update_task(self, task_id: int, request: UpdateTaskRequest) -> Optional[Task]:
        db_task_to_update = self.task_repo.get(id=task_id)
        if not db_task_to_update:
            return None

        update_data = request.model_dump(exclude_unset=True)
        if "learning_resources" in update_data and update_data["learning_resources"] is not None:
            update_data["learning_resources"] = json.dumps(
                update_data["learning_resources"], ensure_ascii=False
            )

        if "project_id" in update_data and not self.project_repo.get(id=update_data["project_id"]):
            raise ValueError("指定的项目不存在")

        update_data["updated_at"] = datetime.now()
        status = update_data.pop("status", None)
        if status is not None:
            self.event_repo.lock_calendar(db_task_to_update.project.user_id)
            self.db.refresh(db_task_to_update)
            self.apply_task_status(db_task_to_update, status)
        db_task = self.task_repo.update(db_obj=db_task_to_update, obj_in=update_data)
        if not db_task:
            return None
        return db_task_to_model(db_task)

    def update_task_status(self, task_id: int, status: TaskStatus) -> Optional[Task]:
        return self.update_task(task_id, UpdateTaskRequest(status=status))

    def delete_task(self, task_id: int) -> bool:
        return self.task_repo.remove(id=task_id) is not None

    # --- Subtask ---
    def create_subtask(self, request: CreateSubtaskRequest) -> Subtask:
        if not self.task_repo.get(id=request.task_id):
            raise LookupError(f"ID为{request.task_id}的任务未找到")
        db_subtask = self.subtask_repo.create(obj_in=request)
        logger.debug("创建的子任务: id=%s, task_id=%s", db_subtask.id, db_subtask.task_id)
        return db_subtask_to_model(db_subtask)

    def get_subtask(self, subtask_id: int) -> Optional[Subtask]:
        db_subtask = self.subtask_repo.get(id=subtask_id)
        if not db_subtask:
            return None
        return db_subtask_to_model(db_subtask)

    def get_subtasks_for_task(self, task_id: int) -> List[Subtask]:
        if not self.task_repo.get(id=task_id):
            raise LookupError("任务未找到")
        db_subtasks = self.subtask_repo.get_by_task(task_id=task_id)
        return [db_subtask_to_model(st) for st in db_subtasks]

    def update_subtask(self, subtask_id: int, request: UpdateSubtaskRequest) -> Optional[Subtask]:
        db_subtask = self.subtask_repo.get(id=subtask_id)
        if not db_subtask:
            return None
        updates = request.model_dump(exclude_unset=True)
        status = updates.pop("status", None)
        if status is not None:
            self.event_repo.lock_calendar(db_subtask.task.project.user_id)
            self.db.refresh(db_subtask)
            self.apply_subtask_status(db_subtask, status)
        updated_subtask = self.subtask_repo.update(db_obj=db_subtask, obj_in=updates)
        return db_subtask_to_model(updated_subtask)

    def update_subtask_status(self, subtask_id: int, status: TaskStatus) -> Optional[Subtask]:
        return self.update_subtask(subtask_id, UpdateSubtaskRequest(status=status))

    def delete_subtask(self, subtask_id: int) -> bool:
        return self.subtask_repo.remove(id=subtask_id) is not None

    # --- Task Dependencies ---
    def create_dependency(self, task_id: int, dependency_id: int) -> TaskDependency:
        db_task = self.task_repo.get(id=task_id)
        db_depends_on_task = self.task_repo.get(id=dependency_id)
        if not db_task or not db_depends_on_task:
            raise LookupError("一个或多个任务未找到")

        try:
            db_dep = self.task_repo.create_task_dependency(
                task_id=task_id,
                depends_on_task_id=dependency_id,
            )
        except IntegrityError as error:
            self.db.rollback()
            raise ValueError("依赖关系已存在或任务ID无效") from error

        return db_task_dependency_to_model(db_dep)

    def remove_dependency(self, task_id: int, dependency_id: int) -> None:
        if not self.task_repo.get(id=task_id):
            raise LookupError("任务未找到")
        self.task_repo.delete_task_dependency(
            task_id=task_id,
            depends_on_task_id=dependency_id,
        )

    def get_dependencies(self, task_id: int) -> List[TaskDependency]:
        if not self.task_repo.get(task_id):
            raise LookupError("任务未找到")
        db_deps = self.task_repo.get_task_dependencies(task_id=task_id)
        return [db_task_dependency_to_model(dep) for dep in db_deps]
