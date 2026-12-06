from datetime import datetime
from typing import Any, Dict, List, Optional, Sequence, Tuple

from sqlalchemy import func
from sqlalchemy.orm import Session, selectinload

from app.db.models.projectdb import ProjectPhaseDB, TaskDB, TaskDependencyDB
from app.db.repositories.base import BaseRepository
from app.models.common import PhaseStatus


class PhaseRepository(BaseRepository[ProjectPhaseDB, Dict[str, Any], Dict[str, Any]]):
    """项目阶段（Milestone/Phase）数据仓库。"""

    def __init__(self, db: Session):
        super().__init__(ProjectPhaseDB, db)

    def get_by_project(self, *, project_id: int) -> List[ProjectPhaseDB]:
        return (
            self.db.query(ProjectPhaseDB)
            .options(selectinload(ProjectPhaseDB.tasks).selectinload(TaskDB.subtasks))
            .filter(ProjectPhaseDB.project_id == project_id)
            .order_by(ProjectPhaseDB.order, ProjectPhaseDB.id)
            .all()
        )

    def get_with_tasks(self, *, phase_id: int) -> Optional[ProjectPhaseDB]:
        return (
            self.db.query(ProjectPhaseDB)
            .options(selectinload(ProjectPhaseDB.tasks).selectinload(TaskDB.subtasks))
            .filter(ProjectPhaseDB.id == phase_id)
            .first()
        )

    def create_phase(
        self,
        *,
        project_id: int,
        title: str,
        description: Optional[str] = None,
        deliverable: Optional[str] = None,
        estimated_hours: float = 0.0,
        order: Optional[int] = None,
        is_expanded: bool = False,
    ) -> ProjectPhaseDB:
        """为项目追加一个新的阶段路标，未指定 order 时自动排到末尾。"""
        next_order = order
        if next_order is None:
            max_order = (
                self.db.query(func.max(ProjectPhaseDB.order))
                .filter(ProjectPhaseDB.project_id == project_id)
                .scalar()
            ) or 0
            next_order = int(max_order) + 1

        now = datetime.now()
        db_phase = ProjectPhaseDB(
            project_id=project_id,
            title=title.strip(),
            description=(description or "").strip() or None,
            deliverable=(deliverable or "").strip() or None,
            order=next_order,
            estimated_hours=round(max(float(estimated_hours or 0), 0.0), 2),
            status=PhaseStatus.ACTIVE.value if is_expanded else PhaseStatus.OUTLINE.value,
            is_expanded=bool(is_expanded),
            created_at=now,
            updated_at=now,
        )
        self.db.add(db_phase)
        self.db.commit()
        self.db.refresh(db_phase)
        return db_phase

    def create_tasks_for_phase(
        self,
        *,
        phase: ProjectPhaseDB,
        tasks_data: Sequence[Dict[str, Any]],
        dependencies: Sequence[Tuple[int, int]] = (),
    ) -> List[TaskDB]:
        """在单事务内为阶段批量创建任务并写入任务间依赖。"""
        max_existing_order = (
            self.db.query(func.max(TaskDB.order))
            .filter(TaskDB.project_id == phase.project_id)
            .scalar()
        ) or 0

        created_tasks: List[TaskDB] = []
        order_to_db_task: Dict[int, TaskDB] = {}
        total_hours = 0.0

        for idx, raw_task in enumerate(tasks_data, start=1):
            task_payload = dict(raw_task)
            local_order = int(task_payload.pop("order", idx) or idx)
            task_payload.pop("phase_order", None)
            task_payload.pop("dependencies", None)
            if "status" in task_payload and hasattr(task_payload["status"], "value"):
                task_payload["status"] = task_payload["status"].value

            est_hours = float(task_payload.get("estimated_hours") or 0)
            total_hours += est_hours

            db_task = TaskDB(
                project_id=phase.project_id,
                phase_id=phase.id,
                order=max_existing_order + idx,
                **task_payload,
            )
            self.db.add(db_task)
            created_tasks.append(db_task)
            order_to_db_task[local_order] = db_task

        self.db.flush()

        for task_order, dep_order in dependencies:
            target_task = order_to_db_task.get(task_order)
            dep_task = order_to_db_task.get(dep_order)
            if target_task and dep_task and target_task.id != dep_task.id:
                self.db.add(
                    TaskDependencyDB(
                        id=target_task.id,
                        depends_on_id=dep_task.id,
                    )
                )

        phase.is_expanded = True
        phase.status = PhaseStatus.ACTIVE.value
        if total_hours > 0:
            phase.estimated_hours = round(total_hours, 2)
        phase.updated_at = datetime.now()
        self.db.add(phase)
        self.db.commit()

        for task in created_tasks:
            self.db.refresh(task)
        self.db.refresh(phase)
        return created_tasks
