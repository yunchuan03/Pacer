from datetime import datetime
from enum import Enum
from typing import Optional

from pydantic import BaseModel, Field


class PromptScene(str, Enum):
    PLAN_GENERATE = "plan_generate"
    PLAN_REVISE = "plan_revise"


class AIPromptConfigBase(BaseModel):
    scene: PromptScene = Field(..., description="Prompt 场景")
    name: str = Field(..., min_length=1, max_length=100, description="配置名称")
    personality_prompt: Optional[str] = Field(None, max_length=2000, description="助手性格设定")
    preference_prompt: Optional[str] = Field(None, max_length=2000, description="助手偏好设定")
    description: Optional[str] = Field(None, description="配置说明")


class AIPromptConfig(AIPromptConfigBase):
    id: Optional[int] = Field(None, description="配置ID")
    user_id: int = Field(..., description="用户ID")
    is_active: bool = Field(False, description="是否为当前场景的激活配置")
    created_at: Optional[datetime] = Field(None, description="创建时间")
    updated_at: Optional[datetime] = Field(None, description="更新时间")

    model_config = {"from_attributes": True}


class AIPromptConfigCreate(AIPromptConfigBase):
    user_id: int = Field(..., description="用户ID")
    is_active: bool = Field(False, description="是否创建后立即激活")


class AIPromptConfigUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=100, description="配置名称")
    personality_prompt: Optional[str] = Field(None, max_length=2000, description="助手性格设定")
    preference_prompt: Optional[str] = Field(None, max_length=2000, description="助手偏好设定")
    description: Optional[str] = Field(None, description="配置说明")
    is_active: Optional[bool] = Field(None, description="是否激活")


class AIPromptSceneDefault(BaseModel):
    scene: PromptScene = Field(..., description="Prompt 场景")
    label: str = Field(..., description="场景名称")
    name: str = Field(..., description="默认配置名称")
    description: str = Field(..., description="场景用途说明")
    default_personality_prompt: str = Field(..., description="默认助手性格设定")
    default_preference_prompt: str = Field(..., description="默认助手偏好设定")
