import os
from pathlib import Path
from typing import Optional
from pydantic_settings import BaseSettings
from pydantic import ConfigDict


BACKEND_DIR = Path(__file__).resolve().parent.parent
DEFAULT_SQLITE_PATH = BACKEND_DIR / "ai_task_management.db"


def normalize_database_url(database_url: str) -> str:
    raw = (database_url or "").strip()
    if not raw:
        return f"sqlite:///{DEFAULT_SQLITE_PATH.as_posix()}"
    if raw.startswith("postgres://"):
        return "postgresql://" + raw.removeprefix("postgres://")

    if not raw.startswith("sqlite:///"):
        return raw

    raw_path = raw.removeprefix("sqlite:///")
    candidate_path = Path(raw_path)
    if candidate_path.is_absolute():
        return raw

    normalized_path = (BACKEND_DIR / candidate_path).resolve()
    return f"sqlite:///{normalized_path.as_posix()}"

class Settings(BaseSettings):
    model_config = ConfigDict(
        env_file=(BACKEND_DIR / ".env", BACKEND_DIR / ".env.local"),
        env_file_encoding="utf-8",
        case_sensitive=False,
        env_prefix="AITASK_",
        extra="ignore"  # 忽略额外的环境变量
    )
    """
    应用配置类
    使用 pydantic BaseSettings 自动从环境变量读取配置
    """
    
    # ==================== 基础配置 ====================
    app_name: str = "AI Task Management Assistant"
    app_version: str = "1.0.0"
    debug: bool = False

    # 客户端发布信息，默认与内置版本一致。
    app_latest_version: str = "1.0.0"
    app_latest_version_code: int = 1
    app_min_supported_version_code: int = 1
    app_download_url: Optional[str] = None
    app_release_notes: str = ""
    
    # ==================== API配置 ====================
    api_host: str = "0.0.0.0"
    api_port: int = 8000
    
    # ==================== CORS配置 ====================
    cors_origins: list = ["http://localhost:3000", "http://127.0.0.1:3000"]
    cors_origin_regex: Optional[str] = r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$"
    cors_allow_credentials: bool = True
    cors_allow_methods: list = ["*"]
    cors_allow_headers: list = ["*"]
    
    # ==================== AI服务配置 ====================
    ai_provider: str = "openai"
    
    # OpenAI兼容接口配置（默认使用火山引擎 Ark coding 接口）
    openai_api_key: Optional[str] = None
    openai_api_base_url: str = "https://ark.cn-beijing.volces.com/api/coding/v3"
    openai_model: str = "doubao-seed-2.0-lite"
    openai_temperature: float = 0.7
    openai_max_tokens: int = 2048
    
    # Gemini API配置（保留兼容）
    gemini_api_key: Optional[str] = None
    gemini_model: str = "gemini-1.5-flash"
    gemini_temperature: float = 0.7
    gemini_max_tokens: int = 2048
    
    # AI服务配置
    ai_request_timeout: int = 120  # 秒
    ai_max_retries: int = 3
    ai_fallback_enabled: bool = True
    
    # ==================== 数据库配置 ====================
    # SQLite配置（开发环境）
    database_url: str = f"sqlite:///{DEFAULT_SQLITE_PATH.as_posix()}"
    
    # PostgreSQL配置（生产环境）
    # database_url: str = "postgresql://user:password@localhost/ai_task_management"
    
    # 数据库连接池配置
    db_pool_size: int = 5
    db_max_overflow: int = 10
    db_pool_timeout: int = 30
    # Keep environment credentials on the server when switching to a cloud DB.
    seed_postgres_ai_config: bool = False
    local_ai_config_path: Optional[str] = None
    
    # ==================== 日志配置 ====================
    log_level: str = "INFO"
    log_format: str = "%(asctime)s - %(name)s - %(levelname)s - %(message)s"
    log_file: Optional[str] = None  # 如果设置，日志将写入文件
    
    # ==================== 安全配置 ====================
    secret_key: str = "your-secret-key-change-in-production"
    access_token_expire_minutes: int = 30
    # 可选单人口令门禁：留空表示本地默认关闭；公网部署配置 AITASK_ACCESS_PASSCODE 后自动开启
    access_passcode: Optional[str] = None
    
    # ==================== 任务配置 ====================
    # 默认任务配置
    default_task_priority: str = "medium"
    default_project_type: str = "general"
    max_tasks_per_project: int = 100
    max_projects_per_user: int = 50
    
    # ==================== 缓存配置 ====================
    cache_enabled: bool = True
    cache_ttl: int = 3600  # 秒
    


