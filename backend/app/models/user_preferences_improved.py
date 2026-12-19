from pydantic import BaseModel, ConfigDict, Field, ValidationInfo, field_serializer, field_validator
from typing import Optional, List
from datetime import date, time, datetime, timedelta

class WorkTimeSlot(BaseModel):
    """工作时间段模型"""
    start_time: time = Field(..., description="开始时间")
    end_time: time = Field(..., description="结束时间")
    description: Optional[str] = Field(None, description="时间段描述，如'上午工作时间'")
    
    @field_validator('end_time')
    @classmethod
    def validate_end_time(cls, v: time, info: ValidationInfo) -> time:
        start_time = info.data.get('start_time')
        if start_time is not None and v <= start_time:
            raise ValueError('结束时间必须晚于开始时间')
        return v

class BreakTimeSlot(BaseModel):
    """休息时间段模型"""
    start_time: time = Field(..., description="休息开始时间")
    end_time: time = Field(..., description="休息结束时间")
    break_type: str = Field(default="break", description="休息类型：break, lunch, exercise等")
    is_flexible: bool = Field(default=True, description="是否可以灵活调整")

class DayBudget(WorkTimeSlot):
    """A single calendar date can have a different budget from the weekly template."""
    max_daily_hours: float = Field(..., ge=0, le=24)


class BudgetChange(BaseModel):
    budget: Optional[DayBudget]


class DayPreferences(BaseModel):
    """单日偏好设置"""
    day_of_week: int = Field(..., ge=1, le=7, description="星期几，1=周一，7=周日")
    is_workday: bool = Field(..., description="是否为工作日")
    work_slots: List[WorkTimeSlot] = Field(default=[], description="工作时间段列表")
    break_slots: List[BreakTimeSlot] = Field(default=[], description="休息时间段列表")
    max_daily_hours: Optional[float] = Field(None, ge=0, le=24, description="每日最大工作小时数")
    flexible_window: Optional[WorkTimeSlot] = None
    date_overrides: dict[date, DayBudget] = Field(default_factory=dict)
    notes: Optional[str] = Field(None, description="备注")

    def for_date(self, day: date) -> "DayPreferences":
        budget = self.date_overrides.get(day)
        if budget is None:
            return self
        return self.model_copy(update={
            "is_workday": budget.max_daily_hours > 0,
            "max_daily_hours": budget.max_daily_hours,
            "flexible_window": WorkTimeSlot(start_time=budget.start_time, end_time=budget.end_time),
        })

    @property
    def windows(self) -> List[WorkTimeSlot]:
        return [self.flexible_window] if self.flexible_window else self.work_slots

