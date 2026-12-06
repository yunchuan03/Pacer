from types import SimpleNamespace
from unittest.mock import Mock

from fastapi.testclient import TestClient

from app.main import app


def test_get_prompt_scenes_smoke(monkeypatch):
    fake_service = Mock()
    fake_service.get_scene_defaults.return_value = [
        SimpleNamespace(
            scene="plan_generate",
            label="计划生成",
            name="默认项目助手",
            description="负责生成项目初版规划。",
            default_personality_prompt="保持专业、稳健、清晰。",
            default_preference_prompt="更重视执行顺序与落地性。",
        ),
        SimpleNamespace(
            scene="plan_revise",
            label="计划修订",
            name="默认修订助手",
            description="负责根据反馈修订项目规划。",
            default_personality_prompt="保持分析型、审慎、反应快。",
            default_preference_prompt="更重视反馈对应与优先级调整。",
        ),
    ]

    monkeypatch.setattr("app.api.ai_prompt_config.AIPromptConfigService", lambda db: fake_service)

    client = TestClient(app)
    response = client.get("/ai-prompt-config/scenes")

    assert response.status_code == 200
    assert response.json()[0]["scene"] == "plan_generate"
    assert response.json()[1]["scene"] == "plan_revise"
    assert response.json()[0]["default_personality_prompt"] == "保持专业、稳健、清晰。"
    fake_service.get_scene_defaults.assert_called_once()


def test_get_active_prompt_config_smoke(monkeypatch):
    fake_service = Mock()
    fake_service.get_active_config.return_value = SimpleNamespace(
        id=2,
        user_id=1,
        scene="plan_generate",
        name="默认生成Prompt",
        personality_prompt="保持专业、稳健、清晰。",
        preference_prompt="更重视执行顺序与落地性。",
        description="desc",
        is_active=True,
        created_at=None,
        updated_at=None,
    )

    monkeypatch.setattr("app.api.ai_prompt_config.AIPromptConfigService", lambda db: fake_service)

    client = TestClient(app)
    response = client.get("/ai-prompt-config/user/1/scene/plan_generate/active")

    assert response.status_code == 200
    assert response.json()["scene"] == "plan_generate"
    assert response.json()["personality_prompt"] == "保持专业、稳健、清晰。"
    fake_service.get_active_config.assert_called_once()


def test_create_prompt_config_smoke(monkeypatch):
    fake_service = Mock()
    fake_service.create_config.return_value = SimpleNamespace(
        id=3,
        user_id=1,
        scene="plan_revise",
        name="默认修订Prompt",
        personality_prompt="保持分析型、审慎。",
        preference_prompt="更重视反馈对应。",
        description=None,
        is_active=True,
        created_at=None,
        updated_at=None,
    )

    monkeypatch.setattr("app.api.ai_prompt_config.AIPromptConfigService", lambda db: fake_service)

    client = TestClient(app)
    response = client.post(
        "/ai-prompt-config/",
        json={
            "user_id": 1,
            "scene": "plan_revise",
            "name": "默认修订Prompt",
            "personality_prompt": "保持分析型、审慎。",
            "preference_prompt": "更重视反馈对应。",
            "is_active": True,
        },
    )

    assert response.status_code == 201
    assert response.json()["name"] == "默认修订Prompt"
    assert response.json()["personality_prompt"] == "保持分析型、审慎。"
    assert response.json()["is_active"] is True
    fake_service.create_config.assert_called_once()
