"""跨端同步（Workspace Sync）API 路由。

提供：
- GET  /sync/summary                  轻量同步指纹，供双端切前台快速检测云端变化
- GET  /sync/states                   列出当前用户同步状态（可按 prefix 过滤）
- GET  /sync/states/{state_key}       读取单个同步状态
- PUT  /sync/states/{state_key}       幂等写入同步状态（支持 client_updated_at 防乱序）
- DELETE /sync/states/{state_key}     删除单个同步状态
- POST /sync/states/batch-delete      批量清理已完成会话与草稿
"""

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.api.deps import get_current_user_id
from app.config import settings
from app.db.session import get_db
from app.models.workspace_sync import (
    SyncSummaryResponse,
    WorkspaceStateBatchDeleteRequest,
    WorkspaceStateBatchDeleteResponse,
    WorkspaceStateItem,
    WorkspaceStateListResponse,
    WorkspaceStateUpsertRequest,
)
from app.services.workspace_sync_service import WorkspaceSyncService
from app.services.device_workspace import DeviceChanges, synchronize_device_workspace

router = APIRouter(prefix="/sync", tags=["Workspace Sync"])


@router.post("/device-workspace")
def sync_saved_device_records(
    request: DeviceChanges, db: Session = Depends(get_db), user_id: int = Depends(get_current_user_id),
):
    if not (settings.access_passcode or "").strip():
        raise HTTPException(status_code=503, detail="同步服务需要先配置工作区访问口令")
    return synchronize_device_workspace(db, user_id, request.changes)


@router.get("/summary", response_model=SyncSummaryResponse)
def get_sync_summary(
    db: Session = Depends(get_db),
    user_id: int = Depends(get_current_user_id),
):
    """返回当前用户数据的轻量同步指纹（revision）。"""
    return WorkspaceSyncService(db).get_sync_summary(user_id)


@router.get("/states", response_model=WorkspaceStateListResponse)
def list_workspace_states(
    prefix: Optional[str] = Query(default=None, description="按 state_key 前缀过滤"),
    db: Session = Depends(get_db),
    user_id: int = Depends(get_current_user_id),
):
    """列出当前用户的云端同步状态（草稿 / 未完成对话快照）。"""
    return WorkspaceSyncService(db).list_states(user_id, prefix=prefix)


@router.post("/states/batch-delete", response_model=WorkspaceStateBatchDeleteResponse)
def batch_delete_workspace_states(
    request: WorkspaceStateBatchDeleteRequest,
    db: Session = Depends(get_db),
    user_id: int = Depends(get_current_user_id),
):
    """批量删除指定的同步状态键。"""
    deleted = WorkspaceSyncService(db).delete_states_batch(user_id, request.keys)
    return WorkspaceStateBatchDeleteResponse(deleted_count=deleted)


@router.get("/states/{state_key:path}", response_model=WorkspaceStateItem)
def get_workspace_state(
    state_key: str,
    db: Session = Depends(get_db),
    user_id: int = Depends(get_current_user_id),
):
    """读取单个云端同步状态。"""
    try:
        item = WorkspaceSyncService(db).get_state(user_id, state_key)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))
    if item is None:
        raise HTTPException(status_code=404, detail="同步状态不存在")
    return item


@router.put("/states/{state_key:path}", response_model=WorkspaceStateItem)
def upsert_workspace_state(
    state_key: str,
    request: WorkspaceStateUpsertRequest,
    db: Session = Depends(get_db),
    user_id: int = Depends(get_current_user_id),
):
    """写入或更新单个云端同步状态。"""
    try:
        return WorkspaceSyncService(db).upsert_state(
            user_id=user_id,
            state_key=state_key,
            payload=request.payload,
            client_updated_at=request.client_updated_at,
        )
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))


@router.delete("/states/{state_key:path}")
def delete_workspace_state(
    state_key: str,
    db: Session = Depends(get_db),
    user_id: int = Depends(get_current_user_id),
):
    """删除单个云端同步状态（幂等）。"""
    try:
        deleted = WorkspaceSyncService(db).delete_state(user_id, state_key)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))
    return {"deleted": deleted}
