from typing import Dict, List, Sequence
from sqlalchemy.orm import Session

from app.db.repositories.base import BaseRepository
from app.db.models.projectdb import SubtaskDB
from app.models.task import CreateSubtaskRequest, UpdateSubtaskRequest


class SubtaskRepository(BaseRepository[SubtaskDB, CreateSubtaskRequest, UpdateSubtaskRequest]):
    """
    封装子任务数据的所有数据库操作。
    """

    def __init__(self, db: Session):
        super().__init__(SubtaskDB, db)

    def get_by_ids(self, *, ids: Sequence[int]) -> Dict[int, SubtaskDB]:
        """批量按 ID 查询子任务映射。"""
        unique_ids = [int(item_id) for item_id in dict.fromkeys(ids) if item_id is not None]
        if not unique_ids:
            return {}
        rows = self.db.query(self.model).filter(self.model.id.in_(unique_ids)).all()
        return {row.id: row for row in rows}

    def get_by_task(self, *, task_id: int) -> List[SubtaskDB]:
        """
        根据任务ID获取所有子任务。

        Args:
            db (Session): 数据库会话。
            task_id (int): 任务ID。

        Returns:
            List[SubtaskDB]: 属于该任务的子任务列表。
        """
        return self.db.query(self.model).filter(self.model.task_id == task_id).order_by(self.model.order, self.model.id).all()
