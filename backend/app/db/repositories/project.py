import json
from collections import defaultdict
from hashlib import sha256
from typing import List, Optional
from datetime import datetime

from sqlalchemy import func
from sqlalchemy.orm import Session, defer, selectinload
from sqlalchemy.exc import IntegrityError

from app.db.models import ProjectDB
from app.db.repositories.base import BaseRepository
from app.models.project import CreateProjectRequest, UpdateProjectRequest
from app.db.models.projectdb import ProjectCreationDB, ProjectPhaseDB, SubtaskDB, TaskDB
from app.db.models.scheduledb import EventDB
from app.models.common import PhaseStatus, ProjectStatus, SourceType, TaskStatus

class ProjectRepository(BaseRepository[ProjectDB, CreateProjectRequest, UpdateProjectRequest]):
    """
    项目数据仓库，提供项目相关的数据库操作。
    继承自 BaseRepository，并指定 ProjectDB 作为模型，CreateProjectRequest 和 UpdateProjectRequest 作为创建和更新的 Schema。
    """
    def __init__(self, db: Session):
        """
        初始化项目数据仓库。

        Args:
            db (Session): 数据库会话。
        """
        super().__init__(ProjectDB, db)


    def get_created_project(self, user_id: int, creation_key: str) -> Optional[ProjectDB]:
        key_hash = sha256(creation_key.encode("utf-8")).hexdigest()
        creation = self.db.get(ProjectCreationDB, (user_id, key_hash))
        return self.get_with_details(project_id=creation.project_id) if creation and creation.project_id else None

    def create(self, *, obj_in: CreateProjectRequest, user_id: int) -> ProjectDB:
        """创建新项目及其阶段与初始任务。"""
        obj_in_data = obj_in.model_dump(exclude_unset=True)
        obj_in_data.pop("user_id", None)
        creation_key = obj_in_data.pop("creation_key", None)
        phases_data = obj_in_data.pop("phases", None) or []
        tasks_data = obj_in_data.pop("tasks", None) or []
        if "success_metrics" in obj_in_data and isinstance(obj_in_data["success_metrics"], list):
            obj_in_data["success_metrics"] = json.dumps(obj_in_data["success_metrics"], ensure_ascii=False)

        creation = None
        if creation_key:
            creation = ProjectCreationDB(
                user_id=user_id, key_hash=sha256(creation_key.encode("utf-8")).hexdigest()
            )
            self.db.add(creation)
            try:
                self.db.flush()
            except IntegrityError:
                self.db.rollback()
                previous = self.get_created_project(user_id, creation_key)
                if previous is not None:
                    return previous
                raise

        db_project = ProjectDB(**obj_in_data, user_id=user_id)
        self.db.add(db_project)
        self.db.flush()
        if creation is not None:
            creation.project_id = db_project.id

        phase_by_order: dict[int, ProjectPhaseDB] = {}
        first_phase: Optional[ProjectPhaseDB] = None

        for idx, raw_phase in enumerate(phases_data, start=1):
            phase_dict = dict(raw_phase)
            phase_order = int(phase_dict.get("order") or idx)
            phase_dict["order"] = phase_order
            is_expanded = bool(phase_dict.get("is_expanded", False))
            phase_status = PhaseStatus.ACTIVE.value if is_expanded else PhaseStatus.OUTLINE.value
            db_phase = ProjectPhaseDB(
                project_id=db_project.id,
                title=phase_dict.get("title") or f"阶段 {phase_order}",
                description=phase_dict.get("description"),
                deliverable=phase_dict.get("deliverable"),
                order=phase_order,
                estimated_hours=phase_dict.get("estimated_hours") or 0,
                status=phase_status,
                is_expanded=is_expanded,
            )
            self.db.add(db_phase)
            phase_by_order[phase_order] = db_phase
            if first_phase is None:
                first_phase = db_phase

        self.db.flush()

        expanded_phase_ids: set[int] = set()
        for idx, raw_task in enumerate(tasks_data, start=1):
            task_dict = dict(raw_task)
            phase_order = task_dict.pop("phase_order", None)
            if "status" in task_dict and hasattr(task_dict["status"], "value"):
                task_dict["status"] = task_dict["status"].value
            if "order" not in task_dict or task_dict["order"] is None:
                task_dict["order"] = idx

            target_phase = phase_by_order.get(int(phase_order)) if phase_order is not None else first_phase
            if target_phase is None and first_phase is not None:
                target_phase = first_phase

            if target_phase is not None:
                task_dict["phase_id"] = target_phase.id
                expanded_phase_ids.add(target_phase.id)

            db_task = TaskDB(project_id=db_project.id, **task_dict)
            self.db.add(db_task)

        for phase in phase_by_order.values():
            if phase.id in expanded_phase_ids:
                phase.is_expanded = True
                phase.status = PhaseStatus.ACTIVE.value

        self.db.commit()
        return self.get_with_details(project_id=db_project.id) or db_project

    def get_with_details(self, *, project_id: int) -> Optional[ProjectDB]:
        """获取单个项目并预加载 phases 与 tasks。"""
        return (
            self.db.query(ProjectDB)
            .options(
                selectinload(ProjectDB.phases),
                selectinload(ProjectDB.tasks),
            )
            .filter(ProjectDB.id == project_id)
            .first()
        )

    def get_by_user(self, *, user_id: int, skip: int = 0, limit: int = 100) -> List[ProjectDB]:
        """
        根据用户 ID 获取项目列表。

        Args:
            user_id (int): 用户 ID。
            skip (int): 跳过的记录数。
            limit (int): 返回的最大记录数。

        Returns:
            List[ProjectDB]: 项目列表。
        """
        return self.db.query(ProjectDB).filter(ProjectDB.user_id == user_id).offset(skip).limit(limit).all()


    def get_user_projects(self, user_id: int, status: Optional[str] = None) -> List[ProjectDB]:
        """
        获取指定用户的所有项目，可选择按状态过滤，并预加载关联任务避免 N+1。

        Args:
            user_id (int): 用户 ID。
            status (Optional[str]): 项目状态，可选。

        Returns:
            List[ProjectDB]: 匹配的项目列表。
        """
        query = (
            self.db.query(ProjectDB)
            .options(
                selectinload(ProjectDB.phases),
                selectinload(ProjectDB.tasks),
            )
            .filter(ProjectDB.user_id == user_id)
        )
        if status:
            try:
                status_enum = ProjectStatus(status)
                query = query.filter(ProjectDB.status == status_enum)
            except ValueError:
                return []
        return query.all()

    def get_user_projects_with_tasks(self, user_id: int, status: Optional[str] = None) -> List[ProjectDB]:
        """
        获取指定用户的所有项目，并预加载 tasks 与 subtasks（用于时间线推演消除 N+1）。
        """
        query = (
            self.db.query(ProjectDB)
            .options(
                selectinload(ProjectDB.phases),
                selectinload(ProjectDB.tasks).selectinload(TaskDB.subtasks),
            )
            .filter(ProjectDB.user_id == user_id)
        )
        if status:
            try:
                status_enum = ProjectStatus(status)
                query = query.filter(ProjectDB.status == status_enum)
            except ValueError:
                return []
        return query.all()

    def get_projects_with_task_counts(
        self, user_id: Optional[int] = None, status: Optional[str] = None,
    ) -> list[tuple[ProjectDB, dict[tuple[Optional[int], TaskStatus], int]]]:
        """项目列表只读取阶段和任务统计，避免为计算进度加载任务明细。"""
        filters = []
        if user_id is not None:
            filters.append(ProjectDB.user_id == user_id)
        if status:
            try:
                filters.append(ProjectDB.status == ProjectStatus(status))
            except ValueError:
                return []

        projects = self.db.query(ProjectDB).options(
            defer(ProjectDB.ai_plan_data), selectinload(ProjectDB.phases),
        ).filter(*filters).all()
        if not projects:
            return []

        counts_by_project = defaultdict(dict)
        counts = (
            self.db.query(TaskDB.project_id, TaskDB.phase_id, TaskDB.status, func.count())
            .join(ProjectDB, TaskDB.project_id == ProjectDB.id)
            .filter(*filters)
            .group_by(TaskDB.project_id, TaskDB.phase_id, TaskDB.status)
        )
        for project_id, phase_id, task_status, count in counts:
            counts_by_project[project_id][phase_id, task_status] = count

        return [(project, counts_by_project.get(project.id, {})) for project in projects]

    def get_count_by_status(self, *, user_id: int, status: ProjectStatus) -> int:
        return (
            self.db.query(ProjectDB)
            .filter(
                ProjectDB.user_id == user_id,
                ProjectDB.status == status,
            )
            .count()
        )

    def update_status(self, *, project_id: int, status: ProjectStatus) -> Optional[ProjectDB]:
        """
        更新项目的状态。

        Args:
            project_id (int): 项目 ID。
            status (ProjectStatus): 新的项目状态。

        Returns:
            Optional[ProjectDB]: 更新后的项目记录，如果项目不存在则为 None。
        """
        db_project = self.get(id=project_id)
        if db_project:
            db_project.status = status
            db_project.updated_at = datetime.now()
            self.db.add(db_project)
            self.db.commit()
            self.db.refresh(db_project)
        return db_project

    def remove(self, *, id: int) -> Optional[ProjectDB]:
        """删除项目，并同步清理关联任务与子任务的日程事件，避免残留孤儿日程。"""
        db_project = self.get(id=id)
        if db_project is None:
            return None

        task_ids = [
            row[0]
            for row in self.db.query(TaskDB.id).filter(TaskDB.project_id == id).all()
        ]
        if task_ids:
            subtask_ids = [
                row[0]
                for row in self.db.query(SubtaskDB.id).filter(SubtaskDB.task_id.in_(task_ids)).all()
            ]
            self.db.query(EventDB).filter(
                EventDB.user_id == db_project.user_id,
                EventDB.source_type == SourceType.TASK,
                EventDB.source_id.in_(task_ids),
            ).delete(synchronize_session=False)
            if subtask_ids:
                self.db.query(EventDB).filter(
                    EventDB.user_id == db_project.user_id,
                    EventDB.source_type == SourceType.SUBTASK,
                    EventDB.source_id.in_(subtask_ids),
                ).delete(synchronize_session=False)

        self.db.delete(db_project)
        self.db.commit()
        return db_project
