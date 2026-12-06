from sqlalchemy import Column, Integer, String, DateTime
from sqlalchemy.orm import relationship
from datetime import datetime
from .base import Base

class UserDB(Base):
    """
    用户数据库模型。

    Attributes:
        id (int): 用户的唯一标识符。
        username (str): 用户名，唯一且非空。
        email (str): 用户邮箱，唯一且非空。
        created_at (datetime): 用户创建时间。

        projects (List[ProjectDB]): 关联的项目列表。
        events (List[EventDB]): 关联的事件列表。
        habits (List[HabitDB]): 关联的习惯列表。
    """
    __tablename__ = "users"
    
    id = Column(Integer, primary_key=True, autoincrement=True)
    username = Column(String(255), unique=True, nullable=False)
    email = Column(String(255), unique=True, nullable=False)
    created_at = Column(DateTime, nullable=False, default=datetime.now)
    
    # 关系: 使用字符串引用其他模型，防止循环导入
    projects = relationship("ProjectDB", back_populates="user", cascade="all, delete-orphan")
    events = relationship("EventDB", back_populates="user", cascade="all, delete-orphan")
    habits = relationship("HabitDB", back_populates="user", cascade="all, delete-orphan")
    preferences = relationship("UserPreferencesDB", uselist=False, back_populates="user", cascade="all, delete-orphan")
    preferences_v2 = relationship("UserPreferencesV2DB", uselist=False, back_populates="user", cascade="all, delete-orphan")
    ai_configs = relationship("AIConfigDB", back_populates="user", cascade="all, delete-orphan")
    ai_prompt_configs = relationship("AIPromptConfigDB", back_populates="user", cascade="all, delete-orphan")
