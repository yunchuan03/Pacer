import json
from typing import List, Optional

from sqlalchemy.orm import Session

from ...models.ai_prompt_config import AIPromptConfig, AIPromptConfigCreate, AIPromptConfigUpdate, PromptScene
from ..models.ai_prompt_configdb import AIPromptConfigDB
from .base import BaseRepository


class AIPromptConfigRepository(BaseRepository[AIPromptConfigDB, AIPromptConfigCreate, AIPromptConfigUpdate]):
    def __init__(self, db: Session):
        super().__init__(AIPromptConfigDB, db)

    def get_by_user_id(self, user_id: int, scene: Optional[PromptScene] = None) -> List[AIPromptConfig]:
        query = self.db.query(AIPromptConfigDB).filter(AIPromptConfigDB.user_id == user_id)
        if scene is not None:
            query = query.filter(AIPromptConfigDB.scene == scene.value)

        db_configs = query.order_by(
            AIPromptConfigDB.scene.asc(),
            AIPromptConfigDB.is_active.desc(),
            AIPromptConfigDB.id.desc(),
        ).all()
        return [self._to_model(config) for config in db_configs]

    def get_by_id_and_user(self, config_id: int, user_id: int) -> Optional[AIPromptConfig]:
        db_config = self.db.query(AIPromptConfigDB).filter(
            AIPromptConfigDB.id == config_id,
            AIPromptConfigDB.user_id == user_id,
        ).first()
        return self._to_model(db_config) if db_config else None

    def get_active_config(self, user_id: int, scene: PromptScene) -> Optional[AIPromptConfig]:
        db_config = self.db.query(AIPromptConfigDB).filter(
            AIPromptConfigDB.user_id == user_id,
            AIPromptConfigDB.scene == scene.value,
            AIPromptConfigDB.is_active.is_(True),
        ).order_by(AIPromptConfigDB.id.desc()).first()
        return self._to_model(db_config) if db_config else None

    def create_config(self, config_data: AIPromptConfigCreate) -> AIPromptConfig:
        scene_value = config_data.scene.value
        scene_count = self.db.query(AIPromptConfigDB).filter(
            AIPromptConfigDB.user_id == config_data.user_id,
            AIPromptConfigDB.scene == scene_value,
        ).count()
        should_activate = config_data.is_active or scene_count == 0
        if should_activate:
            self._deactivate_scene_configs(config_data.user_id, scene_value)

        db_config = AIPromptConfigDB(
            user_id=config_data.user_id,
            scene=scene_value,
            name=config_data.name,
            prompt_text=self._serialize_prompts(
                personality_prompt=config_data.personality_prompt,
                preference_prompt=config_data.preference_prompt,
            ),
            description=config_data.description,
            is_active=should_activate,
        )
        self.db.add(db_config)
        self.db.commit()
        self.db.refresh(db_config)
        return self._to_model(db_config)

    def update_config(
        self,
        config_id: int,
        user_id: int,
        config_data: AIPromptConfigUpdate,
    ) -> Optional[AIPromptConfig]:
        db_config = self.db.query(AIPromptConfigDB).filter(
            AIPromptConfigDB.id == config_id,
            AIPromptConfigDB.user_id == user_id,
        ).first()
        if not db_config:
            return None

        update_data = config_data.model_dump(exclude_unset=True)
        requested_active = update_data.pop("is_active", None)
        current_prompts = self._deserialize_prompts(db_config.prompt_text)

        if "name" in update_data:
            db_config.name = update_data.pop("name")
        if "description" in update_data:
            db_config.description = update_data.pop("description")

        merged_prompts = {
            "personality_prompt": update_data.pop("personality_prompt", current_prompts["personality_prompt"]),
            "preference_prompt": update_data.pop("preference_prompt", current_prompts["preference_prompt"]),
        }
        db_config.prompt_text = self._serialize_prompts(**merged_prompts)

        if requested_active is True:
            self._deactivate_scene_configs(user_id, db_config.scene, exclude_id=config_id)
            db_config.is_active = True
        elif requested_active is False:
            db_config.is_active = False

        self.db.commit()
        self.db.refresh(db_config)
        return self._to_model(db_config)

    def set_active_config(self, user_id: int, scene: PromptScene, config_id: int) -> bool:
        db_config = self.db.query(AIPromptConfigDB).filter(
            AIPromptConfigDB.id == config_id,
            AIPromptConfigDB.user_id == user_id,
            AIPromptConfigDB.scene == scene.value,
        ).first()
        if not db_config:
            return False

        self._deactivate_scene_configs(user_id, scene.value, exclude_id=config_id)
        db_config.is_active = True
        self.db.commit()
        return True

    def delete_config(self, config_id: int, user_id: int) -> bool:
        result = self.db.query(AIPromptConfigDB).filter(
            AIPromptConfigDB.id == config_id,
            AIPromptConfigDB.user_id == user_id,
        ).delete()
        self.db.commit()
        return result > 0

    def _deactivate_scene_configs(self, user_id: int, scene: str, exclude_id: Optional[int] = None) -> None:
        query = self.db.query(AIPromptConfigDB).filter(
            AIPromptConfigDB.user_id == user_id,
            AIPromptConfigDB.scene == scene,
        )
        if exclude_id is not None:
            query = query.filter(AIPromptConfigDB.id != exclude_id)
        query.update({"is_active": False}, synchronize_session=False)

    def _to_model(self, db_config: AIPromptConfigDB) -> AIPromptConfig:
        prompts = self._deserialize_prompts(db_config.prompt_text)
        return AIPromptConfig(
            id=db_config.id,
            user_id=db_config.user_id,
            scene=PromptScene(db_config.scene),
            name=db_config.name,
            personality_prompt=prompts["personality_prompt"],
            preference_prompt=prompts["preference_prompt"],
            description=db_config.description,
            is_active=db_config.is_active,
            created_at=db_config.created_at,
            updated_at=db_config.updated_at,
        )

    def _serialize_prompts(self, personality_prompt: Optional[str], preference_prompt: Optional[str]) -> str:
        payload = {
            "personality_prompt": personality_prompt.strip() if isinstance(personality_prompt, str) and personality_prompt.strip() else None,
            "preference_prompt": preference_prompt.strip() if isinstance(preference_prompt, str) and preference_prompt.strip() else None,
        }
        return json.dumps(payload, ensure_ascii=False)

    def _deserialize_prompts(self, raw_value: Optional[str]) -> dict:
        prompts = {
            "personality_prompt": None,
            "preference_prompt": None,
        }

        if not raw_value:
            return prompts

        try:
            parsed = json.loads(raw_value)
        except (TypeError, json.JSONDecodeError):
            prompts["personality_prompt"] = raw_value
            return prompts

        if not isinstance(parsed, dict):
            prompts["personality_prompt"] = raw_value
            return prompts

        if "personality_prompt" in parsed or "preference_prompt" in parsed:
            prompts["personality_prompt"] = parsed.get("personality_prompt") or None
            prompts["preference_prompt"] = parsed.get("preference_prompt") or None
            return prompts

        legacy_personality = parsed.get("personality")
        legacy_verbosity = parsed.get("verbosity")
        legacy_planning_focus = parsed.get("planning_focus")
        legacy_guidance = parsed.get("custom_guidance")

        legacy_parts = []
        if legacy_personality:
            legacy_parts.append(f"性格偏好：{legacy_personality}")
        if legacy_verbosity:
            legacy_parts.append(f"表达详略：{legacy_verbosity}")
        if legacy_planning_focus:
            legacy_parts.append(f"规划重点：{legacy_planning_focus}")
        if legacy_guidance:
            legacy_parts.append(str(legacy_guidance))

        prompts["personality_prompt"] = "\n".join(legacy_parts) or None
        prompts["preference_prompt"] = None
        return prompts
