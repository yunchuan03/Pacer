from typing import Optional, List
from sqlalchemy.orm import Session
from app.db.models import UserPreferencesDB
from app.db.repositories.base import BaseRepository
from app.models.user_preferences import UserPreferences

class UserPreferencesRepository(BaseRepository[UserPreferencesDB, UserPreferences, UserPreferences]):
    def __init__(self, db: Session):
        super().__init__(UserPreferencesDB, db)

    def get_by_user_and_day(self, *, user_id: int, day_of_week: int) -> Optional[UserPreferencesDB]:
        """
        根据用户ID和星期几获取用户偏好设置。

        Args:
            user_id (int): 用户ID。
            day_of_week (int): 星期几 (1-7)。

        Returns:
            Optional[UserPreferencesDB]: 匹配的用户偏好设置记录，如果不存在则为 None。
        """
        return self.db.query(UserPreferencesDB).filter_by(user_id=user_id, day_of_week=day_of_week).first()

    def get_multi_by_user(self, *, user_id: int, skip: int = 0, limit: int = 100) -> List[UserPreferencesDB]:
        """
        根据用户ID获取多个用户偏好设置记录。

        Args:
            user_id (int): 用户ID。
            skip (int): 跳过的记录数。
            limit (int): 返回的最大记录数。

        Returns:
            List[UserPreferencesDB]: 用户偏好设置记录列表。
        """
        return self.db.query(UserPreferencesDB).filter_by(user_id=user_id).offset(skip).limit(limit).all()