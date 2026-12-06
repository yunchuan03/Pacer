from __future__ import annotations
from pydantic import BaseModel, Field, field_validator
from typing import List, Optional, Union
from datetime import date
from .common import Priority, ProjectType

class AIPlanRequest(BaseModel):
    creation_key: Optional[str] = Field(default=None, min_length=1, max_length=1024)
    user_id: int = Field(..., description="用户ID")
    goal: str = Field(..., description="目标")
    end_date: date = Field(..., description="目标完成日期")
    priority: Priority = Field(Priority.MEDIUM, description="项目优先级")
    project_type: ProjectType = Field(ProjectType.LEARNING, description="项目类型")
    daily_hours: Optional[float] = Field(2.0, description="每日可用时间")
    current_level: Optional[str] = Field(None, description="当前水平")
    preferred_learning_style: Optional[str] = Field(None, description="偏好的学习方式")
    additional_context: Optional[str] = Field(None, description="额外上下文信息")


class AITaskSuggestion(BaseModel):
    title: str = Field(..., description="任务标题")
    description: str = Field(..., description="任务描述")
    estimated_hours: float = Field(..., description="预估工时")
    order: int = Field(..., description="执行顺序")
    phase_order: Optional[int] = Field(default=1, description="所属阶段序号")
    learning_resources: List[str] = Field([], description="可参考资源")


class AIPhaseInfo(BaseModel):
    title: str = Field(..., description="阶段标题")
    description: Optional[str] = Field(default=None, description="阶段描述")
    deliverable: Optional[str] = Field(default=None, description="阶段核心交付物")
    order: int = Field(..., description="阶段顺序")
    estimated_hours: float = Field(..., description="阶段预估工时")
    is_expanded: bool = Field(default=False, description="是否已展开具体任务")

# AI响应中的项目信息模型
class AIProjectInfo(BaseModel):
    name: str = Field(..., description="项目名称")
    description: str = Field(..., description="项目描述")
    priority: str = Field(..., description="优先级")
    start_date: Optional[date] = Field(None, description="项目开始日期")
    end_date: Optional[date] = Field(None, description="项目截止日期")
    total_estimated_hours: float = Field(..., description="总预估工时")
    success_metrics: List[str] = Field([], description="成功指标")

    @field_validator('end_date')
    def end_date_must_be_after_start_date(cls, v, values):
        if 'start_date' in values.data and v < values.data['start_date']:
            raise ValueError('End date must be after start date')
        return v

# AI响应中的任务信息模型
class AITaskInfo(BaseModel):
    title: str = Field(..., description="任务标题")
    description: str = Field(..., description="任务描述")
    estimated_hours: float = Field(..., description="预估工时")
    order: int = Field(..., description="执行顺序")
    phase_order: Optional[int] = Field(default=1, description="所属阶段序号")
    learning_resources: List[str] = Field([], description="可参考资源")



# 任务依赖关系模型
class AITaskDependency(BaseModel):
    task_id: int = Field(..., description="任务ID")
    depends_on_task_id: int = Field(..., description="依赖的任务ID")
    dependency_type: str = Field("finish_to_start", description="依赖类型")

# AI响应中的每日时间分配模型
class AIDailyAllocation(BaseModel):
    date: str = Field(..., description="日期")
    task_title: str = Field(..., description="任务标题")
    allocated_hours: float = Field(..., description="分配时间")
    notes: Optional[str] = Field(None, description="备注")


class AIPlanWarning(BaseModel):
    code: str = Field(..., description="警告代码")
    title: str = Field(..., description="警告标题")
    message: str = Field(..., description="警告内容")



class AIPlanResponse(BaseModel):
    project: AIProjectInfo = Field(..., description="项目信息")
    phases: List[AIPhaseInfo] = Field(default_factory=list, description="项目阶段路标")
    tasks: List[AITaskInfo] = Field(..., description="任务列表")
    task_dependencies: List[AITaskDependency] = Field(default_factory=list, description="任务依赖关系")
    daily_allocations: List[AIDailyAllocation] = Field(default_factory=list, description="每日时间分配")
    learning_path_explanation: Optional[str] = Field(default=None, description="关于学习路径的解释说明")
    total_estimated_hours: Optional[float] = Field(default=None, description="总估算工时")
    success_metrics: Optional[List[str]] = Field(default_factory=list, description="成功指标")
    warnings: List[AIPlanWarning] = Field(default_factory=list, description="规划警告信息")


class AIPlanFeedbackRequest(BaseModel):
    original_request: AIPlanRequest = Field(..., description="生成当前规划时使用的原始请求")
    current_plan: AIPlanResponse = Field(..., description="当前规划内容")
    feedback: str = Field(..., min_length=1, description="用户对当前规划的反馈")

class AIPromptTemplate(BaseModel):
    system_prompt: str = Field(..., description="系统提示词")
    user_prompt_template: str = Field(..., description="用户提示词模板")
    response_format: str = Field(..., description="期望的响应格式")
