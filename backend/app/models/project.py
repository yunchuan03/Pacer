from __future__ import annotations
from typing import List, Optional

from pydantic import BaseModel, Field, field_validator
from datetime import date, datetime
from .common import PhaseStatus, ProjectStatus, ProjectType, Priority
from .task import Task, TaskWithSubtasks
from .ai import AIPhaseInfo, AITaskInfo


class ProjectPhase(BaseModel):
    id: int
    project_id: int
    title: str
    description: Optional[str] = None
    deliverable: Optional[str] = None
    order: int = 1
    estimated_hours: float = 0.0
    status: PhaseStatus = PhaseStatus.OUTLINE
    is_expanded: bool = False
    total_tasks: int = 0
    completed_tasks: int = 0
    progress: float = 0.0
    created_at: datetime = Field(default_factory=datetime.now)
    updated_at: datetime = Field(default_factory=datetime.now)


class Project(BaseModel):
    id: int
    user_id: int
    name: str
    description: Optional[str] = None
    type: ProjectType = Field(ProjectType.OTHER, description="项目类型")
    status: ProjectStatus = Field(ProjectStatus.IN_PROGRESS, description="项目状态") # Changed default to IN_PROGRESS
    priority: Priority = Field(Priority.MEDIUM, description="项目优先级")
    start_date: Optional[date] = Field(None, description="项目开始日期")
    end_date: Optional[date] = Field(None, description="结束日期")
    total_estimated_hours: Optional[float] = Field(None, description="项目总预估工时")
    success_metrics: Optional[str] = Field(None, description="成功指标（JSON字符串格式）")
    created_at: datetime = Field(default_factory=datetime.now)
    updated_at: datetime = Field(default_factory=datetime.now)

    # 动态统计字段
    total_tasks: int = Field(0, description="项目下的任务总数")
    completed_tasks: int = Field(0, description="项目中已完成的任务数")
    in_progress_tasks: int = Field(0, description="项目中进行中的任务数")
    pending_tasks: int = Field(0, description="项目中待处理的任务数")
    progress: float = Field(0.0, description="项目完成进度百分比 (0.0-100.0)")
    phases: List[ProjectPhase] = Field(default_factory=list, description="项目阶段路标列表")

    @property
    def success_metrics_list(self) -> List[str]:
        """将success_metrics字符串转换为列表"""
        if not self.success_metrics:
            return []
        try:
            import json
            return json.loads(self.success_metrics)
        except (json.JSONDecodeError, TypeError):
            # 如果解析失败，尝试按行分割
            return [line.strip() for line in self.success_metrics.split('\n') if line.strip()]
    
    @classmethod
    def set_success_metrics_from_list(cls, metrics_list: List[str]) -> str:
        """将成功指标列表转换为JSON字符串"""
        if not metrics_list:
            return ""
        import json
        return json.dumps(metrics_list, ensure_ascii=False)
    
    @field_validator('total_estimated_hours')
    def validate_total_estimated_hours(cls, v):
        """验证总预估工时必须为正数"""
        if v is not None and v <= 0:
            raise ValueError('总预估工时必须大于0')
        return v
    
    @field_validator('end_date')
    def validate_end_date(cls, v, values):
        """验证结束日期必须晚于开始日期"""
        if v is not None and 'start_date' in values.data and values.data['start_date'] is not None:
            if v <= values.data['start_date']:
                raise ValueError('结束日期必须晚于开始日期')
        return v
    
    @field_validator('name')
    def validate_name(cls, v):
        """验证项目名称不能为空"""
        if not v or not v.strip():
            raise ValueError('项目名称不能为空')
        return v.strip()
class ProjectListResponse(BaseModel):
    projects: List[Project] = Field(..., description="项目列表")
    total_count: int = Field(..., description="项目总数")
class UpdateProjectRequest(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[str] = None
    type: Optional[ProjectType] = None
    priority: Optional[Priority] = None
    status: Optional[ProjectStatus] = None
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    total_estimated_hours: Optional[float] = None

    @field_validator('total_estimated_hours')
    def validate_total_estimated_hours(cls, v):
        if v is not None and v <= 0:
            raise ValueError('总预估工时必须大于0')
        return v
class CreateProjectRequest(BaseModel):
    creation_key: Optional[str] = Field(default=None, min_length=1, max_length=1024)
    user_id: int # Add user_id field
    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    type: Optional[ProjectType] = ProjectType.OTHER # Add type field with default
    priority: Priority = Priority.MEDIUM
    status: ProjectStatus = ProjectStatus.IN_PROGRESS # Default status to IN_PROGRESS
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    success_metrics: Optional[List[str]] = Field(None, description="成功指标列表")
    phases: Optional[List[AIPhaseInfo]] = Field(None, description="项目阶段列表")
    tasks: Optional[List[AITaskInfo]] = Field(None, description="任务列表")
    # 从前端接收的额外字段，用于保存AI生成的完整计划
    ai_plan_data: Optional[dict] = Field(None, description="AI生成的完整计划数据") 
    # 从前端接收的额外字段，用于项目总预估工时
    total_estimated_hours: Optional[float] = Field(None, description="项目总预估工时")


class CreatePhaseRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=255, description="阶段标题")
    description: Optional[str] = Field(None, description="阶段说明")
    deliverable: Optional[str] = Field(None, description="阶段交付物")
    estimated_hours: float = Field(0.0, ge=0, description="预计总工时（小时）")
    order: Optional[int] = Field(None, ge=1, description="阶段顺序，不填则追加至末尾")

    @field_validator("title")
    def validate_phase_title(cls, v):
        if not v or not v.strip():
            raise ValueError("阶段标题不能为空")
        return v.strip()


class CreatePhaseResponse(BaseModel):
    phase: ProjectPhase
    project: Project


class ExpandPhaseRequest(BaseModel):
    additional_context: Optional[str] = Field(None, description="展开阶段时的额外要求或前阶段复盘")
    daily_hours: Optional[float] = Field(None, description="每日可用小时数")


class GenerateNextPhaseRequest(BaseModel):
    additional_context: Optional[str] = Field(None, description="对下一阶段的方向要求或上阶段复盘")
    daily_hours: Optional[float] = Field(None, description="每日可用小时数")
    auto_expand: bool = Field(True, description="是否同步生成该阶段的可执行任务列表")


class ExpandPhaseResponse(BaseModel):
    phase: ProjectPhase
    created_tasks: List[TaskWithSubtasks] = Field(default_factory=list)
    project: Project
