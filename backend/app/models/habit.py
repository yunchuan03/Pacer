from __future__ import annotations
from typing import List, Optional
from pydantic import BaseModel, ConfigDict
from datetime import time
from enum import Enum
from .common import DayOfWeek

class Habit(BaseModel):
    id: int
    user_id: int
    name: str
    description: Optional[str] = None
    start_time: time
    end_time: time
    repeat_days: List[DayOfWeek]

    model_config = ConfigDict(from_attributes=True)


class HabitCreate(BaseModel):
    user_id: int  # 暂时添加 user_id 以便在没有身份验证的情况下进行测试
    name: str
    description: Optional[str] = None
    start_time: time
    end_time: time
    repeat_days: List[DayOfWeek]


class HabitUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    start_time: Optional[time] = None
    end_time: Optional[time] = None
    repeat_days: Optional[List[DayOfWeek]] = None


class HabitListResponse(BaseModel):
    habits: List[Habit]


class HabitDeleteRequest(BaseModel):
    habit_id: int