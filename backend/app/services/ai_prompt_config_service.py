from typing import List, Optional

from sqlalchemy.orm import Session

from ..db.repositories.ai_prompt_config_repository import AIPromptConfigRepository
from ..models.ai_prompt_config import AIPromptConfig, AIPromptConfigCreate, AIPromptConfigUpdate, AIPromptSceneDefault, PromptScene


PROMPT_SCENE_DEFAULTS = {
    PromptScene.PLAN_GENERATE: AIPromptSceneDefault(
        scene=PromptScene.PLAN_GENERATE,
        label="计划生成",
        name="默认项目助手",
        description="负责生成项目初版规划。",
        default_personality_prompt="保持专业、稳健、清晰，优先帮助用户把目标拆解成可执行计划。",
        default_preference_prompt="更重视执行顺序、风险提示和可落地性；输出保持简洁、结构化。",
    ),
    PromptScene.PLAN_REVISE: AIPromptSceneDefault(
        scene=PromptScene.PLAN_REVISE,
        label="计划修订",
        name="默认修订助手",
        description="负责根据反馈修订已有项目规划。",
        default_personality_prompt="保持分析型、审慎、反应快，能够根据反馈迅速调整方案。",
        default_preference_prompt="更重视反馈对应、任务拆分与优先级调整；必要时突出阻塞点与取舍。",
    ),
}

SCENE_ROLE_INSTRUCTIONS = {
    PromptScene.PLAN_GENERATE: "你是一个资深项目规划助手。你的任务是把用户目标拆解成结构化、可执行、可落地的项目计划。",
    PromptScene.PLAN_REVISE: "你是一个资深项目修订助手。你的任务是根据用户反馈迭代已有计划，同时保持整体目标不偏移。",
}

OUTPUT_RULES = """输出规则（系统锁定，黑盒，不可编辑）：
1) 严格输出单一 JSON 对象，不能包含解释文本、Markdown 或额外前后缀。
2) JSON 结构必须符合 `AIPlanData`（四层滚动波规划）：
   - project: {name, description, start_date, end_date, priority, total_estimated_hours, success_metrics}
   - phases: [{order, title, description, deliverable, estimated_hours, is_expanded}]
   - tasks: [{phase_order, title, description, estimated_hours, order, dependencies, learning_resources}]
   - learning_path_explanation: string | null
3) 粒度与滚动波规则：phases 划分 2~6 个宏观阶段；仅展开第 1 阶段（phase_order=1, is_expanded=true）为可执行的细粒度任务，其余阶段保持大纲（is_expanded=false）；每条 task 的 estimated_hours 严格控制在 1.5~4.0 小时之间（上限 6.0 小时）。
4) tasks[].dependencies 里填写依赖任务的 order 编号。
5) 所有输出内容使用简体中文。
6) 不允许擅自变更返回结构、字段名、字段类型或输出媒介。"""


def _clean_text(value: Optional[str]) -> Optional[str]:
    if not isinstance(value, str):
        return None
    stripped = value.strip()
    return stripped if stripped else None


class AIPromptConfigService:
    def __init__(self, db: Session):
        self.db = db
        self.repository = AIPromptConfigRepository(db)

    def get_scene_defaults(self) -> List[AIPromptSceneDefault]:
        return list(PROMPT_SCENE_DEFAULTS.values())

    def get_scene_default(self, scene: PromptScene) -> AIPromptSceneDefault:
        return PROMPT_SCENE_DEFAULTS[scene]

    def get_user_configs(self, user_id: int, scene: Optional[PromptScene] = None) -> List[AIPromptConfig]:
        return self.repository.get_by_user_id(user_id, scene)

    def get_active_config(self, user_id: int, scene: PromptScene) -> Optional[AIPromptConfig]:
        return self.repository.get_active_config(user_id, scene)

    def create_config(self, config_data: AIPromptConfigCreate) -> AIPromptConfig:
        return self.repository.create_config(config_data)

    def update_config(
        self,
        config_id: int,
        user_id: int,
        config_data: AIPromptConfigUpdate,
    ) -> Optional[AIPromptConfig]:
        return self.repository.update_config(config_id, user_id, config_data)

    def delete_config(self, config_id: int, user_id: int) -> bool:
        return self.repository.delete_config(config_id, user_id)

    def set_active_config(self, user_id: int, scene: PromptScene, config_id: int) -> bool:
        return self.repository.set_active_config(user_id, scene, config_id)

    def build_system_prompt(
        self,
        scene: PromptScene,
        config: Optional[AIPromptConfig] = None,
    ) -> str:
        defaults = self.get_scene_default(scene)
        personality_prompt = _clean_text(config.personality_prompt if config else None) or defaults.default_personality_prompt
        preference_prompt = _clean_text(config.preference_prompt if config else None) or defaults.default_preference_prompt

        sections = [
            SCENE_ROLE_INSTRUCTIONS[scene],
            f"性格设定：{personality_prompt}",
            f"偏好设定：{preference_prompt}",
        ]

        sections.append(OUTPUT_RULES)
        return "\n\n".join(sections)
