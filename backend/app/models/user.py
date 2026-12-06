from __future__ import annotations
from datetime import datetime
from typing import Optional
from pydantic import BaseModel, Field


class User(BaseModel):
    id: int
    username: str = Field(..., description="用户名")
    email: str = Field(..., description="邮箱")
    created_at: datetime = Field(default_factory=datetime.now)


class CreateUserRequest(BaseModel):
    username: Optional[str] = None
    email: str
    password_hash: Optional[str] = None  # 兼容历史字段；UserDB 不持久化密码列


class UpdateUserRequest(BaseModel):
    username: Optional[str] = None
    email: Optional[str] = None
    password_hash: Optional[str] = None