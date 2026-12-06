from pydantic import BaseModel, ConfigDict
from datetime import date, datetime

class DailyStatsBase(BaseModel):
    """日报统计基础模型"""
    date: date
    active_projects_count: int
    completed_events_count: int
    estimated_hours_sum: float
    actual_hours_sum: float
    overload_index: float

class DailyStatsCreate(DailyStatsBase):
    """创建日报统计模型"""
    user_id: int

class DailyStats(DailyStatsBase):
    """日报统计模型"""
    id: int
    user_id: int
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)