class UserPreferencesV2(BaseModel):
    """用户偏好设置主模型 - 改进版本"""
    user_id: int = Field(..., description="用户唯一标识符")
    
    # 每日偏好设置
    daily_preferences: List[DayPreferences] = Field(
        default_factory=list, validate_default=True, description="每日偏好设置列表"
    )
    
    # 全局设置
    default_task_duration: float = Field(default=1.0, gt=0, description="默认任务时长（小时）")
    auto_schedule_enabled: bool = Field(default=True, description="自动排程功能")
    
    # 元数据
    created_at: datetime = Field(default_factory=datetime.now, description="创建时间")
    updated_at: datetime = Field(default_factory=datetime.now, description="更新时间")
    version: str = Field(default="2.0", description="配置版本")

    model_config = ConfigDict(from_attributes=True)

    @field_serializer('created_at', 'updated_at', when_used='json')
    def serialize_timestamp(self, value: datetime) -> str:
        return value.isoformat()

    @field_validator('daily_preferences', mode='before')
    @classmethod
    def normalize_empty_preferences(cls, value):
        return [] if value is None else value

    @field_validator('daily_preferences')
    @classmethod
    def ensure_daily_preferences(cls, daily_prefs: List[DayPreferences]) -> List[DayPreferences]:
        """补齐一周七天，同一天有多条设置时保留最后一条。"""
        unique_prefs = {pref.day_of_week: pref for pref in daily_prefs}
        for day in range(1, 8):
            if day not in unique_prefs:
                is_workday = day <= 5
                unique_prefs[day] = DayPreferences(
                    day_of_week=day,
                    is_workday=is_workday,
                    work_slots=[
                        WorkTimeSlot(start_time=time(9), end_time=time(12), description='上午工作时间'),
                        WorkTimeSlot(start_time=time(14), end_time=time(18), description='下午工作时间'),
                    ] if is_workday else [],
                    break_slots=[
                        BreakTimeSlot(start_time=time(12), end_time=time(14), break_type='lunch'),
                    ] if is_workday else [],
                    max_daily_hours=8.0 if is_workday else 0.0,
                )
        return [unique_prefs[day] for day in range(1, 8)]

    def get_day_preferences(self, day_of_week: int) -> Optional[DayPreferences]:
        """获取指定星期几的偏好设置"""
        for pref in self.daily_preferences:
            if pref.day_of_week == day_of_week:
                return pref
        return None

    def get_work_hours_for_day(self, day_of_week: int) -> float:
        """计算指定日期的总工作小时数"""
        day_pref = self.get_day_preferences(day_of_week)
        if not day_pref or not day_pref.is_workday or not day_pref.windows:
            return 0.0

        if day_pref.flexible_window:
            window = day_pref.flexible_window
            start = datetime.combine(date.today(), window.start_time)
            end = datetime.combine(date.today(), window.end_time)
            hours = 0.0
            for pause in sorted(day_pref.break_slots, key=lambda slot: slot.start_time):
                until = min(end, datetime.combine(date.today(), pause.start_time))
                hours += max(0, (until - start).total_seconds() / 3600)
                start = max(start, datetime.combine(date.today(), pause.end_time))
            hours += max(0, (end - start).total_seconds() / 3600)
            return round(min(hours, day_pref.max_daily_hours if day_pref.max_daily_hours is not None else 24), 2)
        
        total_hours = 0.0
        for slot in day_pref.work_slots:
            start_dt = datetime.combine(datetime.today(), slot.start_time)
            end_dt = datetime.combine(datetime.today(), slot.end_time)
            if end_dt < start_dt:  # 跨天情况
                end_dt += timedelta(days=1)
            duration = (end_dt - start_dt).total_seconds() / 3600
            total_hours += duration
        
        return round(total_hours, 2)

    def is_available_at_time(self, day_of_week: int, check_time: time) -> bool:
        """检查指定时间是否可用（不在休息时间内）"""
        day_pref = self.get_day_preferences(day_of_week)
        if not day_pref:
            return False
        
        # 检查是否在工作时间段内
        in_work_slot = False
        for slot in day_pref.windows:
            if slot.start_time <= check_time < slot.end_time:
                in_work_slot = True
                break
        
        if not in_work_slot:
            return False
        
        # 检查是否在休息时间内
        for break_slot in day_pref.break_slots:
            if break_slot.start_time <= check_time < break_slot.end_time:
                return False
        
        return True

    def get_total_weekly_hours(self) -> float:
        """计算一周的总工作小时数"""
        total = 0.0
        for day in range(1, 8):
            total += self.get_work_hours_for_day(day)
        return round(total, 2)

    def get_workdays_count(self) -> int:
        """获取工作日数量"""
        return sum(1 for pref in self.daily_preferences if pref.is_workday)

# 创建和更新的请求模型
class UserPreferencesCreateV2(BaseModel):
    user_id: int
    daily_preferences: Optional[List[DayPreferences]] = None
    default_task_duration: Optional[float] = None
    auto_schedule_enabled: Optional[bool] = None

class UserPreferencesUpdateV2(BaseModel):
    daily_preferences: Optional[List[DayPreferences]] = None
    default_task_duration: Optional[float] = None
    auto_schedule_enabled: Optional[bool] = None

# 简化的查询模型
class UserPreferencesSummary(BaseModel):
    """用户偏好摘要，用于快速查询"""
    user_id: int
    total_weekly_hours: float
    workdays_count: int
    auto_schedule_enabled: bool
    last_updated: datetime
