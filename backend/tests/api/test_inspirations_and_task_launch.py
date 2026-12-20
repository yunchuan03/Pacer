import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from openai.types.chat import ChatCompletionMessage, ChatCompletionMessageToolCall
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.db.models import Base, ProjectDB, TaskDB, UserDB
from app.config import settings
from app.db.session import get_db
from app.main import app
from app.services.inspiration_tools import LIST_TOOL, ORGANIZE_TOOL, complete_with_inspiration_tools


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
            UserDB(id=2, username="guest", email="guest@example.test"),
            ProjectDB(id=5, user_id=1, name="写读书笔记"),
            TaskDB(id=6, project_id=5, title="把问题记到笔记"),
        ])

    def get_test_db():
        with sessions() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_db, get_test_db)
    with TestClient(app) as client:
        yield client, sessions
    engine.dispose()


def test_user_can_capture_and_assistant_can_query_then_organize(workspace):
    client, sessions = workspace
    original = "想做一套 100% 本地的笔记检索\n可能会用 SQLite"
    created = client.post("/inspirations", json={"content": original})
    assert created.status_code == 201
    fragment_id = created.json()["id"]
    other_user = {"X-User-Id": "2"}
    assert client.get("/inspirations", headers=other_user).json()["items"] == []
    assert client.patch(
        f"/inspirations/{fragment_id}", headers=other_user, json={"summary": "另一账号"}
    ).status_code == 404
    assert client.get("/inspirations", params={"query": "100%"}).json()["items"][0]["content"] == original
    initial_revision = client.get("/sync/summary").json()["revision"]

    def tool_call(name, arguments):
        return ChatCompletionMessage(
            role="assistant", content=None,
            tool_calls=[ChatCompletionMessageToolCall(
                id=name, type="function",
                function={"name": name, "arguments": json.dumps(arguments)},
            )],
        )

    requests = []
    responses = iter([
        tool_call(LIST_TOOL, {}),
        tool_call(ORGANIZE_TOOL, {
            "fragment_id": fragment_id, "summary": "实现本地笔记检索", "tags": ["笔记", "SQLite", "笔记"],
        }),
        ChatCompletionMessage(role="assistant", content="已整理"),
    ])

    def create(**request):
        requests.append(request)
        return SimpleNamespace(choices=[SimpleNamespace(message=next(responses))])

    initial_messages = [{"role": "user", "content": "整理待处理的灵感碎片"}]
    with sessions() as db:
        completion = complete_with_inspiration_tools(create, db, 1, messages=initial_messages, model="test")
    assert completion.choices[0].message.content == "已整理"
    assert requests[0]["messages"] == initial_messages
    assert original in json.loads(requests[1]["messages"][-1]["content"])["items"][0]["content"]
    assert requests[1]["messages"][-1]["role"] == "tool"
    assert client.get("/inspirations").json()["items"] == []
    organized = client.get("/inspirations", params={"status": "organized"}).json()["items"][0]
    assert organized["content"] == original
    assert organized["summary"] == "实现本地笔记检索"
    assert organized["tags"] == ["笔记", "SQLite"]
    assert client.get("/sync/summary").json()["revision"] != initial_revision


def test_edit_and_delete_fragment_check_owner_version_and_sync_revision(workspace):
    client, _ = workspace
    note = client.post("/inspirations", json={"content": "原文"}).json()
    route = f"/inspirations/{note['id']}"
    organized = client.patch(route, json={"summary": "摘要", "tags": ["阅读"]}).json()
    stamp = {"expected_updated_at": organized["updated_at"]}
    other = {"X-User-Id": "2"}
    assert client.patch(route, params=stamp, headers=other, json={"content": "越权"}).status_code == 404
    assert client.delete(route, params=stamp, headers=other).status_code == 404
    for invalid in ({}, {"content": None}, {"content": "  "}, {"content": "x" * 4001},
                    {"user_id": 2}, {"summary": ""}, {"tags": ["x"] * 9}):
        assert client.patch(route, json=invalid).status_code == 422

    revision = client.get("/sync/summary").json()["revision"]
    edited = client.patch(route, params=stamp, json={"content": "  新想法\n第二行  "}).json()
    assert edited["content"] == "新想法\n第二行"
    assert edited["summary"] == "摘要" and edited["tags"] == ["阅读"]
    assert edited["created_at"] == note["created_at"]
    assert edited["updated_at"] != organized["updated_at"]
    assert client.get("/sync/summary").json()["revision"] != revision
    assert client.patch(route, params=stamp, json={"content": "旧设备覆盖"}).status_code == 409
    assert client.delete(route, params=stamp).status_code == 409
    assert client.get("/inspirations?status=organized&query=新想法").json()["items"] == [edited]

    revised = client.patch(route, json={"content": "记录", "summary": "新摘要", "tags": ["a", "a", "b"]}).json()
    assert revised["summary"] == "新摘要" and revised["tags"] == ["a", "b"]
    revision = client.get("/sync/summary").json()["revision"]
    deleted = client.delete(route, params={"expected_updated_at": revised["updated_at"]})
    assert deleted.status_code == 204 and not deleted.content
    assert client.get("/sync/summary").json()["revision"] != revision
    assert client.get("/inspirations?status=all").json()["items"] == []
    assert client.patch(route, json={"content": "过期编辑"}).status_code == 404
    assert client.delete(route).status_code == 404


