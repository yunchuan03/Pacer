from sqlalchemy import Column, Integer, String, Text, DateTime, Boolean, ForeignKey, Index, JSON
from sqlalchemy.orm import relationship
from datetime import datetime
from .base import Base, portable_enum
from app.models.common import SourceType, EventStatus




class EventDB(Base):
    """
    事件数据库模型。

    Attributes:
        id (int): 事件的唯一标识符。
        user_id (int): 拥有该事件的用户ID，外键关联到users表。
        source_id (int): 来源ID（例如task_id或habit_id），可为空。
        title (str): 事件标题。
        description (str): 事件详细描述。
        start_time (datetime): 计划开始时间。
        end_time (datetime): 计划结束时间。
        is_flexible (bool): 是否为弹性事件。
        status (EventStatus): 事件当前状态。
        source_type (SourceType): 事件来源类型。
        actual_start_time (datetime): 实际开始时间。
        actual_end_time (datetime): 实际结束时间。
        created_at (datetime): 事件创建时间。
        updated_at (datetime): 事件最后更新时间。

        user (UserDB): 关联的用户对象。
    """
    __tablename__ = "events"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    
    source_id = Column(Integer, nullable=True, comment="关联的来源ID (例如任务ID、习惯ID)")
    source_type = Column(portable_enum(SourceType), nullable=False, default=SourceType.CUSTOM, comment="事件的类型")
    title = Column(String(255), nullable=False, comment="事件的标题")
    description = Column(Text, comment="事件的详细描述")
    start_time = Column(DateTime, nullable=False, comment="计划开始时间")
    end_time = Column(DateTime, nullable=False, comment="计划结束时间")
    is_flexible = Column(Boolean, default=False, comment="是否为弹性事件")
    status = Column(portable_enum(EventStatus), nullable=False, default=EventStatus.PENDING, comment="事件当前的状态")
    actual_start_time = Column(DateTime, nullable=True, comment="实际开始时间")
    actual_end_time = Column(DateTime, nullable=True, comment="实际结束时间")
    work_log = Column(JSON(none_as_null=True), nullable=True)
    created_at = Column(DateTime, default=datetime.now)
    updated_at = Column(DateTime, default=datetime.now, onupdate=datetime.now)
    user = relationship("UserDB", back_populates="events")
    __table_args__ = (
        Index('ix_events_user_id_start_time', 'user_id', 'start_time'),
    )


class EventCreationDB(Base):
    __tablename__ = "event_creations"

    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    request_key = Column(String(128), primary_key=True)
    event_id = Column(Integer, ForeignKey("events.id", ondelete="CASCADE"), index=True)
