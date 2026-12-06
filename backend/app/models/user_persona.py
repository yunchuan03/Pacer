"""用户长期画像（User Persona Memory）Pydantic v2 契约模型。

与 user_preferences_v2 的每日排程偏好完全解耦：
本模块只描述跨项目稳定的长期用户特征、偏好与约束。
"""

from datetime import datetime
from typing import Any, Dict, List, Optional, Union

from pydantic import BaseModel, ConfigDict, Field


class PersonaMemoryEntry(BaseModel):
    """单条无感沉淀的长期记忆事实。"""

    model_config = ConfigDict(from_attributes=True)

    id: str = Field(..., description="条目唯一 ID")
    fact: str = Field(..., description="事实内容（简洁一句话）")
    category: str = Field("general", description="分类，如 identity/style/rhythm/constraint/preference/general")
    source: str = Field("conversation", description="来源，如 conversation/manual/merge")
    updated_at: str = Field(..., description="最后更新时间（ISO 字符串）")


class UserPersonaResponse(BaseModel):
    """完整画像响应，含实际注入 AI 的精简提示词预览。"""

    model_config = ConfigDict(from_attributes=True)

    id: int
    user_id: int
    memory_enabled: bool = True

    identity_and_skills: str = ""
    execution_style: str = ""
    rhythm_and_energy: str = ""
    long_term_constraints: List[str] = Field(default_factory=list)
    decision_preferences: List[str] = Field(default_factory=list)
    custom_notes: str = ""
    memory_entries: List[PersonaMemoryEntry] = Field(default_factory=list)

    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    prompt_preview: str = Field("", description="实际注入给 AI 的精简画像块预览")


class UserPersonaUpdate(BaseModel):
    """前端手动局部/全量修改（含删除、编辑 memory_entries）。"""

    model_config = ConfigDict(from_attributes=True)

    memory_enabled: Optional[bool] = None
    identity_and_skills: Optional[str] = None
    execution_style: Optional[str] = None
    rhythm_and_energy: Optional[str] = None
    long_term_constraints: Optional[List[str]] = None
    decision_preferences: Optional[List[str]] = None
    custom_notes: Optional[str] = None
    memory_entries: Optional[List[PersonaMemoryEntry]] = None


class UserPersonaMergePatch(BaseModel):
    """静默增量合并补丁：只补全融合，不覆盖已有内容。"""

    model_config = ConfigDict(from_attributes=True)

    identity_and_skills: Optional[str] = None
    execution_style: Optional[str] = None
    rhythm_and_energy: Optional[str] = None
    long_term_constraints: Optional[List[str]] = None
    decision_preferences: Optional[List[str]] = None
    custom_notes: Optional[str] = None
    new_facts: List[Union[Dict[str, Any], str]] = Field(default_factory=list)
    source: str = Field("conversation", description="本批事实来源")


class UserPersonaDistillRequest(BaseModel):
    """从一轮对话中无感提炼长期特征的请求。"""

    model_config = ConfigDict(from_attributes=True)

    user_message: str = Field(..., description="用户消息原文")
    assistant_message: str = Field("", description="助手回复原文（可选上下文）")
    scene: str = Field("conversation", description="对话场景标记")


class UserPersonaDistillResponse(BaseModel):
    """提炼结果：是否写入、新增事实与最新画像。"""

    model_config = ConfigDict(from_attributes=True)

    updated: bool = False
    added_facts: List[str] = Field(default_factory=list)
    persona: UserPersonaResponse