"""用户长期画像（User Persona Memory）API 路由。

由主控在 app.main 中统一挂载：app.include_router(user_persona.router)。
与 user_preferences_v2 路由完全独立，无共享状态。
"""

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.deps import get_current_user_id
from app.db.session import get_db
from app.models.user_persona import (
    UserPersonaDistillRequest,
    UserPersonaDistillResponse,
    UserPersonaMergePatch,
    UserPersonaResponse,
    UserPersonaUpdate,
)
from app.services.user_persona_service import UserPersonaService

router = APIRouter(prefix="/user-persona", tags=["User Persona"])


@router.get("", response_model=UserPersonaResponse)
def get_user_persona(
    db: Session = Depends(get_db),
    user_id: int = Depends(get_current_user_id),
):
    """获取当前用户长期画像（不存在则幂等创建空画像）。"""
    service = UserPersonaService(db)
    persona = service.get_or_create_persona(user_id)
    return service.to_response(persona)


@router.put("", response_model=UserPersonaResponse)
def update_user_persona(
    payload: UserPersonaUpdate,
    db: Session = Depends(get_db),
    user_id: int = Depends(get_current_user_id),
):
    """手动局部/全量修改画像（含开关、维度与记忆条目的编辑/删除）。"""
    service = UserPersonaService(db)
    persona = service.update_persona(user_id, payload)
    return service.to_response(persona)


@router.post("/merge", response_model=UserPersonaResponse)
def merge_user_persona(
    patch: UserPersonaMergePatch,
    db: Session = Depends(get_db),
    user_id: int = Depends(get_current_user_id),
):
    """静默增量合并画像补丁（温和补全/融合，不覆盖已有内容）。"""
    service = UserPersonaService(db)
    persona, _added_facts = service.merge_persona_patch(user_id, patch)
    return service.to_response(persona)


@router.post("/distill", response_model=UserPersonaDistillResponse)
def distill_user_persona(
    request: UserPersonaDistillRequest,
    db: Session = Depends(get_db),
    user_id: int = Depends(get_current_user_id),
):
    """从一轮对话中无感提炼长期特征；LLM 不可用或异常时安全降级。"""
    service = UserPersonaService(db)
    return service.distill_from_conversation(user_id, request)


@router.delete("", response_model=UserPersonaResponse)
def clear_user_persona(
    db: Session = Depends(get_db),
    user_id: int = Depends(get_current_user_id),
):
    """清空画像内容与记忆条目，保留 memory_enabled 设置。"""
    service = UserPersonaService(db)
    persona = service.clear_persona(user_id)
    return service.to_response(persona)