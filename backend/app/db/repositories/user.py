from typing import Optional

from sqlalchemy.orm import Session

from app.db.models import UserDB
from app.db.repositories.base import BaseRepository
from app.models.user import CreateUserRequest, UpdateUserRequest


class UserRepository(BaseRepository[UserDB, CreateUserRequest, UpdateUserRequest]):
    def __init__(self, db: Session):
        super().__init__(UserDB, db)

    """
    用户数据仓库，提供用户相关的数据库操作。
    继承自 BaseRepository，并指定 UserDB 作为模型，CreateUserRequest 和 UpdateUserRequest 作为创建和更新的 Schema。
    """


    def get_by_email(self, *, email: str) -> Optional[UserDB]:
        """
        根据邮箱获取用户。

        Args:
            email (str): 用户邮箱。

        Returns:
            Optional[UserDB]: 匹配的用户记录，如果不存在则为 None。
        """
        return self.db.query(UserDB).filter(UserDB.email == email).first()