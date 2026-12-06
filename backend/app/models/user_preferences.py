from pydantic import BaseModel, ConfigDict, Field, ValidationInfo, field_validator
from typing import Optional
from datetime import date, datetime, time, timedelta

class UserPreferences(BaseModel):
    user_id: int = Field(..., description="用户唯一标识符，用于关联用户表")
    day_of_week: int = Field(..., ge=1, le=7, description="星期几，1代表周一，7代表周日")
    is_workday: bool = Field(..., description="当天是否为工作日")
    preferred_start_time: time = Field(..., description="期望的开始工作时间")
    preferred_end_time: time = Field(..., description="期望的结束工作时间")
    expected_work_hours: Optional[float] = Field(None, gt=0, validate_default=True, description="期望的总工作小时数")
    model_config = ConfigDict(from_attributes=True)

    @field_validator('expected_work_hours', mode='before')
    @classmethod
    def calculate_expected_work_hours(cls, value: Optional[float], info: ValidationInfo) -> Optional[float]:
        """根据开始和结束时间自动计算工作小时数"""
        start_time = info.data.get('preferred_start_time')
        end_time = info.data.get('preferred_end_time')
        if start_time is None or end_time is None:
            return value

        if (start_time.utcoffset() is None) != (end_time.utcoffset() is None):
            raise ValueError('开始和结束时间须使用一致的时区格式')

        start = datetime.combine(date.today(), start_time)
        end = datetime.combine(start.date(), end_time)
        if end < start:
            end += timedelta(days=1)
        return round((end - start).total_seconds() / 3600, 2)

class UserPreferencesCreate(BaseModel):
    user_id: int
    day_of_week: int
    is_workday: bool
    preferred_start_time: time
    preferred_end_time: time

class UserPreferencesUpdate(BaseModel):
    is_workday: Optional[bool] = None
    preferred_start_time: Optional[time] = None
    preferred_end_time: Optional[time] = None
    expected_work_hours: Optional[float] = None
