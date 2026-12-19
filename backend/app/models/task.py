from __future__ import annotations
from typing import Optional, List
from pydantic import BaseModel, Field, field_validator
from datetime import datetime
from .common import EventStatus, TaskStatus, Priority
from .task_launch import TaskLaunchLink

class TaskSchedule(BaseModel):
    id: int
    start_time: datetime
    end_time: datetime
    status: EventStatus

    model_config = {"from_attributes": True}


class Subtask(BaseModel):
    id: int
    task_id: int = Field(..., description="所属父任务ID")
    title: str = Field(..., description="子任务标题")
    description: Optional[str] = Field(None, description="子任务详细描述")
    status: TaskStatus = Field(TaskStatus.PENDING, description="子任务状态")
    estimated_hours: Optional[float] = Field(None, description="预估工时（小时）")
    remaining_minutes: Optional[int] = None
    defer_until: Optional[datetime] = None
    order: Optional[int] = Field(None, description="执行顺序")
    next_schedule: Optional[TaskSchedule] = None
    created_at: datetime = Field(default_factory=datetime.now)
    updated_at: datetime = Field(default_factory=datetime.now)

    model_config = {
        "validate_assignment": True,
        "extra": "forbid"
    }

class Task(BaseModel):
    id: int
    project_id: int = Field(..., description="所属项目ID")
    project_name: Optional[str] = Field(None, description="所属项目名称")
    project_priority: Optional[str] = Field(None, description="所属项目优先级")
    phase_id: Optional[int] = Field(None, description="所属阶段ID")
    phase_title: Optional[str] = Field(None, description="所属阶段名称")
    phase_order: Optional[int] = Field(None, description="所属阶段序号")
    title: str = Field(..., description="任务标题")
    description: Optional[str] = Field(None, description="任务详细描述")
    status: TaskStatus = Field(TaskStatus.PENDING, description="任务状态")
    estimated_hours: Optional[float] = Field(None, description="预估工时（小时）")
    remaining_minutes: Optional[int] = None
    defer_until: Optional[datetime] = None
    order: Optional[int] = Field(None, description="执行顺序")
    learning_resources: Optional[List[str]] = Field([], description="可参考资源")
    launch_link: Optional[TaskLaunchLink] = None
    is_overdue_scheduled: bool = Field(False, description="是否曾在过去日期排程但仍未完成（已自动回流）")
    created_at: datetime = Field(default_factory=datetime.now)
    updated_at: datetime = Field(default_factory=datetime.now)
    
    model_config = {
        "validate_assignment": True,
        "extra": "forbid"
    }
    
    @field_validator('estimated_hours')
    def validate_estimated_hours(cls, v):
        """验证预估工时必须为正数"""
        if v is not None and v <= 0:
            raise ValueError('预估工时必须大于0')
        return v
    
    @field_validator('order')
    def validate_order(cls, v):
        """验证执行顺序必须为正整数"""
        if v is not None and v <= 0:
            raise ValueError('执行顺序必须大于0')
        return v

class TaskDependency(BaseModel):
    id: int = Field(..., description="任务ID")
    depends_on_id: int = Field(..., description="依赖的任务ID")

class TaskWithSubtasks(Task):
    subtasks: List[Subtask] = Field(default_factory=list, description="子任务列表")
    blocking_tasks: List[str] = Field(default_factory=list, description="未完成的前置任务名称")
    next_schedule: Optional[TaskSchedule] = None

class TaskListResponse(BaseModel):
    tasks: List[TaskWithSubtasks] = Field(..., description="任务列表")
    total_count: int = Field(..., description="任务总数")

class TaskProgressResponse(BaseModel):
    task: TaskWithSubtasks = Field(..., description="任务信息")
    total_hours_spent: float = Field(..., description="总工作时间")
    progress_percentage: float = Field(..., description="完成百分比")
    remaining_hours: float = Field(..., description="剩余预估时间")

class CreateTaskRequest(BaseModel):
    project_id: int = Field(..., description="所属项目ID")
    phase_id: Optional[int] = Field(None, description="所属阶段ID")
    title: str = Field(..., description="任务标题")
    description: Optional[str] = Field(None, description="任务详细描述")
    estimated_hours: Optional[float] = Field(None, description="预估工时")
    order: Optional[int] = Field(None, description="执行顺序")
    learning_resources: Optional[List[str]] = Field([], description="学习资源")


class CreateSubtaskRequest(BaseModel):
    task_id: int = Field(..., description="所属父任务ID")
    title: str = Field(..., description="子任务标题")
    description: Optional[str] = Field(None, description="子任务详细描述")
    estimated_hours: Optional[float] = Field(None, description="预估工时")
    order: Optional[int] = Field(None, description="执行顺序")
class UpdateTaskRequest(BaseModel):
    phase_id: Optional[int] = Field(None, description="所属阶段ID")
    title: Optional[str] = Field(None, description="任务标题")
    description: Optional[str] = Field(None, description="任务详细描述")
    status: Optional[TaskStatus] = Field(None, description="任务状态")
    estimated_hours: Optional[float] = Field(None, description="预估工时（小时）")
    order: Optional[int] = Field(None, description="执行顺序")
    learning_resources: Optional[List[str]] = Field(None, description="可参考资源")

class UpdateSubtaskRequest(BaseModel):
    title: Optional[str] = Field(None, description="子任务标题")
    description: Optional[str] = Field(None, description="子任务详细描述")
    status: Optional[TaskStatus] = Field(None, description="子任务状态")
    estimated_hours: Optional[float] = Field(None, description="预估工时（小时）")
    order: Optional[int] = Field(None, description="执行顺序")


class TaskDecompositionResponse(BaseModel):
    task: TaskWithSubtasks = Field(..., description="更新后的任务及其子任务")
    created_subtasks: List[Subtask] = Field(default_factory=list, description="本次新建的子任务")
    used_fallback_blocks: bool = Field(False, description="是否回退为临时工作块")
