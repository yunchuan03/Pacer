from datetime import date
import logging

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.api.deps import get_current_user_id
from app.config import settings
from app.db.repositories.user import UserRepository
from app.db.repositories.project import ProjectRepository
from app.db.utils import db_project_to_model
from app.db.session import get_db
from app.models.ai import AIPlanFeedbackRequest, AIPlanRequest, AIPlanResponse
from app.models.ai_prompt_config import PromptScene
from app.models.project import CreateProjectRequest, Project
from app.services.ai_config_service import AIConfigService
from app.services.ai_project_service import AIProjectService
from app.services.ai_prompt_config_service import AIPromptConfigService
from app.services.dailystats_service import DailyStatsService
from app.services.llm_config_resolver import build_ai_project_service, resolve_prompt_override
from app.services.project_service import ProjectService

router = APIRouter()
logger = logging.getLogger(__name__)


def _format_ai_error_detail(prefix: str, error: Exception) -> str:
    message = str(error).strip()
    if message.startswith(("AI规划生成失败", "AI规划修订失败", "AI反馈修订失败")):
        return message
    return f"{prefix}: {message}"


def _resolve_prompt_override(
    db: Session,
    user_id: int,
    scene: PromptScene,
) -> str | None:
    return resolve_prompt_override(
        db=db,
        user_id=user_id,
        scene=scene,
        ai_prompt_config_service_cls=AIPromptConfigService,
    )


def _build_ai_project_service(
    db: Session,
    user_id: int,
    scene: PromptScene,
    explicit_api_key: str | None = None,
) -> AIProjectService:
    return build_ai_project_service(
        db=db,
        user_id=user_id,
        scene=scene,
        explicit_api_key=explicit_api_key,
        ai_config_service_cls=AIConfigService,
        ai_prompt_config_service_cls=AIPromptConfigService,
        ai_project_service_cls=AIProjectService,
    )


@router.get("/test_gemini", tags=["AI Planning"])
async def test_gemini_api(user_id: int = Depends(get_current_user_id)):
    """
    兼容历史路径的测试端点：
    测试与当前配置的 OpenAI 兼容 API（默认火山引擎 Ark Coding）连通性。
    """
    try:
        ai_project_service = AIProjectService(
            user_api_key=settings.openai_api_key,
            api_base_url=settings.openai_api_base_url,
            model_name=settings.openai_model,
        )
        # 尝试调用一个轻量级的方法来测试连接
        await ai_project_service.generate_plan_with_ai(AIPlanRequest(
            goal="test",
            user_id=user_id,
            priority="low",
            end_date=date.today(),
            current_level="beginner"
        ))
        return {"status": "success"}
    except Exception as e:
        # 捕获并返回任何异常，帮助诊断问题
        raise HTTPException(status_code=500, detail=f"AI API test failed: {str(e)}")


@router.get("/test_openai", tags=["AI Planning"])
async def test_openai_api(user_id: int = Depends(get_current_user_id)):
    return await test_gemini_api(user_id=user_id)


@router.post("/generate_plan", response_model=AIPlanResponse, tags=["AI Planning"])
async def generate_plan(request: AIPlanRequest, db: Session = Depends(get_db)):
    """
    使用AI生成智能任务规划
    """
    try:
        # 验证用户是否存在
        user_repo = UserRepository(db)
        user = user_repo.get(request.user_id)
        if not user:
            raise HTTPException(status_code=404, detail="用户不存在")
        
        # 创建 AIProjectService 实例，按「请求显式密钥 > 数据库激活配置 > 环境变量」解析配置
        explicit_api_key = getattr(request, 'api_key', None)
        ai_project_service = _build_ai_project_service(
            db,
            request.user_id,
            PromptScene.PLAN_GENERATE,
            explicit_api_key=explicit_api_key,
        )
        ai_data = await ai_project_service.generate_plan_with_ai(request)
        
        # 将 AI 生成的原始数据转换为最终的响应格式
        response_data = ai_project_service._convert_to_plan_response(ai_data, request)
        return response_data
    except HTTPException:
        raise
    except Exception as e:
        logger.exception("AI规划生成失败")
        raise HTTPException(status_code=500, detail=_format_ai_error_detail("AI规划生成失败", e))


