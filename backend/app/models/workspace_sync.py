from datetime import datetime
from typing import Any, List, Optional

from pydantic import BaseModel, ConfigDict, Field


class WorkspaceStateUpsertRequest(BaseModel):
    payload: Any = Field(..., description="要同步的 JSON 状态（对象、数组或字符串）")
    client_updated_at: Optional[int] = Field(
        default=None,
        ge=0,
        description="客户端毫秒级时间戳，用于防止弱网乱序请求覆盖较新状态",
    )


class WorkspaceStateItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    state_key: str
    payload: Any = None
    client_updated_at: Optional[int] = None
    updated_at: datetime


class WorkspaceStateListResponse(BaseModel):
    items: List[WorkspaceStateItem] = Field(default_factory=list)
    server_time: datetime = Field(default_factory=datetime.now)


class WorkspaceStateBatchDeleteRequest(BaseModel):
    keys: List[str] = Field(default_factory=list, max_length=64)


class WorkspaceStateBatchDeleteResponse(BaseModel):
    deleted_count: int = 0


class SyncSummaryResponse(BaseModel):
    revision: str = Field(..., description="当前用户数据的轻量同步指纹，任一变更都会变化")
    projects_updated_at: Optional[datetime] = None
    tasks_updated_at: Optional[datetime] = None
    events_updated_at: Optional[datetime] = None
    states_updated_at: Optional[datetime] = None
    server_time: datetime = Field(default_factory=datetime.now)
