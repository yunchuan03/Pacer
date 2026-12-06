from sqlalchemy import Column, Integer, String, Text, DateTime, Boolean, JSON, ForeignKey, Enum as SQLEnum, Time, Index
from sqlalchemy.orm import relationship
from datetime import datetime
from .base import Base
from app.models.common import DayOfWeek

class HabitDB(Base):
    """
    习惯数据库模型。

    Attributes:
        id (int): 习惯的唯一标识符。
        user_id (int): 拥有该习惯的用户ID，外键关联到users表。
        name (str): 习惯名称。
        description (str): 习惯描述。
        start_time (str): 习惯开始时间 (HH:MM格式)。
        end_time (str): 习惯结束时间 (HH:MM格式)。
        repeat_days (JSON): 习惯重复的星期几列表 (JSON格式)。

        user (UserDB): 关联的用户对象。
    """
    __tablename__ = "habits"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    name = Column(String(255), nullable=False)
    description = Column(Text)
    start_time = Column(Time, nullable=False, comment="HH:MM")
    end_time = Column(Time, nullable=False, comment="HH:MM")
    repeat_days = Column(JSON, nullable=False) # List[DayOfWeek]
    
    user = relationship("UserDB", back_populates="habits")