@router.post("/revise_plan", response_model=AIPlanResponse, tags=["AI Planning"])
async def revise_plan(request: AIPlanFeedbackRequest, db: Session = Depends(get_db)):
    """
    根据用户反馈修订已生成的 AI 项目规划
    """
    try:
        user_repo = UserRepository(db)
        user = user_repo.get(request.original_request.user_id)
        if not user:
            raise HTTPException(status_code=404, detail="用户不存在")

        explicit_api_key = getattr(request.original_request, 'api_key', None)
        ai_project_service = _build_ai_project_service(
            db,
            request.original_request.user_id,
            PromptScene.PLAN_REVISE,
            explicit_api_key=explicit_api_key,
        )
        ai_data = await ai_project_service.revise_plan_with_feedback(request)
        response_data = ai_project_service._convert_to_plan_response(ai_data, request.original_request)
        return response_data
    except HTTPException:
        raise
    except Exception as e:
        logger.exception("AI规划修订失败")
        raise HTTPException(status_code=500, detail=_format_ai_error_detail("AI规划修订失败", e))

@router.post("/generate-and-create-project", response_model=Project, tags=["AI Planning"])
async def generate_and_create_project(request: AIPlanRequest, db: Session = Depends(get_db)):
    """
    使用AI生成规划并直接创建项目和任务
    """
    user_repo = UserRepository(db)

    # 1. 验证用户是否存在
    user = user_repo.get(request.user_id)
    if not user:
        raise HTTPException(status_code=404, detail="用户不存在")

    if request.creation_key:
        existing = ProjectRepository(db).get_created_project(request.user_id, request.creation_key)
        if existing is not None:
            return db_project_to_model(existing, db)

    # 2. 调用AI服务生成规划
    try:
        explicit_api_key = getattr(request, 'api_key', None)
        ai_project_service = _build_ai_project_service(
            db,
            request.user_id,
            PromptScene.PLAN_GENERATE,
            explicit_api_key=explicit_api_key,
        )
        ai_plan = await ai_project_service.generate_plan_with_ai(request)
    except Exception as e:
        logger.exception("AI规划生成失败")
        raise HTTPException(status_code=500, detail=_format_ai_error_detail("AI规划生成失败", e))

    # 3. 创建项目
    # 3. 构造 CreateProjectRequest
    create_request = CreateProjectRequest(
        creation_key=request.creation_key,
        user_id=request.user_id,
        name=ai_plan.project.name,
        description=ai_plan.project.description,
        type=request.project_type,
        priority=ai_plan.project.priority,
        start_date=date.today(),
        end_date=request.end_date,
        total_estimated_hours=ai_plan.project.total_estimated_hours,
        success_metrics=ai_plan.project.success_metrics,
        phases=ai_plan.phases,
        tasks=ai_plan.tasks
    )

    # 4. 通过 ProjectService 创建项目
    try:
        new_project = ProjectService(db).create_project(create_request)
    except LookupError as error:
        raise HTTPException(status_code=404, detail=str(error))

    # 5. 创建项目后，立即为今天计算每日统计数据
    try:
        stats_service = DailyStatsService(db)
        today = date.today()
        stats_service.calculate_and_update_stats(user_id=request.user_id, stats_date=today)
        logger.info("成功为用户 %s 在日期 %s 更新了每日统计数据。", request.user_id, today)
    except Exception as e:
        # 即使统计失败，也应返回创建的项目，但记录错误
        logger.warning("项目已创建，但为用户 %s 计算每日统计数据失败: %s", request.user_id, e)

    return new_project
@router.get("/status", tags=["AI Planning"])
async def get_ai_status():
    """
    获取AI服务状态
    """
    try:
        # 检查是否有配置的API Key
        if not settings.openai_api_key:
            status = {
                "ai_available": False,
                "api_key_configured": False,
                "provider": settings.ai_provider,
                "model_name": settings.openai_model,
                "api_base_url": settings.openai_api_base_url,
                "service_status": "no_api_key"
            }
            return status
            
        ai_project_service = AIProjectService(
            user_api_key=settings.openai_api_key,
            api_base_url=settings.openai_api_base_url,
            model_name=settings.openai_model,
        )
        model_available = hasattr(ai_project_service, 'client') and ai_project_service.client is not None
            
        status = {
            "ai_available": model_available,
            "api_key_configured": True,
            "provider": settings.ai_provider,
            "model_name": settings.openai_model,
            "api_base_url": settings.openai_api_base_url,
            "service_status": "ready" if model_available else "unavailable"
        }
        return status
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"获取AI状态失败: {str(e)}")
