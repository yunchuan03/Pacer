import json
from types import SimpleNamespace
from unittest.mock import MagicMock

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.db.bootstrap import ensure_default_user
from app.db.models import Base
from app.db.session import get_db
from app.main import app
from app.models.ai_prompt_config import PromptScene
from app.models.user_persona import UserPersonaUpdate
from app.services.llm_config_resolver import build_ai_project_service
from app.services.user_persona_service import UserPersonaService


def _make_memory_db():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    db = SessionLocal()
    ensure_default_user(db)
    return db


def test_step_guide_uses_configured_model_and_only_refines_the_selected_step(monkeypatch):
    db = _make_memory_db()
    app.dependency_overrides[get_db] = lambda: db
    monkeypatch.setattr("app.config.settings.access_passcode", None)
    monkeypatch.setattr("app.config.settings.openai_api_key", "test-only")
    monkeypatch.setattr("app.config.settings.openai_model", "test-model")
    factory = MagicMock()
    monkeypatch.setattr("app.services.ai_assist_service.get_shared_openai_client", factory)
    create = factory.return_value.with_options.return_value.chat.completions.create
    message = SimpleNamespace(content='```json\n{"steps":["  找到原句  ","写感受"],"action":"delete"}\n```')
    create.return_value = SimpleNamespace(choices=[SimpleNamespace(message=message)])
    client = TestClient(app)

    def request(body):
        return client.post("/ai-assist/task-steps", headers={"X-User-Id": "1"}, json=body)

    try:
        task = {"title": "读书笔记", "description": "摘一句话，再写感受", "project_name": "读书会"}
        assert request(task).json() == {"steps": ["找到原句", "写感受"]}
        assert factory.call_args.kwargs["api_key"] == "test-only"
        factory.return_value.with_options.assert_called_once_with(max_retries=0)
        first = create.call_args.kwargs
        assert first["model"] == "test-model" and "tools" not in first
        assert json.loads(first["messages"][1]["content"]) == task
        message.content = '{"steps":["翻到书签页","标出最喜欢的一句"]}'
        step = {"step": "找到原句"}
        assert request(step).json()["steps"] == ["翻到书签页", "标出最喜欢的一句"]
        followup = create.call_args.kwargs["messages"]
        assert json.loads(followup[1]["content"]) == step
        assert "写感受" not in str(followup)
        assert followup[0]["content"] != first["messages"][0]["content"]
        for invalid in ({"step": " "}, {"step": "字" * 201}, {**task, **step}, {**task, "tools": ["delete"]}):
            assert request(invalid).status_code == 422
        assert create.call_count == 2
        for raw in ('not JSON', '{"steps":["重复","重复"]}', '{"steps":["找到原句","继续"]}',
                    '{"steps":["1","2","3","4"]}', '{"steps":["文字",{}]}'):
            message.content = raw
            assert request(step).status_code == 502
        create.side_effect = RuntimeError("private provider detail")
        failed = request({"title": "只有标题"})
        assert failed.status_code == 502 and "private provider detail" not in failed.text
        monkeypatch.setattr("app.config.settings.openai_api_key", "")
        create.reset_mock()
        assert request(task).status_code == 400
        create.assert_not_called()
    finally:
        app.dependency_overrides.pop(get_db, None)
        db.close()


