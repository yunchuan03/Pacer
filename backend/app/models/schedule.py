from __future__ import annotations

from datetime import date, datetime
from typing import List, Literal, Optional

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_serializer, field_validator, model_validator

from .common import EventStatus, SourceType
from .task_launch import TaskLaunchLink


def serialize_actual_time(value: Optional[datetime]) -> Optional[datetime]:
    return value.astimezone() if value is not None else None


class EventBase(BaseModel):
    title: str = Field(..., description="事件标题")
    description: Optional[str] = Field(None, description="事件的详细描述")
    start_time: datetime = Field(..., description="计划开始时间")
    end_time: datetime = Field(..., description="计划结束时间")
    is_flexible: bool = Field(False, description="是否为弹性事件")
    status: EventStatus = Field(default=EventStatus.PENDING, description="事件状态")
    source_type: SourceType = Field(default=SourceType.CUSTOM, description="事件类型")
    source_id: Optional[int] = Field(None, description="来源ID（如任务或习惯的ID）")

    @field_validator("start_time", "end_time")
    @classmethod
    def calendar_time(cls, value: datetime) -> datetime:
        return value.replace(tzinfo=None)


class EventCreate(EventBase):
    user_id: int = Field(..., description="所属用户ID")


class PlannedBlock(BaseModel):
    source_type: Literal["task", "subtask"]
    source_id: int
    start_time: datetime
    end_time: datetime


class TaskProgress(BaseModel):
    source_type: Literal["task", "subtask"]
    source_id: int = Field(gt=0)
    event_id: Optional[int] = Field(None, gt=0)
    action: Literal["complete", "defer", "remaining", "undo_defer"]
    remaining_minutes: Optional[int] = Field(None, ge=1, le=600000)
    defer_until: Optional[datetime] = None
    expected_defer_until: Optional[datetime] = None
    start_time: Optional[datetime] = None
    end_time: Optional[datetime] = None

    @field_validator("start_time", "end_time", "defer_until", "expected_defer_until")
    @classmethod
    def calendar_time(cls, value: Optional[datetime]) -> Optional[datetime]:
        return value.replace(tzinfo=None) if value else None

    @model_validator(mode="after")
    def check_action(self):
        if (self.action == "remaining") != (self.remaining_minutes is not None):
            raise ValueError("请提供剩余分钟数")
        if self.action == "defer" and not self.defer_until:
            raise ValueError("需要指定推迟到的时间")
        if not self.event_id and (not self.start_time or not self.end_time or self.end_time <= self.start_time):
            raise ValueError("需要有效的建议时段")
        if self.action == "undo_defer" and (
            self.event_id or not self.expected_defer_until or
            (self.defer_until and self.defer_until > self.start_time)
        ):
            raise ValueError("缺少有效的推迟记录")
        return self


class DayPlan(BaseModel):
    schedule_date: date
    not_before: datetime
    blocks: List[PlannedBlock] = Field(max_length=96)
    include_habits: bool = False


class EventUpdate(BaseModel):
    expected_start_time: Optional[datetime] = None
    expected_end_time: Optional[datetime] = None
    title: Optional[str] = None
    description: Optional[str] = None
    start_time: Optional[datetime] = None
    end_time: Optional[datetime] = None
    is_flexible: Optional[bool] = None
    status: Optional[EventStatus] = None
    source_type: Optional[SourceType] = None
    source_id: Optional[int] = None
    actual_start_time: Optional[datetime] = None
    actual_end_time: Optional[datetime] = None

    @field_validator("start_time", "end_time", "expected_start_time", "expected_end_time")
    @classmethod
    def calendar_time(cls, value: Optional[datetime]) -> Optional[datetime]:
        return EventBase.calendar_time(value) if value is not None else None

    @field_validator("actual_start_time", "actual_end_time")
    @classmethod
    def actual_time(cls, value: Optional[datetime]) -> Optional[datetime]:
        return value.astimezone().replace(tzinfo=None) if value is not None and value.tzinfo else value


class EventWorkLog(BaseModel):
    continued_from: Optional[int] = None
    planned_seconds: Optional[int] = Field(None, ge=0)
    elapsed_seconds: int = Field(0, ge=0)
    resumed_at: Optional[AwareDatetime] = None
    completion: Optional[Literal["segment", "task"]] = None


class Event(EventBase):
    id: int
    actual_start_time: Optional[datetime] = None
    actual_end_time: Optional[datetime] = None
    work_log: Optional[EventWorkLog] = None
    resolved_source_type: Optional[str] = None
    scheduling_status: Optional[str] = None
    scheduling_reason: Optional[str] = None
    parent_task_id: Optional[int] = None
    project_id: Optional[int] = None
    project_name: Optional[str] = None
    phase_title: Optional[str] = None
    launch_link: Optional[TaskLaunchLink] = None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)

    @field_serializer("actual_start_time", "actual_end_time", when_used="json")
    def encode_actual_time(self, value: Optional[datetime]) -> Optional[datetime]:
        return serialize_actual_time(value)


class DailyScheduleResponse(BaseModel):
    user_id: int
    schedule_date: date
    events: List[Event]
    scheduling_summary: Optional[dict] = None

    model_config = ConfigDict(from_attributes=True)


class ScheduleResponse(BaseModel):
    user_id: int
    events: List[Event]
    scheduling_summary: Optional[dict] = None

    model_config = ConfigDict(from_attributes=True)


class AIScheduleResponse(ScheduleResponse):
    pass


class ScheduleCandidate(BaseModel):
    defer_until: Optional[datetime] = None
    source_type: str
    source_id: int
    title: str
    description: Optional[str] = None
    estimated_hours: float = 1.0
    project_id: Optional[int] = None
    project_name: Optional[str] = None
    project_priority: Optional[str] = None
    project_end_date: Optional[date] = None
    parent_task_id: Optional[int] = None
    order: Optional[int] = None
    scheduling_status: str = "pending"
    scheduling_reason: Optional[str] = None
    requires_decomposition: bool = False
    dependency_blocked: bool = False
    is_subtask: bool = False


class ProjectTimelineDay(BaseModel):
    date: date
    primary_project_id: Optional[int] = None
    primary_project_name: Optional[str] = None
    primary_project_allocated_hours: Optional[float] = None
    allocated_hours: float = 0.0
    remaining_capacity_hours: float = 0.0
    supporting_project_ids: List[int] = Field(default_factory=list)


class ProjectTimelineResponse(BaseModel):
    user_id: int
    days: int
    generated_at: datetime
    timeline: List[ProjectTimelineDay]
    backlog_summary: List[dict] = Field(default_factory=list)
