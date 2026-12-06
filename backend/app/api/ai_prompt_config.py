from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from ..db.session import get_db
from ..models.ai_prompt_config import (
    AIPromptConfig,
    AIPromptConfigCreate,
    AIPromptSceneDefault,
    AIPromptConfigUpdate,
    PromptScene,
)
from ..services.ai_prompt_config_service import AIPromptConfigService

router = APIRouter(prefix="/ai-prompt-config", tags=["AI Prompt Config"])


def get_ai_prompt_config_service(db: Session = Depends(get_db)) -> AIPromptConfigService:
    return AIPromptConfigService(db)


@router.get("/scenes", response_model=List[AIPromptSceneDefault])
async def get_prompt_scenes(
    service: AIPromptConfigService = Depends(get_ai_prompt_config_service),
):
    return service.get_scene_defaults()


@router.get("/user/{user_id}", response_model=List[AIPromptConfig])
async def get_user_prompt_configs(
    user_id: int,
    scene: Optional[PromptScene] = Query(None),
    service: AIPromptConfigService = Depends(get_ai_prompt_config_service),
):
    return service.get_user_configs(user_id, scene)


@router.get("/user/{user_id}/scene/{scene}/active", response_model=AIPromptConfig)
async def get_active_prompt_config(
    user_id: int,
    scene: PromptScene,
    service: AIPromptConfigService = Depends(get_ai_prompt_config_service),
):
    config = service.get_active_config(user_id, scene)
    if not config:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="未找到该场景的激活 Prompt 配置",
        )
    return config


@router.post("/", response_model=AIPromptConfig, status_code=status.HTTP_201_CREATED)
async def create_prompt_config(
    config_data: AIPromptConfigCreate,
    service: AIPromptConfigService = Depends(get_ai_prompt_config_service),
):
    try:
        return service.create_config(config_data)
    except Exception as error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"创建 Prompt 配置失败: {error}",
        )


@router.put("/user/{user_id}/{config_id}", response_model=AIPromptConfig)
async def update_prompt_config(
    user_id: int,
    config_id: int,
    config_data: AIPromptConfigUpdate,
    service: AIPromptConfigService = Depends(get_ai_prompt_config_service),
):
    config = service.update_config(config_id, user_id, config_data)
    if not config:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Prompt 配置不存在",
        )
    return config


@router.delete("/user/{user_id}/{config_id}")
async def delete_prompt_config(
    user_id: int,
    config_id: int,
    service: AIPromptConfigService = Depends(get_ai_prompt_config_service),
):
    success = service.delete_config(config_id, user_id)
    if not success:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Prompt 配置不存在或无权限删除",
        )
    return {"message": "Prompt 配置删除成功"}


@router.post("/user/{user_id}/scene/{scene}/set-active/{config_id}")
async def set_active_prompt_config(
    user_id: int,
    scene: PromptScene,
    config_id: int,
    service: AIPromptConfigService = Depends(get_ai_prompt_config_service),
):
    success = service.set_active_config(user_id, scene, config_id)
    if not success:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Prompt 配置不存在或场景不匹配",
        )
    return {"message": "激活 Prompt 配置设置成功"}
