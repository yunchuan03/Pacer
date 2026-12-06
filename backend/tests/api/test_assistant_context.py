from datetime import date, datetime
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient

from app.db.session import get_db
from app.main import app
from app.models.common import EventStatus, Priority, ProjectStatus, ProjectType, SourceType, TaskStatus

USER_ID = 4


class _Obj:
    """轻量属性对象（Mock 的 name= 是保留参数，无法模拟 ORM 的 name 字段）。"""

    def __init__(self, **kwargs):
        self.__dict__.update(kwargs)


def _project(**overrides):
    defaults = dict(
        id=7,
        user_id=USER_ID,
        name="个人知识库迁移",
        description="把零散笔记迁移到统一结构。" * 20,
        priority=Priority.HIGH,
        status=ProjectStatus.IN_PROGRESS,
        type=ProjectType.PERSONAL,
        start_date=date(2026, 5, 1),
        end_date=date(2026, 6, 1),
        total_estimated_hours=40,
        success_metrics='["统一结构"]',
        ai_plan_data="{}",
        created_at=datetime(2026, 5, 1, 9, 0, 0),
        updated_at=datetime(2026, 5, 2, 9, 0, 0),
        tasks=[],
        phases=[],
    )
    defaults.update(overrides)
    return _Obj(**defaults)


def _task(**overrides):
    defaults = dict(
        id=11,
        project_id=7,
        phase_id=3,
        title="导出旧笔记",
        description="任务长描述不应暴露",
        status=TaskStatus.PENDING,
        order=1,
        estimated_hours=2.0,
        learning_resources=["内部资源链接"],
    )
    defaults.update(overrides)
    return _Obj(**defaults)


def _phase(**overrides):
    defaults = dict(id=3, project_id=7, title="资料归整", order=1, status="pending")
    defaults.update(overrides)
    return _Obj(**defaults)


def _event(**overrides):
    defaults = dict(
        id=3,
        user_id=USER_ID,
        title="牙医预约",
        description="内部备注不应暴露",
        start_time=datetime(2026, 5, 3, 15, 0, 0),
        end_time=datetime(2026, 5, 3, 16, 0, 0),
        status=EventStatus.PENDING,
        source_type=SourceType.CUSTOM,
        source_id=None,
    )
    defaults.update(overrides)
    return _Obj(**defaults)


@pytest.fixture
def client(monkeypatch):
    """可注入项目列表与事件的 TestClient（通过 dependency_overrides 替换 get_db）。"""

    state = {"projects": [], "events": []}

    class FakeQuery:
        def __init__(self, items):
            self._items = list(items)

        def filter(self, *args, **kwargs):
            return self

        def order_by(self, *args, **kwargs):
            return self

        def limit(self, count):
            self._items = self._items[:count]
            return self

        def first(self):
            return self._items[0] if self._items else None

        def all(self):
            return list(self._items)

    def fake_query(_model):
        return FakeQuery(state["projects"])

    fake_db = Mock()
    fake_db.query.side_effect = fake_query

    app.dependency_overrides[get_db] = lambda: fake_db
    monkeypatch.setattr(
        "app.api.assistant_context.EventRepository",
        lambda db: Mock(get_by_user_and_date_range=lambda **kwargs: list(state["events"])),
    )

    def set_data(projects=None, events=None):
        state["projects"] = projects or []
        state["events"] = events or []

    test_client = TestClient(app)
    test_client.set_data = set_data  # type: ignore[attr-defined]
    yield test_client

    app.dependency_overrides.pop(get_db, None)


# ------------------------------------------------------- 工具 1：list_projects


def test_list_projects_returns_only_brief_fields(client):
    client.set_data(projects=[_project(tasks=[_task(), _task(id=12, status=TaskStatus.COMPLETED)])])
    response = client.get("/assistant/projects")
    assert response.status_code == 200

    payload = response.json()
    assert len(payload["projects"]) == 1
    item = payload["projects"][0]
    assert set(item.keys()) == {"id", "name", "status", "progress"}
    assert item["name"] == "个人知识库迁移"
    assert item["status"] == "进行中"
    assert item["progress"] == 50.0


def test_list_projects_caps_limit(client):
    client.set_data(projects=[_project(id=i, name=f"项目 {i}") for i in range(30)])
    payload = client.get("/assistant/projects?limit=12").json()
    assert len(payload["projects"]) == 12
    assert payload["has_more"] is True


def test_list_projects_rejects_bad_limit(client):
    client.set_data()
    assert client.get("/assistant/projects?limit=99").status_code == 422


# ---------------------------------------------------- 工具 2：项目详情


