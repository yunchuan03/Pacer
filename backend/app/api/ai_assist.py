import logging

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.api.deps import get_current_user_id
from app.db.session import get_db
from app.services.ai_assist_service import (
    AIAssistEditRequest,
    AIAssistEditResponse,
    AIAssistService,
    RefineStepRequest,
    ScheduleAgentTurn,
    TaskStepsRequest,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/ai-assist", tags=["AI Assist"])


@router.post("/task-steps")
def task_steps(
    payload: TaskStepsRequest | RefineStepRequest,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict[str, list[str]]:
    try:
        return {"steps": AIAssistService(db).task_steps(user_id, payload)}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="请在「设置 → AI 模型配置」中检查并启用模型。") from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail="暂时没拿到可用的步骤，请重试。") from exc


@router.post("/schedule-agent")
def schedule_agent_turn(
    payload: ScheduleAgentTurn,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict:
    try:
        return AIAssistService(db).schedule_turn(user_id, payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail="AI 暂不可用，已保留本地排程。") from exc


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
