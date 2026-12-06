from app.db.repositories.base import BaseRepository
from app.models.dailystats import DailyStatsCreate
from app.db.models.dailystats import DailyStats

from typing import List, Optional
from datetime import date
from sqlalchemy.orm import Session

class DailyStatsRepository(BaseRepository[DailyStats, DailyStatsCreate, DailyStats]):
    def __init__(self, db: Session):
        super().__init__(DailyStats, db)
        
    def get_by_user_and_date(self, *, user_id: int, date: date) -> Optional[DailyStats]:
        """
        根据用户ID和日期获取单条统计数据。
        """
        return self.db.query(self.model).filter(self.model.user_id == user_id, self.model.date == date).first()

    def get_by_user_and_date_range(self, *, user_id: int, start_date: date, end_date: date) -> List[DailyStats]:
        """
        根据用户ID和日期范围获取统计数据列表。
        """
        return self.db.query(self.model).filter(
            self.model.user_id == user_id,
            self.model.date >= start_date,
            self.model.date <= end_date
        ).order_by(self.model.date).all()