from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api import (
    ai_assist,
    ai_config,
    ai_project,
    ai_prompt_config,
    ai_schedule,
    app_meta,
    assistant_context,
    auth_passcode,
    dailystats,
    habits,
    inspirations,
    planning,
    projects,
    schedules,
    subtasks,
    task_dependencies,
    tasks,
    user_persona,
    user_preferences,
    user_preferences_v2,
    users,
    workspace_sync,
)
from app.config import settings
from app.db.bootstrap import initialize_database
from app.middleware.passcode_auth import PasscodeAuthMiddleware


@asynccontextmanager
async def lifespan(_app: FastAPI):
    initialize_database()
    yield


app = FastAPI(
    title=settings.app_name,
    description="一个智能的任务规划和管理系统（支持本地零配置与云端单人口令部署）",
    version=settings.app_version,
    debug=settings.debug,
    lifespan=lifespan,
)

# 单人口令门禁放在 CORS 内层，确保 401 响应也能正确携带 CORS 头供浏览器前端识别并弹出解锁页
app.add_middleware(
    PasscodeAuthMiddleware,
    passcode_getter=lambda: settings.access_passcode,
)

# 配置 CORS（兼容本地前端端口自动顺延）
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_origin_regex=settings.cors_origin_regex,
    allow_credentials=settings.cors_allow_credentials,
    allow_methods=settings.cors_allow_methods,
    allow_headers=settings.cors_allow_headers,
    max_age=3600,
)

# 包含 API 路由
app.include_router(app_meta.router)
app.include_router(auth_passcode.router)
app.include_router(assistant_context.router, prefix="/assistant", tags=["Assistant Context"])
app.include_router(projects.router, prefix="/projects", tags=["Projects"])
app.include_router(ai_project.router, prefix="/ai_project", tags=["AI Planning"])
app.include_router(users.router, prefix="/users", tags=["Users"])
app.include_router(tasks.router, prefix="/tasks", tags=["Tasks"])
app.include_router(subtasks.router, prefix="/subtasks", tags=["Subtasks"])
app.include_router(task_dependencies.router, prefix="/task-dependencies", tags=["Task Dependencies"])
app.include_router(habits.router, prefix="/habits", tags=["Habits"])
app.include_router(schedules.router, prefix="/schedules", tags=["Schedules"])
app.include_router(planning.router, prefix="/planning", tags=["Planning"])
app.include_router(ai_schedule.router, prefix="/ai-schedule", tags=["AI Schedule"])
app.include_router(dailystats.router, prefix="/dailystats", tags=["Daily Stats"])
app.include_router(user_preferences.router, prefix="/user-preferences", tags=["User Preferences"])
app.include_router(user_preferences_v2.router, prefix="/user-preferences-v2", tags=["User Preferences V2"])
app.include_router(user_persona.router)
app.include_router(workspace_sync.router)
app.include_router(inspirations.router)
app.include_router(ai_assist.router)
app.include_router(ai_config.router, tags=["AI Config"])
app.include_router(ai_prompt_config.router, tags=["AI Prompt Config"])


@app.get("/", tags=["Root"])
async def read_root():
    return {"message": "Welcome to the Smart Task Management System API"}


@app.get("/health", tags=["Root"])
async def health_check():
    return {
        "status": "ok",
        "passcode_enabled": bool((settings.access_passcode or "").strip()),
    }
