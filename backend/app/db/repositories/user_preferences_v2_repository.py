from typing import Optional, Dict, Any
from sqlalchemy.orm import Session
from app.db.models import UserPreferencesV2DB
from app.db.repositories.base import BaseRepository
from app.models.user_preferences_improved import UserPreferencesV2, UserPreferencesCreateV2, UserPreferencesUpdateV2

class UserPreferencesV2Repository(BaseRepository[UserPreferencesV2DB, UserPreferencesCreateV2, UserPreferencesUpdateV2]):
    def __init__(self, db: Session):
        super().__init__(UserPreferencesV2DB, db)

    def get_by_user_id(self, *, user_id: int) -> Optional[UserPreferencesV2DB]:
        """
        根据用户ID获取用户偏好设置V2。

        Args:
            user_id (int): 用户ID。

        Returns:
            Optional[UserPreferencesV2DB]: 匹配的用户偏好设置记录，如果不存在则为 None。
        """
        return self.db.query(UserPreferencesV2DB).filter_by(user_id=user_id).first()

    def create_or_update(self, *, user_id: int, obj_in) -> UserPreferencesV2DB:
        """
        创建或更新用户偏好设置V2。

        Args:
            user_id (int): 用户ID。
            obj_in: 创建数据（可以是字典或Pydantic模型）。

        Returns:
            UserPreferencesV2DB: 创建或更新后的记录。
        """
        db_obj = self.get_by_user_id(user_id=user_id)
        
        if db_obj:
            # 更新现有记录
            if isinstance(obj_in, dict):
                update_data = obj_in.copy()
            else:
                update_data = obj_in.model_dump(exclude_unset=True)
            if 'user_id' in update_data:
                del update_data['user_id']  # 不允许更新 user_id
            return self.update(db_obj=db_obj, obj_in=update_data)
        else:
            # 创建新记录
            if isinstance(obj_in, dict):
                create_data = obj_in.copy()
            else:
                create_data = obj_in.model_dump()
            create_data['user_id'] = user_id
            return self.create(obj_in=create_data)

    def update_by_user_id(self, *, user_id: int, obj_in) -> Optional[UserPreferencesV2DB]:
        """
        根据用户ID更新用户偏好设置V2。

        Args:
            user_id (int): 用户ID。
            obj_in: 更新数据（可以是字典或Pydantic模型）。

        Returns:
            Optional[UserPreferencesV2DB]: 更新后的记录，如果不存在则为 None。
        """
        db_obj = self.get_by_user_id(user_id=user_id)
        if db_obj:
            return self.update(db_obj=db_obj, obj_in=obj_in)
        return None

    def delete_by_user_id(self, *, user_id: int) -> Optional[UserPreferencesV2DB]:
        """
        根据用户ID删除用户偏好设置V2。

        Args:
            user_id (int): 用户ID。

        Returns:
            Optional[UserPreferencesV2DB]: 删除的记录，如果不存在则为 None。
        """
        db_obj = self.get_by_user_id(user_id=user_id)
        if db_obj:
            return self.remove(id=db_obj.id)
        return None