# 创建全局配置实例
settings = Settings()
settings.database_url = normalize_database_url(settings.database_url)

# 将从 .env 文件中加载的 AITASK_GEMINI_API_KEY 设置为 GOOGLE_API_KEY 环境变量
# 以便 google.generativeai 库可以自动找到它
if settings.gemini_api_key:
    os.environ['GOOGLE_API_KEY'] = settings.gemini_api_key

# 配置验证函数
def validate_config() -> bool:
    """
    验证配置是否正确
    """
    errors = []
    
    # 检查必需的配置
    provider = (settings.ai_provider or "").lower()
    if provider == "openai":
        if not settings.openai_api_key:
            errors.append("OpenAI API密钥未设置。请设置环境变量 AITASK_OPENAI_API_KEY")
    elif provider == "gemini":
        if not settings.gemini_api_key:
            errors.append("Gemini API密钥未设置。请设置环境变量 AITASK_GEMINI_API_KEY")
    else:
        if not settings.openai_api_key and not settings.gemini_api_key:
            errors.append("未检测到可用AI密钥。请至少配置 AITASK_OPENAI_API_KEY 或 AITASK_GEMINI_API_KEY")
    
    if settings.ai_request_timeout <= 0:
        errors.append("AI请求超时时间必须大于0")
    
    if settings.ai_max_retries < 0:
        errors.append("AI最大重试次数不能为负数")
    
    if errors:
        print("配置验证失败:")
        for error in errors:
            print(f"  - {error}")
        return False
    
    return True

# 获取配置信息（用于调试）
def get_config_info() -> dict:
    """
    获取配置信息（隐藏敏感信息）
    """
    config_info = {
        "app_name": settings.app_name,
        "app_version": settings.app_version,
        "debug": settings.debug,
        "api_host": settings.api_host,
        "api_port": settings.api_port,
        "ai_provider": settings.ai_provider,
        "openai_model": settings.openai_model,
        "openai_api_base_url": settings.openai_api_base_url,
        "openai_api_key_set": bool(settings.openai_api_key),
        "gemini_model": settings.gemini_model,
        "gemini_api_key_set": bool(settings.gemini_api_key),
        "database_url_type": "sqlite" if "sqlite" in settings.database_url else "postgresql",
        "access_passcode_enabled": bool((settings.access_passcode or "").strip()),
        "ai_fallback_enabled": settings.ai_fallback_enabled,
        "cache_enabled": settings.cache_enabled,
    }
    return config_info

# 环境变量示例（创建 .env 文件时参考）
ENV_EXAMPLE = """
# AI Task Management 配置文件示例
# 复制此内容到 .env 文件并修改相应值

# ==================== 基础配置 ====================
AITASK_DEBUG=false
AITASK_API_HOST=0.0.0.0
AITASK_API_PORT=8000

# ==================== AI服务配置 ====================
# 当前推荐：OpenAI兼容接口（火山引擎 Ark Coding）
AITASK_AI_PROVIDER=openai
AITASK_OPENAI_API_KEY=your_openai_or_ark_api_key_here
AITASK_OPENAI_API_BASE_URL=https://ark.cn-beijing.volces.com/api/coding/v3
AITASK_OPENAI_MODEL=doubao-seed-2.0-lite
AITASK_OPENAI_TEMPERATURE=0.7
AITASK_OPENAI_MAX_TOKENS=2048

# 可选：Gemini
# AITASK_GEMINI_API_KEY=your_gemini_api_key_here
# AITASK_GEMINI_MODEL=gemini-1.5-flash
# AITASK_GEMINI_TEMPERATURE=0.7
# AITASK_GEMINI_MAX_TOKENS=2048

# ==================== 数据库配置 ====================
# 开发环境（SQLite）
AITASK_DATABASE_URL=sqlite:///./ai_task_management.db

# 生产环境（PostgreSQL）
# AITASK_DATABASE_URL=postgresql://user:password@localhost/ai_task_management

# ==================== 安全配置 ====================
AITASK_SECRET_KEY=your-secret-key-change-in-production

# ==================== 日志配置 ====================
AITASK_LOG_LEVEL=INFO
# AITASK_LOG_FILE=./logs/app.log
"""

if __name__ == "__main__":
    # 运行配置验证
    print("AI Task Management - 配置验证")
    print("=" * 40)
    
    if validate_config():
        print("✅ 配置验证通过")
        print("\n当前配置:")
        for key, value in get_config_info().items():
            print(f"  {key}: {value}")
    else:
        print("❌ 配置验证失败")
        print("\n请参考以下环境变量示例创建 .env 文件:")
        print(ENV_EXAMPLE)
