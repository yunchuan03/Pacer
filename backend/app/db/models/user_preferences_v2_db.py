from sqlalchemy import Column, Integer, String, Boolean, Float, ForeignKey, DateTime, JSON
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from .base import Base

class UserPreferencesV2DB(Base):
    """用户偏好设置 V2 数据库模型"""
    __tablename__ = 'user_preferences_v2'

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey('users.id'), nullable=False, unique=True, index=True)
    
    # 存储每日偏好设置的 JSON 数据
    daily_preferences = Column(JSON, nullable=False, default=[])
    
    # 全局设置
    default_task_duration = Column(Float, nullable=False, default=1.0)
    auto_schedule_enabled = Column(Boolean, nullable=False, default=True)
    
    # 元数据
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False)
    version = Column(String(10), nullable=False, default="2.0")

    # 关系
    user = relationship("UserDB", back_populates="preferences_v2")