def test_project_detail_includes_phase_and_pending_preview(client):
    client.set_data(
        projects=[
            _project(
                tasks=[_task(), _task(id=12, status=TaskStatus.COMPLETED, title="已完成的事")],
                phases=[_phase()],
            )
        ]
    )
    payload = client.get("/assistant/projects/7").json()

    assert payload["pending_tasks"] == 1
    assert payload["completed_tasks"] == 1
    assert payload["current_phase"] == "资料归整"
    assert payload["pending_task_titles"] == ["导出旧笔记"]


def test_project_detail_404_when_missing(client):
    client.set_data(projects=[])
    assert client.get("/assistant/projects/999").status_code == 404


def test_project_detail_truncates_long_description(client):
    client.set_data(projects=[_project()])
    payload = client.get("/assistant/projects/7").json()
    assert len(payload["description"]) <= 160
    assert payload["description"].endswith("…")


# ---------------------------------------------------- 工具 3：任务列表


def test_project_tasks_only_pending_by_default(client):
    client.set_data(
        projects=[
            _project(
                tasks=[
                    _task(),
                    _task(id=12, status=TaskStatus.COMPLETED, title="已完成的事", order=2),
                ],
                phases=[_phase()],
            )
        ]
    )
    payload = client.get("/assistant/projects/7/tasks").json()

    assert payload["total"] == 1
    assert payload["tasks"][0]["title"] == "导出旧笔记"
    assert payload["tasks"][0]["phase_title"] == "资料归整"
    assert payload["tasks"][0]["estimated_hours"] == 2.0


def test_project_tasks_can_include_completed(client):
    client.set_data(
        projects=[_project(tasks=[_task(), _task(id=12, status=TaskStatus.COMPLETED, title="已完成的事")])]
    )
    payload = client.get("/assistant/projects/7/tasks?only_pending=false").json()
    assert payload["total"] == 2


# ------------------------------------------------ 工具 4：日程概览


def test_schedule_overview_aggregates_by_day(client):
    client.set_data(
        events=[
            _event(id=1, start_time=datetime(2026, 5, 3, 9, 0), end_time=datetime(2026, 5, 3, 10, 0)),
            _event(id=2, start_time=datetime(2026, 5, 3, 14, 0), end_time=datetime(2026, 5, 3, 16, 0)),
        ]
    )
    payload = client.get("/assistant/schedule/overview?start_date=2026-05-03&days=2").json()

    assert payload["total_events"] == 2
    assert payload["busiest_date"] == "2026-05-03"

    day_one = next(d for d in payload["daily"] if d["date"] == "2026-05-03")
    assert day_one["event_count"] == 2
    assert day_one["busy_hours"] == 3.0

    day_two = next(d for d in payload["daily"] if d["date"] == "2026-05-04")
    assert day_two["event_count"] == 0


def test_schedule_overview_validates_days(client):
    client.set_data()
    assert client.get("/assistant/schedule/overview?days=99").status_code == 422


# ------------------------------------------------- 工具 5：单天日程


def test_day_schedule_returns_events_without_description(client):
    client.set_data(events=[_event()])
    response = client.get("/assistant/schedule/day?date=2026-05-03")
    assert response.status_code == 200

    payload = response.json()
    assert payload["total"] == 1
    assert payload["events"][0]["title"] == "牙医预约"
    assert set(payload["events"][0].keys()) == {"title", "start_time", "end_time", "status"}
    assert "内部备注不应暴露" not in response.text


def test_day_schedule_empty_day(client):
    client.set_data(events=[])
    payload = client.get("/assistant/schedule/day?date=2026-05-04").json()
    assert payload["events"] == []
    assert payload["busy_hours"] == 0.0


# --------------------------------------------------------- 全局约束


def test_no_sensitive_fields_leak_anywhere(client):
    client.set_data(
        projects=[
            _project(
                tasks=[_task()],
                phases=[_phase()],
            )
        ],
        events=[_event()],
    )
    for path in (
        "/assistant/projects",
        "/assistant/projects/7",
        "/assistant/projects/7/tasks",
        "/assistant/schedule/overview?start_date=2026-05-03&days=1",
        "/assistant/schedule/day?date=2026-05-03",
    ):
        body = client.get(path).text
        for forbidden in (
            "success_metrics",
            "ai_plan_data",
            "learning_resources",
            "内部资源链接",
            "内部备注不应暴露",
            "任务长描述不应暴露",
        ):
            assert forbidden not in body, f"{forbidden} leaked in {path}"


def test_all_endpoints_are_read_only(client):
    client.set_data()
    for path in (
        "/assistant/projects",
        "/assistant/projects/7",
        "/assistant/projects/7/tasks",
        "/assistant/schedule/overview",
        "/assistant/schedule/day",
    ):
        assert client.post(path).status_code == 405
        assert client.put(path).status_code == 405
        assert client.delete(path).status_code == 405
