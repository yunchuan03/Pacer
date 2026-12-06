import logging

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.api.deps import get_current_user_id
from app.db.session import get_db
from app.services.ai_assist_service import (
    AIAssistEditRequest,
    AIAssistEditResponse,
    AIAssistService,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/ai-assist", tags=["AI Assist"])


@router.post("/edit", response_model=AIAssistEditResponse)
def assist_complex_edit(
    payload: AIAssistEditRequest,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db),
):
    """通用复杂编辑 AI 协作入口（结合用户长期画像返回 2–3 个可采纳方案）。"""
    try:
        return AIAssistService(db).generate_edit_suggestions(user_id=user_id, request=payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        logger.exception("AI 复杂编辑辅助失败")
        raise HTTPException(status_code=500, detail=f"AI 辅助生成失败: {str(exc)}")
