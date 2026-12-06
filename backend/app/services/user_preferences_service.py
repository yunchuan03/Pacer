from sqlalchemy.orm import Session
from typing import List, Optional

from app.db.repositories.user_preferences_repository import UserPreferencesRepository
from app.models.user_preferences import UserPreferences, UserPreferencesCreate, UserPreferencesUpdate

class UserPreferencesService:
    def __init__(self, db: Session):
        self.db = db
        self.user_preferences_repo = UserPreferencesRepository(db)

    def get_user_preferences(self, user_id: int) -> List[UserPreferences]:
        """
        获取指定用户的所有偏好设置。
        """
        db_prefs = self.user_preferences_repo.get_multi_by_user(user_id=user_id)
        return [UserPreferences.model_validate(p) for p in db_prefs]

    def get_preference_for_day(self, user_id: int, day_of_week: int) -> Optional[UserPreferences]:
        """
        获取指定用户在特定日期的偏好设置。
        """
        db_pref = self.user_preferences_repo.get_by_user_and_day(user_id=user_id, day_of_week=day_of_week)
        if db_pref:
            return UserPreferences.model_validate(db_pref)
        return None

    def create_user_preferences(self, user_id: int, preferences_in: List[UserPreferencesCreate]) -> List[UserPreferences]:
        """
        为用户创建或更新偏好设置。
        如果已存在，则更新；否则创建新记录。
        """
        created_preferences = []
        for pref_in in preferences_in:
            data = UserPreferences.model_validate({
                **pref_in.model_dump(), 'user_id': user_id,
            }).model_dump()
            db_pref = self.user_preferences_repo.get_by_user_and_day(
                user_id=user_id, day_of_week=pref_in.day_of_week
            )
            if db_pref:
                # 更新现有偏好
                record = self.user_preferences_repo.update(db_obj=db_pref, obj_in=data)
            else:
                record = self.user_preferences_repo.create(obj_in=data)
            created_preferences.append(UserPreferences.model_validate(record))
        return created_preferences

    def update_user_preference(self, user_id: int, day_of_week: int, preference_in: UserPreferencesUpdate) -> Optional[UserPreferences]:
        """
        更新用户在特定日期的偏好设置。
        """
        db_pref = self.user_preferences_repo.get_by_user_and_day(user_id=user_id, day_of_week=day_of_week)
        if db_pref:
            updated_pref = self.user_preferences_repo.update(db_obj=db_pref, obj_in=preference_in)
            return UserPreferences.model_validate(updated_pref)
        return None