def test_retrying_an_offline_capture_reuses_its_already_saved_fragment(workspace):
    client, _ = workspace
    headers = {"Idempotency-Key": "d5e31447-18ff-435e-a0f6-1cd75384169a"}
    note = {"content": "离线记录\n第二行"}
    first = client.post("/inspirations", json=note, headers=headers)
    retried = client.post("/inspirations", json=note, headers=headers)

    assert first.status_code == retried.status_code == 201
    assert first.json() == retried.json()
    assert client.get("/inspirations").json()["items"] == [first.json()]
    assert client.post("/inspirations", json={"content": "别的碎片"}, headers=headers).status_code == 409

    other_user = client.post("/inspirations", json=note, headers={**headers, "X-User-Id": "2"})
    assert other_user.status_code == 201
    assert other_user.json()["id"] != first.json()["id"]


def test_device_workspace_sync_uses_the_desktop_records_and_preserves_conflicts(workspace, monkeypatch):
    client, _ = workspace
    monkeypatch.setattr(settings, "access_passcode", "sync-test-only")
    route = "/sync/device-workspace"
    headers = {"X-Access-Passcode": "sync-test-only"}
    before = client.post(route, json={})
    assert before.status_code == 401
    snapshot = client.post(route, json={}, headers=headers).json()
    task = snapshot["records"]["tasks"][0]
    change = {
        "table": "tasks", "id": 6, "version": task["version"],
        "value": {**task["value"], "title": "手机完成后的标题", "status": "completed"},
    }
    note = {
        "table": "inspirations", "id": 1000000042,
        "value": {"content": "记录到手机\n待整理", "summary": None, "tags": []},
    }
    first = client.post(route, json={"changes": [change, note]}, headers=headers).json()
    assert first["accepted"] == ["tasks/6", "inspirations/1000000042"]
    assert client.get("/tasks/6", headers=headers).json()["status"] == "completed"
    assert len(client.get("/inspirations", headers=headers).json()["items"]) == 1
    retry = client.post(route, json={"changes": [change, note]}, headers=headers).json()
    assert retry["accepted"] == first["accepted"]

    shared = client.patch("/tasks/6/status", json={"status": "in_progress"}, headers=headers)
    assert shared.status_code == 200
    edited = client.post(route, json={"changes": [change]}, headers=headers).json()
    assert edited["conflicts"] == ["tasks/6"]
    assert edited["records"]["tasks"][0]["value"]["status"] == "in_progress"


def test_task_app_link_follows_task_into_schedule(workspace):
    client, _ = workspace
    route = "/tasks/6/launch-link"
    launch_link = {"url": "obsidian://open?vault=notes", "fallback_url": "https://example.test/notes"}
    assert client.put(route, json=launch_link, headers={"X-User-Id": "2"}).status_code == 404
    assert client.put(route, json={"url": "javascript://alert(1)"}).status_code == 422
    assert client.put(route, json={"url": "file:///notes"}).status_code == 422
    assert client.put(route, json={}).status_code == 422
    assert client.put(route, json=launch_link).json() == launch_link
    assert client.get("/projects/5/tasks").json()["tasks"][0]["launch_link"] == launch_link
    snapshot = "/schedules/planning?from_date=2026-12-01"
    assert client.get(snapshot).json()["tasks"][0]["launch_link"] == launch_link
    assert client.get(snapshot, headers={"X-User-Id": "2"}).json()["tasks"] == []

    event = client.post("/schedules/events", json={
        "user_id": 1, "title": "记笔记", "source_type": "task", "source_id": 6,
        "is_flexible": True,
        "start_time": "2026-12-01T09:00:00", "end_time": "2026-12-01T10:00:00",
    })
    assert event.status_code == 200
    assert event.json()["launch_link"] == launch_link
    assert client.get(snapshot).json()["events"][0]["is_flexible"] is True
    assert client.put(route, json={"url": "obsidian://daily"}).status_code == 200
    events = client.get("/schedules/daily/2026-12-01").json()
    assert events[0]["launch_link"]["url"] == "obsidian://daily"
    assert client.put(route, json={"url": None}).status_code == 200
    assert client.get("/schedules/daily/2026-12-01").json()[0]["launch_link"] is None
