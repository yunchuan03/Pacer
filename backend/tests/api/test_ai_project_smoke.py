from datetime import date
from unittest.mock import AsyncMock, Mock

from fastapi.testclient import TestClient

from app.main import app
from app.models.ai import AIPlanResponse, AIPlanWarning, AIProjectInfo, AITaskInfo
from app.models.ai_prompt_config import PromptScene


def _build_fake_ai_service() -> Mock:
    fake_service = Mock()
    fake_service.generate_plan_with_ai = AsyncMock(return_value=Mock())
    fake_service.revise_plan_with_feedback = AsyncMock(return_value=Mock())
    fake_service._convert_to_plan_response.return_value = AIPlanResponse(
        project=AIProjectInfo(
            name="修订版计划",
            description="desc",
            priority="high",
            start_date=date(2026, 5, 1),
            end_date=date(2026, 5, 20),
            total_estimated_hours=24,
            success_metrics=["完成首个可上线版本"],
        ),
        tasks=[
            AITaskInfo(
                title="任务一",
                description="desc",
                estimated_hours=6,
                order=1,
                learning_resources=[],
            )
        ],
        task_dependencies=[],
        total_estimated_hours=24,
        success_metrics=["完成首个可上线版本"],
        warnings=[
            AIPlanWarning(
                code="phase_limited",
                title="当前仅生成前两个月计划",
                message="请先完成本阶段任务，再继续规划下一阶段。",
            )
        ],
    )
    return fake_service


def test_ai_project_revise_plan_smoke(monkeypatch):
    fake_service = _build_fake_ai_service()
    fake_user_repo = Mock()
    fake_user_repo.get.return_value = Mock(id=1)

    monkeypatch.setattr("app.api.ai_project.AIProjectService", lambda *args, **kwargs: fake_service)
    monkeypatch.setattr("app.api.ai_project.UserRepository", lambda db: fake_user_repo)

    client = TestClient(app)
    response = client.post(
        "/ai_project/revise_plan",
        json={
            "original_request": {
                "user_id": 1,
                "goal": "完成一个 AI 项目管理器",
                "end_date": "2026-05-20",
                "priority": "high",
                "project_type": "work",
                "daily_hours": 2,
                "current_level": None,
                "preferred_learning_style": None,
                "additional_context": "偏重上线交付",
            },
            "current_plan": {
                "project": {
                    "name": "初版计划",
                    "description": "desc",
                    "priority": "high",
                    "start_date": "2026-05-01",
                    "end_date": "2026-05-20",
                    "total_estimated_hours": 20,
                    "success_metrics": [],
                },
                "tasks": [
                    {
                        "title": "任务一",
                        "description": "desc",
                        "estimated_hours": 6,
                        "order": 1,
                        "learning_resources": [],
                    }
                ],
                "task_dependencies": [],
                "daily_allocations": [],
                "learning_path_explanation": "",
                "total_estimated_hours": 20,
                "success_metrics": [],
            },
            "feedback": "请把任务拆细，并把上线相关任务提前。",
        },
    )

    assert response.status_code == 200
    assert response.json()["project"]["name"] == "修订版计划"
    assert response.json()["warnings"][0]["code"] == "phase_limited"
    fake_service.revise_plan_with_feedback.assert_awaited_once()


def test_ai_project_generate_plan_uses_generate_scene(monkeypatch):
    fake_service = _build_fake_ai_service()
    fake_user_repo = Mock()
    fake_user_repo.get.return_value = Mock(id=1)
    captured = {}

    def fake_builder(db, user_id, scene, explicit_api_key=None):
        captured["user_id"] = user_id
        captured["scene"] = scene
        captured["explicit_api_key"] = explicit_api_key
        return fake_service

    monkeypatch.setattr("app.api.ai_project._build_ai_project_service", fake_builder)
    monkeypatch.setattr("app.api.ai_project.UserRepository", lambda db: fake_user_repo)

    client = TestClient(app)
    response = client.post(
        "/ai_project/generate_plan",
        json={
            "user_id": 1,
            "goal": "完成一个 AI 项目管理器",
            "end_date": "2026-05-20",
            "priority": "high",
            "project_type": "work",
            "daily_hours": 2,
            "current_level": None,
            "preferred_learning_style": None,
            "additional_context": "偏重上线交付",
        },
    )

    assert response.status_code == 200
    assert captured["scene"] == PromptScene.PLAN_GENERATE
    assert captured["user_id"] == 1
    fake_service.generate_plan_with_ai.assert_awaited_once()


def test_ai_project_revise_plan_uses_revise_scene(monkeypatch):
    fake_service = _build_fake_ai_service()
    fake_user_repo = Mock()
    fake_user_repo.get.return_value = Mock(id=1)
    captured = {}

    def fake_builder(db, user_id, scene, explicit_api_key=None):
        captured["user_id"] = user_id
        captured["scene"] = scene
        captured["explicit_api_key"] = explicit_api_key
        return fake_service

    monkeypatch.setattr("app.api.ai_project._build_ai_project_service", fake_builder)
    monkeypatch.setattr("app.api.ai_project.UserRepository", lambda db: fake_user_repo)

    client = TestClient(app)
    response = client.post(
        "/ai_project/revise_plan",
        json={
            "original_request": {
                "user_id": 1,
                "goal": "完成一个 AI 项目管理器",
                "end_date": "2026-05-20",
                "priority": "high",
                "project_type": "work",
                "daily_hours": 2,
                "current_level": None,
                "preferred_learning_style": None,
                "additional_context": "偏重上线交付",
            },
            "current_plan": {
                "project": {
                    "name": "初版计划",
                    "description": "desc",
                    "priority": "high",
                    "start_date": "2026-05-01",
                    "end_date": "2026-05-20",
                    "total_estimated_hours": 20,
                    "success_metrics": [],
                },
                "tasks": [
                    {
                        "title": "任务一",
                        "description": "desc",
                        "estimated_hours": 6,
                        "order": 1,
                        "learning_resources": [],
                    }
                ],
                "task_dependencies": [],
                "daily_allocations": [],
                "learning_path_explanation": "",
                "total_estimated_hours": 20,
                "success_metrics": [],
            },
            "feedback": "请把任务拆细，并把上线相关任务提前。",
        },
    )

    assert response.status_code == 200
    assert captured["scene"] == PromptScene.PLAN_REVISE
    assert captured["user_id"] == 1
    fake_service.revise_plan_with_feedback.assert_awaited_once()


