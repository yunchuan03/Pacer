from typing import Any, Dict, Generic, List, Optional, Type, TypeVar, Union

from fastapi.encoders import jsonable_encoder
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.db.models import Base

ModelType = TypeVar("ModelType", bound=Base)
CreateSchemaType = TypeVar("CreateSchemaType", bound=BaseModel)
UpdateSchemaType = TypeVar("UpdateSchemaType", bound=BaseModel)


class BaseRepository(Generic[ModelType, CreateSchemaType, UpdateSchemaType]):
    """
    所有数据库操作的基类。

    Args:
        ModelType: SQLAlchemy 模型类型。
        CreateSchemaType: 用于创建操作的 Pydantic Schema 类型。
        UpdateSchemaType: 用于更新操作的 Pydantic Schema 类型。
    """
    def __init__(self, model: Type[ModelType], db: Session):
        """
        初始化 BaseRepository 实例。

        Args:
            model (Type[ModelType]): 关联的 SQLAlchemy 模型。
            db (Session): 数据库会话。
        """
        self.model = model
        self.db = db

    def get(self, id: Any) -> Optional[ModelType]:
        """
        根据 ID 获取单个记录。

        Args:
            id (Any): 记录的 ID。

        Returns:
            Optional[ModelType]: 匹配的记录，如果不存在则为 None。
        """
        return self.db.query(self.model).filter(self.model.id == id).first()

    def get_multi(self, *, skip: int = 0, limit: int = 100) -> List[ModelType]:
        """
        获取多条记录。

        Args:
            skip (int): 跳过的记录数。
            limit (int): 返回的最大记录数。

        Returns:
            List[ModelType]: 记录列表。
        """
        return self.db.query(self.model).offset(skip).limit(limit).all()

    def get_multi_by_user(
        self, *, user_id: int, skip: int = 0, limit: int = 100
    ) -> List[ModelType]:
        """
        根据用户 ID 获取多条记录。

        Args:
            user_id (int): 用户 ID。
            skip (int): 跳过的记录数。
            limit (int): 返回的最大记录数。

        Returns:
            List[ModelType]: 记录列表。
        """
        return (
            self.db.query(self.model)
            .filter(self.model.user_id == user_id)
            .offset(skip)
            .limit(limit)
            .all()
        )

    def create(self, *, obj_in: Union[CreateSchemaType, Dict[str, Any]]) -> ModelType:
        """
        创建新记录。

        Args:
            obj_in (Union[CreateSchemaType, Dict[str, Any]]): 包含创建数据的 Pydantic Schema 对象或字典。

        Returns:
            ModelType: 创建的记录。
        """
        if isinstance(obj_in, dict):
            obj_in_data = obj_in
        else:
            obj_in_data = obj_in.model_dump()
        db_obj = self.model(**obj_in_data)
        self.db.add(db_obj)
        self.db.commit()
        self.db.refresh(db_obj)
        return db_obj

    def update(
        self, *, db_obj: ModelType, obj_in: Union[UpdateSchemaType, Dict[str, Any]]
    ) -> ModelType:
        """
        更新现有记录。

        Args:
            db_obj (ModelType): 要更新的数据库对象。
            obj_in (Union[UpdateSchemaType, Dict[str, Any]]): 包含更新数据的 Pydantic Schema 对象或字典。

        Returns:
            ModelType: 更新后的记录。
        """
        obj_data = jsonable_encoder(db_obj)
        if isinstance(obj_in, dict):
            update_data = obj_in
        else:
            update_data = obj_in.model_dump(exclude_unset=True)
        for field in obj_data:
            if field in update_data:
                setattr(db_obj, field, update_data[field])
        self.db.add(db_obj)
        self.db.commit()
        self.db.refresh(db_obj)
        return db_obj

    def remove(self, *, id: int) -> Optional[ModelType]:
        """
        根据 ID 删除记录。

        Args:
            id (int): 要删除记录的 ID。

        Returns:
            Optional[ModelType]: 被删除的记录，若不存在则返回 None。
        """
        obj = self.get(id=id)
        if obj is None:
            return None
        self.db.delete(obj)
        self.db.commit()
        return obj

    def get_by_user(self, *, id: int, user_id: int) -> Optional[ModelType]:
        """
        根据 ID 和用户 ID 获取单个记录。

        Args:
            id (int): 记录的 ID。
            user_id (int): 用户 ID。

        Returns:
            Optional[ModelType]: 匹配的记录，如果不存在则为 None。
        """
        return (
            self.db.query(self.model)
            .filter(self.model.id == id, self.model.user_id == user_id)
            .first()
        )

    def remove_by_user(self, *, id: int, user_id: int) -> ModelType:
        """
        根据 ID 和用户 ID 删除记录。

        Args:
            id (int): 要删除记录的 ID。
            user_id (int): 用户 ID。

        Returns:
            ModelType: 被删除的记录。
        """
        obj = self.get_by_user(id=id, user_id=user_id)
        if obj:
            self.db.delete(obj)
            self.db.commit()
        return obj
