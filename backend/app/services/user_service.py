from datetime import datetime
from typing import Optional

from sqlalchemy.orm import Session

from app.db.repositories.user import UserRepository
from app.db.utils import db_user_to_model
from app.models.user import CreateUserRequest, UpdateUserRequest, User


class UserService:
    """用户业务服务，负责用户创建与资料更新校验。"""

    def __init__(self, db: Session, user_repo: Optional[UserRepository] = None):
        self.db = db
        self.user_repo = user_repo or UserRepository(db)

    def create_user(self, request: CreateUserRequest) -> User:
        if self.user_repo.get_by_email(email=request.email):
            raise ValueError("邮箱已被注册")

        raw_username = (request.username or "").strip()
        if not raw_username:
            raw_username = request.email.split("@", 1)[0].strip() or request.email.strip()

        user_data = {
            "username": raw_username,
            "email": request.email,
            "created_at": datetime.now(),
        }
        db_user = self.user_repo.create(obj_in=user_data)
        return db_user_to_model(db_user)

    def update_user(self, user_id: int, request: UpdateUserRequest) -> Optional[User]:
        raw_update_data = request.model_dump(exclude_unset=True)
        if not raw_update_data:
            raise ValueError("没有提供任何更新数据")

        allowed_fields = {"username", "email"}
        update_data = {
            key: value
            for key, value in raw_update_data.items()
            if key in allowed_fields and value is not None
        }
        if not update_data:
            raise ValueError("没有提供有效的用户更新字段")

        db_user = self.user_repo.get(id=user_id)
        if not db_user:
            return None

        updated_user = self.user_repo.update(db_obj=db_user, obj_in=update_data)
        return db_user_to_model(updated_user)

    def delete_user(self, user_id: int) -> bool:
        return self.user_repo.remove(id=user_id) is not None

    def get_user(self, user_id: int) -> Optional[User]:
        db_user = self.user_repo.get(id=user_id)
        if not db_user:
            return None
        return db_user_to_model(db_user)
