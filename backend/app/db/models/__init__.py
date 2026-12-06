# 导入 Base，供 Alembic 等工具发现
from .base import Base

# 从各个模块中导入所有的模型类
from .userdb import UserDB
from .projectdb import ProjectCreationDB, ProjectDB, ProjectPhaseDB, TaskDB, SubtaskDB, TaskDependencyDB
from .habitdb import HabitDB
from .scheduledb import EventCreationDB, EventDB
from .user_preferencesdb import UserPreferencesDB
from .user_preferences_v2_db import UserPreferencesV2DB
from .user_persona_db import UserPersonaDB
from .workspace_sync_db import WorkspaceSyncStateDB
from .inspiration_db import InspirationFragmentDB
from .ai_configdb import AIConfigDB
from .ai_prompt_configdb import AIPromptConfigDB

# (可选) 定义 __all__，用于 'from app.db.models import *'
__all__ = [
    "Base",
    "UserDB",
    "ProjectDB",
    "ProjectCreationDB",
    "ProjectPhaseDB",
    "TaskDB",
    "SubtaskDB",
    "TaskDependencyDB",
    "HabitDB",
    "EventDB",
    "EventCreationDB",
    "UserPreferencesDB",
    "UserPreferencesV2DB",
    "UserPersonaDB",
    "WorkspaceSyncStateDB",
    "InspirationFragmentDB",
    "AIConfigDB",
    "AIPromptConfigDB",
]
