from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from typing import List

from ..db.session import get_db
from ..models.ai_config import (
    AIConfig, AIConfigCreate, AIConfigUpdate, 
    AITestRequest, AITestResponse, AIProviderInfo
)
from ..services.ai_config_service import AIConfigService

router = APIRouter(prefix="/ai-config", tags=["AI配置"])

def get_ai_config_service(db: Session = Depends(get_db)) -> AIConfigService:
    """获取AI配置服务实例"""
    return AIConfigService(db)

@router.get("/providers", response_model=List[AIProviderInfo])
async def get_providers(
    service: AIConfigService = Depends(get_ai_config_service)
):
    """获取支持的AI提供商信息"""
    return service.get_provider_info()

@router.get("/user/{user_id}", response_model=List[AIConfig])
async def get_user_configs(
    user_id: int,
    service: AIConfigService = Depends(get_ai_config_service)
):
    """获取用户的所有AI配置"""
    return service.get_user_configs(user_id)

@router.get("/user/{user_id}/active", response_model=AIConfig)
async def get_active_config(
    user_id: int,
    service: AIConfigService = Depends(get_ai_config_service)
):
    """获取用户的激活AI配置"""
    config = service.get_active_config(user_id)
    if not config:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="未找到激活的AI配置"
        )
    return config

@router.post("/", response_model=AIConfig)
async def create_config(
    config_data: AIConfigCreate,
    service: AIConfigService = Depends(get_ai_config_service)
):
    """创建AI配置"""
    try:
        return service.create_config(config_data)
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"创建AI配置失败: {str(e)}"
        )

@router.put("/{config_id}", response_model=AIConfig)
async def update_config(
    config_id: int,
    config_data: AIConfigUpdate,
    service: AIConfigService = Depends(get_ai_config_service)
):
    """更新AI配置"""
    config = service.update_config(config_id, config_data)
    if not config:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="AI配置不存在"
        )
    return config

@router.delete("/{config_id}")
async def delete_config(
    config_id: int,
    user_id: int,
    service: AIConfigService = Depends(get_ai_config_service)
):
    """删除AI配置"""
    success = service.delete_config(config_id, user_id)
    if not success:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="AI配置不存在或无权限删除"
        )
    return {"message": "AI配置删除成功"}

@router.post("/user/{user_id}/set-active/{config_id}")
async def set_active_config(
    user_id: int,
    config_id: int,
    service: AIConfigService = Depends(get_ai_config_service)
):
    """设置激活的AI配置"""
    success = service.set_active_config(user_id, config_id)
    if not success:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="AI配置不存在或无权限设置"
        )
    return {"message": "激活配置设置成功"}

@router.post("/test", response_model=AITestResponse)
async def test_connection(
    test_request: AITestRequest,
    service: AIConfigService = Depends(get_ai_config_service)
):
    """测试AI连接"""
    return await service.test_ai_connection(test_request)

@router.post("/{config_id}/test", response_model=AITestResponse)
async def test_config_connection(
    config_id: int,
    user_id: int,
    service: AIConfigService = Depends(get_ai_config_service)
):
    """测试指定配置的AI连接"""
    # 获取配置信息
    configs = service.get_user_configs(user_id)
    config = next((c for c in configs if c.id == config_id), None)
    
    if not config:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="AI配置不存在"
        )
    
    # 构建测试请求
    test_request = AITestRequest(
        provider=config.provider,
        model_name=config.model_name,
        api_key=config.api_key,
        api_base_url=config.api_base_url,
        timeout=config.timeout,
        extra_params=config.extra_params
    )
    
    # 执行测试
    test_response = await service.test_ai_connection(test_request)
    
    # 更新测试结果
    service.update_test_result(config_id, test_response)
    
    return test_response