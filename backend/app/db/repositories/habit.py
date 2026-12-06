from typing import List
from datetime import date

from sqlalchemy.orm import Session

from app.db.models import HabitDB
from app.db.repositories.base import BaseRepository
from app.models.habit import Habit, DayOfWeek, HabitCreate, HabitUpdate


class HabitRepository(BaseRepository[HabitDB, HabitCreate, HabitUpdate]):
    def __init__(self, db: Session):
        """
        初始化 HabitRepository 实例。

        Args:
            db (Session): 数据库会话。
        """
        super().__init__(HabitDB, db)

    def get_by_user(self, *, user_id: int) -> List[HabitDB]:
        """获取指定用户的所有习惯数据库对象。"""
        return self.db.query(self.model).filter(self.model.user_id == user_id).all()

    def get_habits_for_date(self, *, user_id: int, target_date: date) -> List[HabitDB]:
        """
        获取指定日期用户应执行的习惯列表。

        Args:
            user_id (int): 用户ID
            target_date (date): 目标日期

        Returns:
            List[HabitDB]: 指定日期用户应执行的习惯数据库对象列表。
        """
        day_of_week = DayOfWeek[target_date.strftime('%a').upper()]

        return self.db.query(self.model).filter(
            self.model.user_id == user_id,
            self.model.repeat_days.contains(day_of_week.value)
        ).all()