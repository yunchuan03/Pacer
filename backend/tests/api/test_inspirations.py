import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from openai.types.chat import ChatCompletionMessage, ChatCompletionMessageToolCall
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.db.models import Base, UserDB
from app.db.models.inspiration_db import InspirationFragmentDB
from app.db.session import get_db
from app.main import app
from app.services.inspiration_tools import LIST_TOOL, ORGANIZE_TOOL

ORGANIZE_INBOX_ROUTE = "/inspirations/organize-inbox"


@pytest.fixture
def workspace(monkeypatch):
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    sessions = sessionmaker(bind=engine)
    Base.metadata.create_all(engine)
    with sessions.begin() as db:
        db.add_all([
            UserDB(id=1, username="owner", email="owner@example.test"),
        ])

    def get_test_db():
        with sessions() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_db, get_test_db)
    with TestClient(app) as client:
        yield client, sessions
    engine.dispose()


def _resolved(model_name="test-model", api_key="test-key"):
    return SimpleNamespace(
        provider="openai",
        model_name=model_name,
        api_key=api_key,
        api_base_url="https://example.test/v1",
        timeout=30,
        temperature=0.2,
        max_tokens=1024,
        source="explicit",
    )


def _tool_call(name, arguments, call_id=None):
    return ChatCompletionMessageToolCall(
        id=call_id or name,
        type="function",
        function={"name": name, "arguments": json.dumps(arguments, ensure_ascii=False)},
    )


def test_organize_inbox_returns_empty_result_without_calling_the_model(workspace, monkeypatch):
    client, _ = workspace
    calls = []

    def forbidden_client(*args, **kwargs):
        calls.append(args)
        raise AssertionError("空收件箱不应调用模型")

    monkeypatch.setattr(
        "app.services.llm_client_factory.get_shared_openai_client", forbidden_client
    )

    response = client.post(ORGANIZE_INBOX_ROUTE, json={})

    assert response.status_code == 200
    payload = response.json()
    assert payload["organized_count"] == 0
    assert payload["items"] == []
    assert payload["message"] == "当前没有待整理的灵感碎片。"
    assert calls == []


def test_organize_inbox_saves_summaries_and_tags_through_inspiration_tools(
    workspace, monkeypatch
):
    client, sessions = workspace
    fragment_ids = [
        client.post("/inspirations", json={"content": "想做一套本地笔记检索"}).json()["id"],
        client.post("/inspirations", json={"content": "周末整理读书卡片"}).json()["id"],
    ]

    monkeypatch.setattr(
        "app.services.llm_config_resolver.resolve_llm_config",
        lambda **_: _resolved(),
    )

    responses = iter([
        ChatCompletionMessage(
            role="assistant",
            content=None,
            tool_calls=[_tool_call(LIST_TOOL, {"status": "inbox", "limit": 5}, "list")],
        ),
        ChatCompletionMessage(
            role="assistant",
            content=None,
            tool_calls=[
                _tool_call(
                    ORGANIZE_TOOL,
                    {"fragment_id": fragment_ids[0], "summary": "实现本地笔记检索",
                     "tags": ["笔记", "检索"]},
                    "organize-1",
                ),
                _tool_call(
                    ORGANIZE_TOOL,
                    {"fragment_id": fragment_ids[1], "summary": "整理读书卡片",
                     "tags": ["读书", "周末"]},
                    "organize-2",
                ),
            ],
        ),
        ChatCompletionMessage(role="assistant", content="已整理这两条灵感"),
    ])
    requests = []

    def create(**kwargs):
        requests.append(kwargs)
        return SimpleNamespace(choices=[SimpleNamespace(message=next(responses))])

    monkeypatch.setattr(
        "app.services.llm_client_factory.get_shared_openai_client",
        lambda *args, **kwargs: SimpleNamespace(
            chat=SimpleNamespace(completions=SimpleNamespace(create=create))
        ),
    )

    response = client.post(ORGANIZE_INBOX_ROUTE, json={"limit": 5})

    assert response.status_code == 200
    payload = response.json()
    assert payload["organized_count"] == 2
    assert "2" in payload["message"]
    assert {item["id"] for item in payload["items"]} == set(fragment_ids)
    assert all(item["summary"] for item in payload["items"])
    assert requests and requests[0]["model"] == "test-model"
    # 提示词内联了待整理片段，且要求模型逐条保存摘要与标签
    sent_prompt = json.dumps(requests[0]["messages"], ensure_ascii=False)
    assert "请整理最近 5 条待整理的灵感，为它们保存摘要和标签。" in sent_prompt
    assert all(str(fragment_id) in sent_prompt for fragment_id in fragment_ids)

    organized = client.get("/inspirations", params={"status": "organized"}).json()["items"]
    assert {item["id"] for item in organized} == set(fragment_ids)
    by_id = {item["id"]: item for item in organized}
    assert by_id[fragment_ids[0]]["summary"] == "实现本地笔记检索"
    assert by_id[fragment_ids[0]]["tags"] == ["笔记", "检索"]
    assert by_id[fragment_ids[1]]["summary"] == "整理读书卡片"
    assert by_id[fragment_ids[1]]["tags"] == ["读书", "周末"]

    # 收件箱已清空，待整理列表不再返回这些碎片
    assert client.get("/inspirations", params={"status": "inbox"}).json()["items"] == []

    with sessions() as db:
        rows = db.query(InspirationFragmentDB).order_by(InspirationFragmentDB.id).all()
        assert len(rows) == 2
        assert all(row.summary for row in rows)


def test_organize_inbox_rejects_requests_without_a_configured_model(workspace, monkeypatch):
    client, _ = workspace
    client.post("/inspirations", json={"content": "待整理的碎片"})

    monkeypatch.setattr(
        "app.services.llm_config_resolver.resolve_llm_config",
        lambda **_: _resolved(model_name="", api_key=""),
    )

    response = client.post(ORGANIZE_INBOX_ROUTE, json={"limit": 5})

    assert response.status_code == 400
    assert "模型配置" in response.json()["detail"]
    assert client.get("/inspirations", params={"status": "organized"}).json()["items"] == []


def test_organize_inbox_rejects_limits_outside_the_supported_range(workspace):
    client, _ = workspace

    assert client.post(ORGANIZE_INBOX_ROUTE, json={"limit": 0}).status_code == 422
    assert client.post(ORGANIZE_INBOX_ROUTE, json={"limit": 6}).status_code == 422
