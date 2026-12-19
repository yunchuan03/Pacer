from sqlalchemy.orm import Session
from typing import Optional
from datetime import date, time

from app.db.repositories.user_preferences_v2_repository import UserPreferencesV2Repository
from app.models.user_preferences_improved import (
    UserPreferencesV2, UserPreferencesCreateV2, UserPreferencesUpdateV2, 
    UserPreferencesSummary, DayPreferences, DayBudget
)

class UserPreferencesV2Service:
    def __init__(self, db: Session):
        self.db = db
        self.user_preferences_repo = UserPreferencesV2Repository(db)

    def get_user_preferences(self, user_id: int) -> Optional[UserPreferencesV2]:
        """
        获取指定用户的偏好设置V2。
        """
        db_pref = self.user_preferences_repo.get_by_user_id(user_id=user_id)
        if db_pref:
            return self._db_to_pydantic(db_pref)
        return None

    def create_or_update_user_preferences(self, user_id: int, preferences_in: UserPreferencesCreateV2) -> UserPreferencesV2:
        """
        创建或更新用户偏好设置V2。
        """
        create_data = self._prepare_for_db(preferences_in.model_dump(mode='json', exclude_none=True))
        create_data['user_id'] = user_id
        
        db_pref = self.user_preferences_repo.create_or_update(user_id=user_id, obj_in=create_data)
        return self._db_to_pydantic(db_pref)

    def update_user_preferences(self, user_id: int, preferences_in: UserPreferencesUpdateV2) -> Optional[UserPreferencesV2]:
        """
        更新用户偏好设置V2。
        """
        # 转换时间对象为字符串以便JSON序列化
        update_data = self._prepare_for_db(preferences_in.model_dump(mode='json', exclude_unset=True))
        db_pref = self.user_preferences_repo.update_by_user_id(user_id=user_id, obj_in=update_data)
        if db_pref:
            return self._db_to_pydantic(db_pref)
        return None

    def delete_user_preferences(self, user_id: int) -> bool:
        """
        删除用户偏好设置V2。
        """
        deleted_pref = self.user_preferences_repo.delete_by_user_id(user_id=user_id)
        return deleted_pref is not None

    def get_user_preferences_summary(self, user_id: int) -> Optional[UserPreferencesSummary]:
        """
        获取用户偏好设置摘要。
        """
        preferences = self.get_user_preferences(user_id)
        if not preferences:
            return None

        return UserPreferencesSummary(
            user_id=user_id,
            total_weekly_hours=preferences.get_total_weekly_hours(),
            workdays_count=preferences.get_workdays_count(),
            auto_schedule_enabled=preferences.auto_schedule_enabled,
            last_updated=preferences.updated_at
        )

    def get_work_hours_for_day(self, user_id: int, day_of_week: int) -> float:
        """
        获取指定用户在特定日期的工作小时数。
        """
        preferences = self.get_user_preferences(user_id)
        if preferences:
            return preferences.get_work_hours_for_day(day_of_week)
        return 0.0

    def is_available_at_time(self, user_id: int, day_of_week: int, check_time: time) -> bool:
        """
        检查指定用户在特定时间是否可用。
        """
        preferences = self.get_user_preferences(user_id)
        if preferences:
            return preferences.is_available_at_time(day_of_week, check_time)
        return False

    def get_day_preferences(self, user_id: int, day_of_week: int) -> Optional[DayPreferences]:
        """
        获取指定用户在特定日期的偏好设置。
        """
        preferences = self.get_user_preferences(user_id)
        if preferences:
            return preferences.get_day_preferences(day_of_week)
        return None

    def set_date_budget(self, user_id: int, day: date, budget: Optional[DayBudget]) -> DayPreferences:
        preferences = self.get_user_preferences(user_id) or UserPreferencesV2(user_id=user_id)
        weekday = preferences.get_day_preferences(day.isoweekday())
        if budget is None:
            weekday.date_overrides.pop(day, None)
        else:
            weekday.date_overrides[day] = budget
        # Write only the calendar field, leaving the global preferences untouched.
        self.user_preferences_repo.create_or_update(user_id=user_id, obj_in={
            "daily_preferences": [item.model_dump(mode="json") for item in preferences.daily_preferences],
        })
        return weekday

    def _db_to_pydantic(self, db_obj) -> UserPreferencesV2:
        """
        将数据库对象转换为 Pydantic 模型。
        """
        return UserPreferencesV2.model_validate(db_obj)

    def _prepare_for_db(self, data: dict) -> dict:
        """
        准备数据以便存储到数据库，处理时间对象序列化和数据去重。
        """
        # 首先进行数据去重
        if 'daily_preferences' in data and data['daily_preferences']:
            # 去重：保留每个day_of_week的最后一个条目
            unique_prefs = {}
            for day_pref in data['daily_preferences']:
                day_of_week = day_pref.get('day_of_week')
                if day_of_week:
                    unique_prefs[day_of_week] = day_pref
            
            # 按day_of_week排序
            data['daily_preferences'] = [unique_prefs[day] for day in sorted(unique_prefs.keys())]

        return data
