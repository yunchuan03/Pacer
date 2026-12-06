from dataclasses import dataclass
from typing import Any, Optional

from sqlalchemy.orm import Session

from app.config import settings
from app.models.ai_prompt_config import PromptScene
from app.services.ai_config_service import AIConfigService
from app.services.ai_project_service import AIProjectService
from app.services.ai_prompt_config_service import AIPromptConfigService
from app.services.llm_client_factory import normalize_openai_base_url


@dataclass
class ResolvedLLMConfig:
    """统一解析后的 LLM 运行配置。"""

    provider: str
    model_name: str
    api_key: str
    api_base_url: str
    timeout: int
    temperature: float
    max_tokens: int
    source: str


def _clean_str(value: Any) -> Optional[str]:
    if not isinstance(value, str):
        return None
    stripped = value.strip()
    return stripped if stripped else None


def _clean_int(value: Any) -> Optional[int]:
    if isinstance(value, bool) or not isinstance(value, int):
        return None
    return value if value > 0 else None


def _clean_float(value: Any) -> Optional[float]:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return float(value)


def resolve_llm_config(
    db: Optional[Session],
    user_id: int = 1,
    explicit_api_key: Optional[str] = None,
    ai_config_service_cls: Any = AIConfigService,
) -> ResolvedLLMConfig:
    """按「显式 Key > 数据库激活配置 > 环境变量」统一解析 LLM 运行配置。"""
    active_config = None
    if db is not None:
        try:
            active_config = ai_config_service_cls(db).get_active_config(user_id)
        except Exception:
            active_config = None

    explicit_key = _clean_str(explicit_api_key)
    db_key = _clean_str(getattr(active_config, "api_key", None))
    env_key = _clean_str(settings.openai_api_key) or ""

    if explicit_key:
        source = "explicit"
        api_key = explicit_key
    elif db_key:
        source = "db_active"
        api_key = db_key
    else:
        source = "env"
        api_key = env_key

    raw_base_url = (
        _clean_str(getattr(active_config, "api_base_url", None))
        or _clean_str(settings.openai_api_base_url)
        or ""
    )
    api_base_url = normalize_openai_base_url(raw_base_url) or raw_base_url
    model_name = (
        _clean_str(getattr(active_config, "model_name", None))
        or _clean_str(settings.openai_model)
        or ""
    )
    timeout = _clean_int(getattr(active_config, "timeout", None)) or settings.ai_request_timeout
    db_temperature = _clean_float(getattr(active_config, "temperature", None))
    temperature = settings.openai_temperature if db_temperature is None else db_temperature
    max_tokens = _clean_int(getattr(active_config, "max_tokens", None)) or settings.openai_max_tokens
    provider = _clean_str(getattr(active_config, "provider", None)) or settings.ai_provider

    return ResolvedLLMConfig(
        provider=provider,
        model_name=model_name,
        api_key=api_key,
        api_base_url=api_base_url,
        timeout=timeout,
        temperature=temperature,
        max_tokens=max_tokens,
        source=source,
    )


def resolve_prompt_override(
    db: Session,
    user_id: int,
    scene: PromptScene,
    ai_prompt_config_service_cls: Any = AIPromptConfigService,
) -> Optional[str]:
    """解析指定场景的激活 Prompt 覆盖配置。"""
    prompt_service = ai_prompt_config_service_cls(db)
    try:
        active_prompt_config = prompt_service.get_active_config(user_id, scene)
    except Exception:
        active_prompt_config = None
    return prompt_service.build_system_prompt(scene, active_prompt_config)


def resolve_user_persona_block(db: Optional[Session], user_id: int) -> str:
    """安全加载压缩后的用户长期画像提示词块，未配置或关闭记忆时返回空串。"""
    if db is None:
        return ""
    try:
        from app.services.user_persona_service import UserPersonaService

        return UserPersonaService(db).get_prompt_block(user_id=user_id, max_chars=900)
    except Exception:
        return ""


def build_ai_project_service(
    db: Session,
    user_id: int,
    scene: PromptScene,
    explicit_api_key: Optional[str] = None,
    ai_config_service_cls: Any = AIConfigService,
    ai_prompt_config_service_cls: Any = AIPromptConfigService,
    ai_project_service_cls: Any = AIProjectService,
) -> AIProjectService:
    """统一构建 AIProjectService，消除路由间直接耦合，并自动融合用户长期画像。"""
    resolved = resolve_llm_config(
        db=db,
        user_id=user_id,
        explicit_api_key=explicit_api_key,
        ai_config_service_cls=ai_config_service_cls,
    )
    system_prompt = resolve_prompt_override(
        db=db,
        user_id=user_id,
        scene=scene,
        ai_prompt_config_service_cls=ai_prompt_config_service_cls,
    )
    persona_block = resolve_user_persona_block(db=db, user_id=user_id)
    if persona_block:
        system_prompt = f"{system_prompt}\n\n{persona_block}" if system_prompt else persona_block
    service = ai_project_service_cls(
        user_api_key=resolved.api_key,
        api_base_url=resolved.api_base_url,
        model_name=resolved.model_name,
        system_prompt=system_prompt,
        timeout=resolved.timeout,
        temperature=resolved.temperature,
        max_tokens=resolved.max_tokens,
    )
    if isinstance(service, AIProjectService):
        service.bind_inspiration_tools(db, user_id)
    return service