def test_build_ai_project_service_prefers_active_prompt_config(monkeypatch):
    captured_kwargs = {}
    fake_ai_config_service = Mock()
    fake_ai_config_service.get_active_config.return_value = Mock(
        api_key="user-key",
        api_base_url="https://example.test/v1",
        model_name="gpt-test",
        timeout=120,
        temperature=0.35,
        max_tokens=8192,
    )
    fake_prompt_service = Mock()
    fake_prompt_config = Mock()
    fake_prompt_service.get_active_config.return_value = fake_prompt_config
    fake_prompt_service.build_system_prompt.return_value = "scene prompt"

    def fake_ai_project_service(**kwargs):
        captured_kwargs.update(kwargs)
        return Mock()

    monkeypatch.setattr("app.api.ai_project.AIConfigService", lambda db: fake_ai_config_service)
    monkeypatch.setattr("app.api.ai_project.AIPromptConfigService", lambda db: fake_prompt_service)
    monkeypatch.setattr("app.api.ai_project.AIProjectService", fake_ai_project_service)

    from app.api.ai_project import _build_ai_project_service

    service = _build_ai_project_service(Mock(), 1, PromptScene.PLAN_GENERATE, explicit_api_key="request-key")

    assert service is not None
    assert captured_kwargs == {
        "user_api_key": "request-key",
        "api_base_url": "https://example.test/v1",
        "model_name": "gpt-test",
        "system_prompt": "scene prompt",
        "timeout": 120,
        "temperature": 0.35,
        "max_tokens": 8192,
    }
    fake_prompt_service.get_active_config.assert_called_once_with(1, PromptScene.PLAN_GENERATE)
    fake_prompt_service.build_system_prompt.assert_called_once_with(
        PromptScene.PLAN_GENERATE,
        fake_prompt_config,
    )


def test_generate_plan_prefers_active_config_api_key_over_env_settings(monkeypatch):
    fake_service = _build_fake_ai_service()
    fake_user_repo = Mock()
    fake_user_repo.get.return_value = Mock(id=1)

    fake_ai_config_service = Mock()
    fake_ai_config_service.get_active_config.return_value = Mock(
        api_key="active-db-key",
        api_base_url="https://custom.example.test/v1",
        model_name="custom-model",
        timeout=90,
        temperature=0.5,
        max_tokens=4096,
    )
    fake_prompt_service = Mock()
    fake_prompt_service.get_active_config.return_value = None
    fake_prompt_service.build_system_prompt.return_value = None

    captured_service_kwargs = {}

    def fake_ai_project_service(**kwargs):
        captured_service_kwargs.update(kwargs)
        return fake_service

    monkeypatch.setattr("app.api.ai_project.settings.openai_api_key", "env-stale-key")
    monkeypatch.setattr("app.api.ai_project.UserRepository", lambda db: fake_user_repo)
    monkeypatch.setattr("app.api.ai_project.AIConfigService", lambda db: fake_ai_config_service)
    monkeypatch.setattr("app.api.ai_project.AIPromptConfigService", lambda db: fake_prompt_service)
    monkeypatch.setattr("app.api.ai_project.AIProjectService", fake_ai_project_service)

    client = TestClient(app)
    response = client.post(
        "/ai_project/generate_plan",
        json={
            "user_id": 1,
            "goal": "学习测试规划",
            "end_date": "2026-12-25",
            "priority": "medium",
            "project_type": "learning",
            "daily_hours": 2,
        },
    )

    assert response.status_code == 200
    assert captured_service_kwargs["user_api_key"] == "active-db-key"
    assert captured_service_kwargs["api_base_url"] == "https://custom.example.test/v1"
    assert captured_service_kwargs["model_name"] == "custom-model"

    captured_service_kwargs.clear()
    revise_response = client.post(
        "/ai_project/revise_plan",
        json={
            "original_request": {
                "user_id": 1,
                "goal": "学习测试规划",
                "end_date": "2026-12-25",
                "priority": "medium",
                "project_type": "learning",
                "daily_hours": 2,
            },
            "current_plan": {
                "project": {
                    "name": "初版计划",
                    "description": "desc",
                    "priority": "medium",
                    "start_date": "2026-11-25",
                    "end_date": "2026-12-25",
                    "total_estimated_hours": 10,
                    "success_metrics": [],
                },
                "tasks": [
                    {
                        "title": "任务一",
                        "description": "desc",
                        "estimated_hours": 2,
                        "order": 1,
                        "learning_resources": [],
                    }
                ],
                "task_dependencies": [],
                "daily_allocations": [],
                "learning_path_explanation": "",
                "total_estimated_hours": 10,
                "success_metrics": [],
            },
            "feedback": "保持细粒度拆解",
        },
    )

    assert revise_response.status_code == 200
    assert captured_service_kwargs["user_api_key"] == "active-db-key"
