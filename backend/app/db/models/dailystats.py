from sqlalchemy import Column, Integer, Date, Float, DateTime, ForeignKey
from sqlalchemy.sql import func
from app.db.models.base import Base

class DailyStats(Base):
    __tablename__ = "daily_stats"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    date = Column(Date, nullable=False)
    active_projects_count = Column(Integer, default=0)
    completed_events_count = Column(Integer, default=0)
    estimated_hours_sum = Column(Float, default=0.0)
    actual_hours_sum = Column(Float, default=0.0)
    overload_index = Column(Float, default=0.0)
    created_at = Column(DateTime, default=func.now())
    updated_at = Column(DateTime, default=func.now(), onupdate=func.now())