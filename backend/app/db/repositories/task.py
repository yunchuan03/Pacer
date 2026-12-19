from typing import Any, Dict, List, Optional, Sequence, Tuple
from datetime import date, datetime, time

from sqlalchemy.orm import Session, joinedload

from app.db.models import TaskDB, TaskDependencyDB, EventDB
from app.db.repositories.base import BaseRepository
from app.models.task import CreateTaskRequest, UpdateTaskRequest
from app.models.common import EventStatus, ProjectStatus, SourceType, TaskStatus, normalize_source_type


from app.db.models.projectdb import ProjectDB

class TaskRepository(BaseRepository[TaskDB, CreateTaskRequest, UpdateTaskRequest]):
    def __init__(self, db: Session):
        """
        初始化 TaskRepository 实例。

        Args:
            db (Session): 数据库会话。
        """
        super().__init__(TaskDB, db)

    def get_unscheduled_task_entries(
        self,
        *,
        user_id: Optional[int] = None,
        project_status: Optional[str] = None,
    ) -> List[Tuple[TaskDB, List[Any]]]:
        """
        获取未安排任务及其显式可见子任务列表，避免向 ORM 实例挂载隐式属性。
        """
        query = self.db.query(TaskDB).options(
            joinedload(TaskDB.subtasks),
            joinedload(TaskDB.phase),
            joinedload(TaskDB.project),
        )

        if user_id is not None:
            query = query.join(ProjectDB, TaskDB.project_id == ProjectDB.id).filter(
                ProjectDB.user_id == user_id,
                ProjectDB.status == ProjectStatus.IN_PROGRESS,
            )
        elif project_status:
            query = query.join(ProjectDB, TaskDB.project_id == ProjectDB.id).filter(
                ProjectDB.status == project_status
            )

        tasks = query.all()
        scheduled_task_ids, scheduled_subtask_ids = self.get_scheduled_source_ids(user_id=user_id)
        return self._collect_unscheduled_task_entries(
            tasks,
            scheduled_task_ids=scheduled_task_ids,
            scheduled_subtask_ids=scheduled_subtask_ids,
        )

    def get_unscheduled_tasks_with_subtasks(self, user_id: int) -> List[TaskDB]:
        """
        获取所有未与任何 Event 关联的任务及其子任务。
        """
        return [task for task, _ in self.get_unscheduled_task_entries(user_id=user_id)]

    def update_task_status(self, task_id: int, status: str) -> Optional[TaskDB]:
        """
        更新任务的状态。
        """
        task_db = self.get(id=task_id)
        if task_db:
            task_db.status = status
            self.db.commit()
            self.db.refresh(task_db)
        return task_db

    def get_unscheduled_tasks(self, project_status: Optional[str] = None) -> List[TaskDB]:
        """
        获取所有未安排（未在任何事件中）的任务。
        可以按项目状态过滤。
        """
        return [task for task, _ in self.get_unscheduled_task_entries(project_status=project_status)]

    def get_scheduled_source_ids(
        self, user_id: Optional[int] = None, *, from_date: Optional[date] = None
    ) -> tuple[set[int], set[int]]:
        """
        返回「今天或未来仍有有效排程（未取消）」的任务/子任务 ID 集合。
        过去日期未完成或已取消的旧日程不再永久屏蔽该任务，使其自动回流为可排程项。
        """
        today_start = datetime.combine(from_date or date.today(), time.min)
        query = self.db.query(
            EventDB.source_type,
            EventDB.source_id,
            EventDB.status,
            EventDB.end_time,
            EventDB.work_log,
        ).filter(EventDB.source_id.isnot(None))
        if user_id is not None:
            query = query.filter(EventDB.user_id == user_id)

        scheduled_task_ids: set[int] = set()
        scheduled_subtask_ids: set[int] = set()

        for row in query.all():
            source_type, source_id = row[0], row[1]
            raw_status = row[2] if len(row) > 2 else None
            end_time = row[3] if len(row) > 3 else None

            normalized_status = (
                raw_status.value if hasattr(raw_status, "value") else str(raw_status or "")
            ).lower()
            work_log = row[4] if len(row) > 4 else None
            if normalized_status == EventStatus.CANCELED.value or (work_log or {}).get("completion") == "segment":
                continue
            if isinstance(end_time, datetime):
                comparable_end = end_time.replace(tzinfo=None) if end_time.tzinfo is not None else end_time
                if comparable_end < today_start:
                    continue

            normalized_type = normalize_source_type(source_type, default="")
            if normalized_type == SourceType.TASK.value:
                scheduled_task_ids.add(source_id)
            elif normalized_type == SourceType.SUBTASK.value:
                scheduled_subtask_ids.add(source_id)

        return scheduled_task_ids, scheduled_subtask_ids

    def get_overdue_scheduled_source_ids(self, user_id: Optional[int] = None) -> tuple[set[int], set[int]]:
        """返回曾在过去日期排程但至今仍未完成的任务/子任务 ID 集合，用于前端标注逾期回流。"""
        today_start = datetime.combine(date.today(), time.min)
        query = self.db.query(
            EventDB.source_type,
            EventDB.source_id,
            EventDB.status,
            EventDB.end_time,
        ).filter(EventDB.source_id.isnot(None))
        if user_id is not None:
            query = query.filter(EventDB.user_id == user_id)

        overdue_task_ids: set[int] = set()
        overdue_subtask_ids: set[int] = set()
        active_task_ids, active_subtask_ids = self.get_scheduled_source_ids(user_id=user_id)

        for row in query.all():
            source_type, source_id = row[0], row[1]
            raw_status = row[2] if len(row) > 2 else None
            end_time = row[3] if len(row) > 3 else None
            normalized_status = (
                raw_status.value if hasattr(raw_status, "value") else str(raw_status or "")
            ).lower()
            if normalized_status in (EventStatus.CANCELED.value, EventStatus.COMPLETED.value):
                continue
            if not isinstance(end_time, datetime):
                continue
            comparable_end = end_time.replace(tzinfo=None) if end_time.tzinfo is not None else end_time
            if comparable_end >= today_start:
                continue

            normalized_type = normalize_source_type(source_type, default="")
            if normalized_type == SourceType.TASK.value and source_id not in active_task_ids:
                overdue_task_ids.add(source_id)
            elif normalized_type == SourceType.SUBTASK.value and source_id not in active_subtask_ids:
                overdue_subtask_ids.add(source_id)

        return overdue_task_ids, overdue_subtask_ids

    def _collect_unscheduled_task_entries(
        self,
        tasks: List[TaskDB],
        *,
        scheduled_task_ids: set[int],
        scheduled_subtask_ids: set[int],
    ) -> List[Tuple[TaskDB, List[Any]]]:
        unscheduled_entries: List[Tuple[TaskDB, List[Any]]] = []

        for task in tasks:
            if self._normalize_task_status(getattr(task, "status", None)) == TaskStatus.COMPLETED.value:
                continue

            subtasks = list(getattr(task, "subtasks", []) or [])
            visible_subtasks = [
                subtask
                for subtask in subtasks
                if self._normalize_task_status(getattr(subtask, "status", None)) != TaskStatus.COMPLETED.value
                and subtask.id not in scheduled_subtask_ids
            ]

            if subtasks:
                if task.id in scheduled_task_ids:
                    continue
                if visible_subtasks:
                    unscheduled_entries.append((task, visible_subtasks))
                continue

            if task.id in scheduled_task_ids:
                continue

            unscheduled_entries.append((task, []))

        return unscheduled_entries

    def _filter_unscheduled_tasks(
        self,
        tasks: List[TaskDB],
        *,
        scheduled_task_ids: set[int],
        scheduled_subtask_ids: set[int],
    ) -> List[TaskDB]:
        return [
            task
            for task, _ in self._collect_unscheduled_task_entries(
                tasks,
                scheduled_task_ids=scheduled_task_ids,
                scheduled_subtask_ids=scheduled_subtask_ids,
            )
        ]

    @staticmethod
    def _normalize_task_status(status: Optional[TaskStatus | str]) -> str:
        if hasattr(status, "value"):
            return status.value
        return str(status or TaskStatus.PENDING.value).lower()


    def get_by_ids(self, *, ids: Sequence[int]) -> Dict[int, TaskDB]:
        """批量按 ID 查询任务映射，消除循环内逐条查询，同时预加载所属项目与阶段。"""
        unique_ids = [int(item_id) for item_id in dict.fromkeys(ids) if item_id is not None]
        if not unique_ids:
            return {}
        rows = (
            self.db.query(self.model)
            .options(joinedload(TaskDB.project), joinedload(TaskDB.phase))
            .filter(self.model.id.in_(unique_ids))
            .all()
        )
        return {row.id: row for row in rows}

    def get_by_project(self, *, project_id: int) -> List[TaskDB]:
        """
        根据项目 ID 获取所有任务。

        Args:
            project_id (int): 项目 ID。

        Returns:
            List[TaskDB]: 任务列表。
        """
        return self.db.query(self.model).filter(self.model.project_id == project_id).all()

    def get_with_subtasks(self, *, id: int) -> Optional[TaskDB]:
        """
        获取单个任务及其所有子任务。

        Args:
            id (int): 任务ID。

        Returns:
            Optional[TaskDB]: 包含子任务的任务对象。
        """
        return self.db.query(self.model).options(joinedload(self.model.subtasks)).filter(self.model.id == id).first()

    def get_tasks(self, project_id: Optional[int] = None, status: Optional[str] = None) -> List[TaskDB]:
        """
        获取任务列表，可选择按项目 ID 和状态过滤。

        Args:
            project_id (Optional[int]): 项目 ID，可选。
            status (Optional[str]): 任务状态，可选。

        Returns:
            List[TaskDB]: 匹配的任务列表。
        """
        query = self.db.query(TaskDB).options(
            joinedload(TaskDB.subtasks),
            joinedload(TaskDB.phase),
            joinedload(TaskDB.project),
        )
        if project_id is not None:
            query = query.filter(TaskDB.project_id == project_id)
        if status:
            try:
                status_enum = TaskStatus(status)
                query = query.filter(TaskDB.status == status_enum.value)
            except ValueError:
                return []
        return query.order_by(TaskDB.order).all()

    def get_uncompleted_tasks(self, *, user_id: int, include_phases: bool = False) -> List[TaskDB]:
        """
        获取用户所有正在进行中的任务。

        Args:
            user_id (int): 用户 ID。

        Returns:
            List[TaskDB]: 未完成的任务列表。
        """
        projects = joinedload(TaskDB.project)
        if include_phases:
            projects = projects.selectinload(ProjectDB.phases)
        return self.db.query(self.model).options(joinedload(TaskDB.subtasks), projects).join(
            ProjectDB, self.model.project_id == ProjectDB.id
        ).filter(
            ProjectDB.user_id == user_id,
            ProjectDB.status == ProjectStatus.IN_PROGRESS,
            self.model.status != TaskStatus.COMPLETED.value
        ).order_by(ProjectDB.priority.desc(), TaskDB.order, TaskDB.id).all()

    def get_uncompleted_task_ids(self, *, user_id: int) -> set[int]:
        tasks = self.db.query(self.model.id).join(
            ProjectDB, self.model.project_id == ProjectDB.id
        ).filter(
            ProjectDB.user_id == user_id,
            ProjectDB.status == ProjectStatus.IN_PROGRESS,
            self.model.status != TaskStatus.COMPLETED.value
        ).all()
        return {task_id for (task_id,) in tasks}

    def get_tasks_by_status(self, *, user_id: int, status: TaskStatus) -> List[TaskDB]:
        """
        根据状态获取用户的任务列表。

        Args:
            user_id (int): 用户 ID。
            status (TaskStatus): 任务状态。

        Returns:
            List[TaskDB]: 匹配状态的任务列表。
        """
        from app.db.models.projectdb import ProjectDB
        return self.db.query(self.model).join(
            ProjectDB, self.model.project_id == ProjectDB.id
        ).filter(
            ProjectDB.user_id == user_id,
            self.model.status == status
        ).all()





    def create_task_dependency(self, *, task_id: int, depends_on_task_id: int) -> Optional[TaskDependencyDB]:
        """
        创建任务依赖。

        Args:
            task_id (int): 任务 ID。
            depends_on_task_id (int): 依赖的任务 ID。

        Returns:
            Optional[TaskDependencyDB]: 创建的任务依赖记录。
        """
        db_dependency = TaskDependencyDB(id=task_id, depends_on_id=depends_on_task_id)
        self.db.add(db_dependency)
        self.db.commit()
        self.db.refresh(db_dependency)
        return db_dependency

    def delete_task_dependency(self, *, task_id: int, depends_on_task_id: int):
        """
        删除任务依赖。

        Args:
            task_id (int): 任务 ID。
            depends_on_task_id (int): 依赖的任务 ID。
        """
        self.db.query(TaskDependencyDB).filter(
            TaskDependencyDB.id == task_id,
            TaskDependencyDB.depends_on_id == depends_on_task_id
        ).delete()
        self.db.commit()

    def get_task_dependencies(self, *, task_id: int) -> List[TaskDependencyDB]:
        """
        获取任务的所有依赖。

        Args:
            task_id (int): 任务 ID。

        Returns:
            List[TaskDependencyDB]: 任务依赖列表。
        """
        return self.db.query(TaskDependencyDB).filter(TaskDependencyDB.id == task_id).all()

    def get_blocking_task_titles(self, task_ids: list[int]) -> Dict[int, List[str]]:
        if not task_ids:
            return {}
        blockers: Dict[int, List[str]] = {}
        rows = (
            self.db.query(TaskDependencyDB.id, TaskDB.title)
            .join(TaskDB, TaskDependencyDB.depends_on_id == TaskDB.id)
            .filter(TaskDependencyDB.id.in_(task_ids), TaskDB.status != TaskStatus.COMPLETED)
            .order_by(TaskDependencyDB.depends_on_id)
        )
        for task_id, title in rows:
            blockers.setdefault(task_id, []).append(title)
        return blockers