def test_schedule_agent_only_returns_planning_actions_and_respects_memory_consent(monkeypatch):
    db = _make_memory_db()
    app.dependency_overrides[get_db] = lambda: db
    monkeypatch.setattr("app.config.settings.access_passcode", None)
    monkeypatch.setattr("app.services.llm_config_resolver.settings.openai_api_key", "test-only")
    mock_client = MagicMock()
    monkeypatch.setattr("app.services.ai_assist_service.get_shared_openai_client", lambda **_: mock_client)
    create = mock_client.chat.completions.create
    message = SimpleNamespace(content='{"action":"inspect","projectId":2}')
    create.return_value = SimpleNamespace(choices=[SimpleNamespace(message=message)])
    client = TestClient(app)
    payload = {
        "state": '{"tools":{"inspect":"inspect"},"projects":[{"id":2}]}',
        "notes": "私密日程",
    }
    try:
        def request():
            return client.post("/ai-assist/schedule-agent", headers={"X-User-Id": "1"}, json=payload)

        persona = MagicMock(return_value="上午写论文")
        monkeypatch.setattr("app.services.ai_assist_service.AIAssistService._load_persona_block", persona)
        assert request().json() == {"action": "inspect", "projectId": 2}
        persona.assert_not_called()
        payload["use_profile"] = True
        assert request().status_code == 200
        persona.assert_called_once_with(1)
        assert "上午写论文" in create.call_args.kwargs["messages"][1]["content"]
        assert "tools" not in create.call_args.kwargs
        assert "私密日程" not in str(create.call_args.kwargs)
        for reply in ['{"action":"delete"}', '{"id":true}', 'not JSON']:
            message.content = reply
            assert request().status_code == 400
        create.side_effect = RuntimeError("private provider detail")
        response = request()
        assert response.status_code == 502
        assert "private provider detail" not in response.text
        payload["state"] = "a" * 32001
        assert request().status_code == 422
        assert create.call_count == 6
    finally:
        app.dependency_overrides.pop(get_db, None)
        db.close()


def test_user_persona_api_and_ai_assist_injects_persona(monkeypatch):
    db = _make_memory_db()

    def override_get_db():
        try:
            yield db
        finally:
            pass

    app.dependency_overrides[get_db] = override_get_db
    monkeypatch.setattr("app.config.settings.access_passcode", None)
    monkeypatch.setattr("app.services.llm_config_resolver.settings.openai_api_key", "sk-test-assist")
    monkeypatch.setattr("app.services.llm_config_resolver.settings.openai_model", "test-model")

    mock_client = MagicMock()
    mock_client.chat.completions.create.return_value = SimpleNamespace(
        choices=[
            SimpleNamespace(
                message=SimpleNamespace(
                    content=(
                        '{"summary":"聚焦实战交付命名","suggestions":['
                        '{"title":"最小闭环版","value":"个人规划台云端发布","secondary_value":"完成数据库迁移与口令门禁上线","rationale":"贴合你偏重实战的风格"}'
                        "]}"
                    )
                )
            )
        ]
    )
    monkeypatch.setattr("app.services.ai_assist_service.get_shared_openai_client", lambda **_: mock_client)

    client = TestClient(app)
    try:
        put_resp = client.put(
            "/user-persona",
            headers={"X-User-Id": "1"},
            json={
                "identity_and_skills": "全栈开发者，熟悉 Python 和 Next.js",
                "execution_style": "偏重实战与最小闭环交付",
                "long_term_constraints": ["工作日仅晚间 2 小时可用"],
            },
        )
        assert put_resp.status_code == 200
        body = put_resp.json()
        assert "偏重实战与最小闭环交付" in body["prompt_preview"]

        assist_resp = client.post(
            "/ai-assist/edit",
            headers={"X-User-Id": "1"},
            json={
                "scene": "project_meta",
                "field_label": "项目名称",
                "current_value": "新项目",
                "user_instruction": "帮我起一个更有行动感的名字",
            },
        )
        assert assist_resp.status_code == 200
        assist_data = assist_resp.json()
        assert len(assist_data["suggestions"]) == 1
        assert assist_data["suggestions"][0]["value"] == "个人规划台云端发布"

        sent_messages = mock_client.chat.completions.create.call_args.kwargs["messages"]
        assert "偏重实战与最小闭环交付" in sent_messages[0]["content"]
    finally:
        app.dependency_overrides.pop(get_db, None)
        db.close()


def test_build_ai_project_service_automatically_injects_user_persona(monkeypatch):
    db = _make_memory_db()
    monkeypatch.setattr("app.services.llm_config_resolver.settings.openai_api_key", "sk-plan-key")
    try:
        UserPersonaService(db).update_persona(
            user_id=1,
            payload=UserPersonaUpdate(
                execution_style="小步快跑，每一步都要有可运行代码",
                decision_preferences=["宁可少排一点，留出 20% 缓冲"],
            ),
        )
        service = build_ai_project_service(db=db, user_id=1, scene=PromptScene.PLAN_GENERATE)
        system_prompt = service.get_system_prompt()
        assert "小步快跑，每一步都要有可运行代码" in system_prompt
        assert "留出 20% 缓冲" in system_prompt
    finally:
        db.close()
