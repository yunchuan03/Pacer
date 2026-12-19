import json
from datetime import date, datetime, timedelta
from unittest.mock import AsyncMock, Mock

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.db.models import Base, EventDB
from app.db.models.userdb import UserDB
from app.db.session import get_db
from app.main import app
from app.services.ai_project_service import AIPhaseData, AITaskData
from app.services.schedule_service import ScheduleService


def _create_in_memory_session_factory():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    db = TestingSessionLocal()
    try:
        db.add(UserDB(id=1, username="phase_tester", email="phase@example.com"))
        db.commit()
    finally:
        db.close()
    return TestingSessionLocal


def test_planning_can_preview_a_habit_without_creating_an_event(monkeypatch):
    session_factory = _create_in_memory_session_factory()

    def override_get_db():
        with session_factory() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_db, override_get_db)
    client = TestClient(app)
    habit = client.post("/habits/", json={
        "user_id": 1, "name": "晨读", "repeat_days": ["Mon"],
        "start_time": "08:00:00", "end_time": "08:20:00",
    })
    assert habit.is_success, habit.text
    plan = client.get("/schedules/planning", params={"from_date": date.today().isoformat()}).json()
    assert plan["habits"][0]["name"] == "晨读"
    assert plan["events"] == []


def test_rolling_plan_uses_real_work_and_one_off_capacity(monkeypatch):
    session_factory = _create_in_memory_session_factory()

    def override_get_db():
        with session_factory() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_db, override_get_db)
    client = TestClient(app)
    assert client.get('/user-preferences-v2/day/1').json()['is_workday'] is True
    assert client.get('/user-preferences-v2/day/7').json()['is_workday'] is False
    day = date.today() + timedelta(days=1)
    project = client.post("/projects/", json={"user_id": 1, "name": "报告", "end_date": str(day)}).json()
    task = client.post("/tasks/", json={"project_id": project["id"], "title": "起草", "estimated_hours": 1}).json()
    blocked = client.post("/tasks/", json={"project_id": project["id"], "title": "复核", "estimated_hours": 1}).json()
    client.post("/task-dependencies/", params={"task_id": blocked["id"], "dependency_id": task["id"]})
    with session_factory() as db:
        db.add(EventDB(
            user_id=1, source_type="task", source_id=task["id"], title="上次处理", status="completed",
            start_time=datetime.combine(date.today(), datetime.min.time()),
            end_time=datetime.combine(day, datetime.min.time()),
            work_log={"completion": "segment", "elapsed_seconds": 900, "planned_seconds": 3600},
        ))
        db.commit()

    url = f"/schedules/capacity/{day}"
    assert client.put(url, json={"budget": {"start_time": "20:00", "end_time": "18:00", "max_daily_hours": 2}}).status_code == 422
    budget = {"start_time": "19:00", "end_time": "21:00", "max_daily_hours": 1}
    saved = client.put(url, json={"budget": budget})
    assert saved.status_code == 200, saved.text
    assert saved.json()["date_overrides"][str(day)]["max_daily_hours"] == 1
    data = client.get("/schedules/planning", params={"from_date": str(day)}).json()
    assert len(data["daily_preferences"]) == 7 and data["events"] == []
    items = {item["title"]: item for item in data["tasks"]}
    assert items["起草"]["previous_seconds"] == 900 and items["起草"]["end_date"] == str(day)
    assert items["复核"]["blocking_tasks"] == ["起草"]
    block = {
        "source_type": "task", "source_id": task["id"],
        "start_time": f"{day}T19:00:00", "end_time": f"{day}T19:45:00",
    }
    plan = {"schedule_date": str(day), "not_before": f"{day}T00:00", "blocks": [block]}
    def commit(*blocks):
        return client.post("/schedules/placements", json={**plan, "blocks": list(blocks)})

    assert commit({**block, "end_time": f"{day}T20:30"}).status_code == 409
    assert commit({**block, "source_id": blocked["id"]}).status_code == 409
    assert commit(block, block).status_code == 409
    assert client.get(f"/schedules/daily/{day}").json() == []
    fixed = commit(block)
    assert fixed.status_code == 200, fixed.text
    [event] = fixed.json()["events"]
    assert event["start_time"] == f"{day}T19:00:00"
    assert event["source_id"] == task["id"] and not event["is_flexible"]
    assert commit(block).status_code == 409
    following_week = day + timedelta(days=7)
    with session_factory() as db:
        service = ScheduleService(db)
        weekly = service._build_preferences_map(1)
        assert service._get_day_preference(weekly, following_week).flexible_window is None
        assert service._get_day_preference(weekly, day).max_daily_hours == 1
    assert client.put(url, json={"budget": None}).json()["date_overrides"] == {}
    assert client.get("/schedules/planning", params={"from_date": str(day)}).json()["events"][0]["id"] == event["id"]
    week = client.get("/user-preferences-v2/").json()["daily_preferences"]
    week[0].update(flexible_window={"start_time": "08:30", "end_time": "16:00"}, max_daily_hours=3)
    assert client.put("/user-preferences-v2/", json={"daily_preferences": week}).status_code == 200
    assert client.get("/user-preferences-v2/day/1").json()["flexible_window"]["start_time"] == "08:30:00"
    endpoint = f"/schedules/events/{event['id']}"
    assert client.put(endpoint, json={"status": "in_progress"}).status_code == 200
    assert client.delete(endpoint, params={"only_unstarted": True}).status_code == 409
    assert client.get(endpoint).json()["status"] == "in_progress"


def test_task_placement_preserves_wall_time_and_respects_existing_booking(monkeypatch):
    session_factory = _create_in_memory_session_factory()

    def override_get_db():
        with session_factory() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_db, override_get_db)
    client = TestClient(app)
    today = date.today()
    tomorrow = today + timedelta(days=1)
    project_id = client.post("/projects/", json={"user_id": 1, "name": "报告"}).json()["id"]
    first = client.post("/tasks/", json={"project_id": project_id, "title": "核对数据", "estimated_hours": 1}).json()
    second = client.post("/tasks/", json={"project_id": project_id, "title": "提交报告", "estimated_hours": 1}).json()
    assert client.post("/task-dependencies/", params={"task_id": second["id"], "dependency_id": first["id"]}).status_code == 200
    event_data = {
        "user_id": 1, "title": first["title"], "source_type": "task", "source_id": first["id"],
        "start_time": f"{tomorrow}T17:30:00+08:00", "end_time": f"{tomorrow}T18:00:00+08:00",
    }
    placed = client.post("/schedules/events", json=event_data)
    assert placed.status_code == 200, placed.text
    placed = placed.json()
    assert placed["start_time"] == f"{tomorrow}T17:30:00"

    library = client.get("/schedules/tasks/unscheduled").json()
    assert [(task["title"], task["blocking_tasks"]) for task in library] == [("提交报告", ["核对数据"])]
    blocked = client.post("/schedules/events", json={**event_data, "source_id": second["id"]})
    assert blocked.status_code == 400 and "核对数据" in blocked.json()["detail"]
    planned = client.post("/schedules/daily", params={"schedule_date": today, "force_workday": True})
    assert planned.status_code == 200, planned.text
    assert planned.json()["events"] == []
    assert planned.json()["scheduling_summary"]["unscheduled"][0]["title"] == "提交报告"
    duplicate = client.post("/schedules/events", json={
        **event_data, "start_time": f"{today}T14:00:00", "end_time": f"{today}T14:30:00",
    })
    assert duplicate.status_code == 400

    moved = client.put(f"/schedules/events/{placed['id']}", json={
        "start_time": f"{today}T16:00:00", "end_time": f"{today}T16:30:00",
    })
    assert moved.status_code == 200, moved.text
    tasks = client.get(f"/projects/{project_id}/tasks").json()["tasks"]
    placement = next(task["next_schedule"] for task in tasks if task["id"] == first["id"])
    assert placement["id"] == placed["id"] and placement["start_time"] == f"{today}T16:00:00"
    assert client.get(f"/schedules/daily/{tomorrow}").json() == []


def test_direct_completion_targets_a_legacy_duplicate_and_completion_updates_parent_project(monkeypatch):
    session_factory = _create_in_memory_session_factory()

    def override_get_db():
        with session_factory() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_db, override_get_db)
    client = TestClient(app)
    today = date.today()
    tomorrow = today + timedelta(days=1)
    project_id = client.post("/projects/", json={"user_id": 1, "name": "资料"}).json()["id"]
    parent = client.post("/tasks/", json={"project_id": project_id, "title": "整理资料"}).json()
    child = client.post("/subtasks/", json={"task_id": parent["id"], "title": "收集资料"}).json()
    with session_factory() as db:
        events = [EventDB(
            user_id=1, source_type="subtask", source_id=child["id"], title=child["title"],
            start_time=datetime.fromisoformat(f"{day}T09:00:00"), end_time=datetime.fromisoformat(f"{day}T09:30:00"),
        ) for day in (today, tomorrow)]
        db.add_all(events)
        db.commit()
        current, future = [event.id for event in events]

    progress = {"source_type": "subtask", "source_id": child["id"], "event_id": current, "action": "complete"}
    assert client.post("/schedules/progress", json={**progress, "source_type": "task"}).status_code == 409
    assert client.get(f"/schedules/events/{future}").json()["status"] == "pending"
    result = client.post("/schedules/progress", json=progress)
    assert result.status_code == 200, result.text
    assert result.json()["event_id"] == current
    assert client.get(f"/schedules/events/{current}").json()["actual_start_time"] is None
    assert client.get(f"/tasks/{parent['id']}").json()["status"] == "completed"
    assert client.get(f"/projects/{project_id}").json()["completed_tasks"] == 1
    following = client.get(f"/schedules/events/{future}").json()
    assert (following["status"], following["actual_start_time"], following["actual_end_time"]) == ("completed", None, None)

    task = client.post("/tasks/", json={"project_id": project_id, "title": "归档资料"}).json()
    placed = client.post("/schedules/events", json={
        "user_id": 1, "title": task["title"], "source_type": "task", "source_id": task["id"],
        "start_time": f"{today}T13:00:00", "end_time": f"{today}T13:30:00",
    }).json()
    assert client.patch(f"/tasks/{task['id']}/status", json={"status": "completed"}).status_code == 200
    event = client.get(f"/schedules/events/{placed['id']}").json()
    assert event["status"] == "completed" and event["actual_start_time"] is None


def test_project_list_and_detail_report_the_same_progress(monkeypatch):
    session_factory = _create_in_memory_session_factory()

    def override_get_db():
        with session_factory() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_db, override_get_db)
    client = TestClient(app)
    created = client.post("/projects/", json={
        "user_id": 1,
        "name": "项目统计",
        "phases": [
            {"order": 1, "title": "执行", "estimated_hours": 3},
            {"order": 2, "title": "待展开", "estimated_hours": 0},
        ],
        "tasks": [
            {"title": title, "description": "", "order": order, "phase_order": 1, "estimated_hours": 1}
            for order, title in enumerate(("已完成", "进行中", "待执行"), 1)
        ],
    })
    assert created.status_code == 200, created.text
    project_id = created.json()["id"]
    tasks = client.get(f"/projects/{project_id}/tasks").json()["tasks"]
    for task, status in zip(tasks, ("completed", "in_progress")):
        assert client.patch(f"/tasks/{task['id']}/status", json={"status": status}).status_code == 200
    listed = client.get("/projects/", params={"user_id": 1, "status": "in_progress"})
    assert listed.status_code == 200
    [project] = listed.json()["projects"]
    assert project == client.get(f"/projects/{project_id}").json()
    assert (project["total_tasks"], project["completed_tasks"], project["in_progress_tasks"], project["pending_tasks"]) == (3, 1, 1, 1)
    assert [phase["progress"] for phase in project["phases"]] == [33.33, 0.0]
    assert client.get("/projects/", params={"status": "archived"}).json()["total_count"] == 0


def test_explicit_remaining_and_deferral_survive_reload_then_complete_suggestion(monkeypatch):
    sessions = _create_in_memory_session_factory()

    def override_get_db():
        with sessions() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_db, override_get_db)
    day = date.today() + timedelta(days=7 - date.today().weekday())
    client = TestClient(app)
    project = client.post('/projects/', json={'user_id': 1, 'name': '资料'}).json()
    task = client.post('/tasks/', json={'project_id': project['id'], 'title': '整理资料', 'estimated_hours': 2}).json()

    def place(title, start, end, **source):
        response = client.post('/schedules/events', json={
            'user_id': 1, 'title': title, 'start_time': f'{day}T{start}:00', 'end_time': f'{day}T{end}:00', **source,
        })
        assert response.status_code == 200, response.text
        return response.json()

    first = place(task['title'], '09:00', '09:50', source_type='task', source_id=task['id'])
    meeting = place('会议', '10:40', '11:30')
    meeting_endpoint = f"/schedules/events/{meeting['id']}"
    original_meeting = client.get(meeting_endpoint).json()

    with sessions() as db:
        old = db.get(EventDB, first['id'])
        old.status = 'in_progress'
        old.work_log = {'planned_seconds': 3000, 'elapsed_seconds': 900, 'resumed_at': '2020-01-01T00:00:00Z'}
        db.commit()

    source = {'source_type': 'task', 'source_id': task['id']}
    progress = {**source, 'action': 'remaining', 'event_id': first['id'], 'remaining_minutes': 35}
    assert client.post('/schedules/progress', json={**progress, 'remaining_minutes': 0}).status_code == 422
    response = client.post('/schedules/progress', json=progress)
    assert response.status_code == 200, response.text
    assert client.post('/schedules/progress', json=progress).status_code == 409
    record = client.get(f"/schedules/events/{first['id']}").json()['work_log']
    assert (record['elapsed_seconds'], record['resumed_at'], record['completion']) == (900, None, 'segment')
    updated = client.get(f"/tasks/{task['id']}").json()
    assert (updated['status'], updated['estimated_hours'], updated['remaining_minutes']) == ('in_progress', 2, 35)
    assert client.get('/schedules/tasks/unscheduled').json()[0]['id'] == task['id']

    suggestion = {**source, 'start_time': f'{day}T10:00:00', 'end_time': f'{day}T10:35:00'}
    until = f'{day}T11:30:00'
    assert client.post('/schedules/progress', json={**suggestion, 'action': 'defer', 'defer_until': until}).status_code == 200
    snapshot = client.get('/schedules/planning', params={'from_date': day.isoformat()}).json()
    assert snapshot['tasks'][0]['remaining_minutes'] == 35
    assert snapshot['tasks'][0]['defer_until'] == until
    undo = {**suggestion, 'action': 'undo_defer', 'expected_defer_until': until}
    assert client.post('/schedules/progress', json={**undo, 'expected_defer_until': suggestion['end_time']}).status_code == 409
    assert client.post('/schedules/progress', json={**undo, 'end_time': until}).status_code == 409
    restored = client.post('/schedules/progress', json=undo)
    assert restored.status_code == 200 and restored.json()['defer_until'] is None
    assert client.post('/schedules/progress', json=undo).status_code == 409
    assert client.post('/schedules/progress', json={**suggestion, 'action': 'defer', 'defer_until': until}).status_code == 200
    assert client.post('/schedules/progress', json={**suggestion, 'action': 'complete'}).status_code == 409
    complete = {**source, 'action': 'complete', 'start_time': until, 'end_time': f'{day}T12:05:00'}
    result = client.post('/schedules/progress', json=complete)
    assert result.status_code == 200, result.text
    assert client.post('/schedules/progress', json=complete).status_code == 409
    event = client.get(f"/schedules/events/{result.json()['event_id']}").json()
    assert (event['status'], event['actual_start_time'], event['actual_end_time'], event['work_log']) == ('completed', None, None, None)
    assert client.get(meeting_endpoint).json() == original_meeting
    assert client.get(f"/tasks/{task['id']}").json()['status'] == 'completed'
    assert client.get(f"/schedules/events/{first['id']}").json()['work_log'] == record


def test_inspiration_and_guarded_reschedule_use_the_live_calendar(monkeypatch):
    sessions = _create_in_memory_session_factory()

    def override_get_db():
        with sessions() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_db, override_get_db)
    client = TestClient(app)
    start = '2027-05-05T15:00:00'
    end = '2027-05-05T15:30:00'
    note = {'user_id': 1, 'title': '交样稿', 'start_time': start, 'end_time': end}
    url = '/schedules/events'
    headers = {'Idempotency-Key': 'inspiration:42'}
    created = client.post(url, json=note, headers=headers).json()
    assert client.post(url, json=note, headers=headers).json()['id'] == created['id']
    endpoint = f"{url}/{created['id']}"
    move = {'expected_start_time': start, 'expected_end_time': end,
            'start_time': end, 'end_time': '2027-05-05T16:00:00'}
    assert client.put(endpoint, json=move).status_code == 200
    assert client.put(endpoint, json=move).status_code == 400
    undo = {'expected_start_time': end, 'expected_end_time': move['end_time'],
            'start_time': start, 'end_time': end}
    assert client.post(url, json={**note, 'title': '面试'}).status_code == 200
    assert client.put(endpoint, json=undo).status_code == 400
    assert client.get(endpoint).json()['start_time'] == end
    assert client.post(url, json=note, headers=headers).json()['start_time'] == end


def test_two_devices_resume_and_submit_the_same_project_once(monkeypatch):
    session_factory = _create_in_memory_session_factory()

    def override_get_db():
        with session_factory() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_db, override_get_db)
    phone = TestClient(app)
    desktop = TestClient(app)
    conversation_url = "/sync/states/conversation:idea-triage"
    conversation = {"messages": [{"role": "user", "content": "整理移动端作品集"}]}
    assert phone.put(conversation_url, json={
        "payload": conversation, "client_updated_at": 100,
    }).status_code == 200
    assert desktop.get(conversation_url).json()["payload"] == conversation

    today = date.today()
    project_data = {
        "user_id": 1,
        "creation_key": "plan:portfolio",
        "name": "移动端作品集",
        "start_date": today.isoformat(),
        "end_date": (today + timedelta(days=7)).isoformat(),
        "phases": [{"order": 1, "title": "走查", "estimated_hours": 1, "is_expanded": True}],
        "tasks": [{"phase_order": 1, "order": 1, "title": "走查核心流程", "estimated_hours": 1, "description": ""}],
    }
    preview_url = "/sync/states/form:plan-preview"
    assert desktop.put(preview_url, json={
        "payload": {"draft": project_data}, "client_updated_at": 200,
    }).status_code == 200
    resumed = phone.get(preview_url).json()["payload"]["draft"]
    first = desktop.post("/projects/", json=project_data)
    repeated = phone.post("/projects/", json=resumed)
    assert first.status_code == repeated.status_code == 200
    project_id = first.json()["id"]
    assert repeated.json()["id"] == project_id
    assert desktop.get("/projects/?user_id=1").json()["total_count"] == 1
    task = phone.get(f"/projects/{project_id}/tasks").json()["tasks"][0]
    assert task["title"] == "走查核心流程"
    assert first.json()["phases"][0]["total_tasks"] == 1

    event_data = {
        "user_id": 1,
        "title": task["title"],
        "source_id": task["id"],
        "source_type": "task",
        "start_time": f"{today.isoformat()}T09:00:00",
        "end_time": f"{today.isoformat()}T10:00:00",
    }
    headers = {"Idempotency-Key": f"task-placement:{today.isoformat()}:task:{task['id']}"}
    placed = phone.post("/schedules/events", json=event_data, headers=headers)
    replayed = desktop.post("/schedules/events", json=event_data, headers=headers)
    assert placed.status_code == replayed.status_code == 200
    assert placed.json()["id"] == replayed.json()["id"]
    assert len(desktop.get("/schedules/users/1/events").json()) == 1

    revision_before = desktop.get("/sync/summary").json()["revision"]
    result = phone.post("/schedules/progress", json={
        "action": "complete", "source_type": "task", "source_id": task["id"], "event_id": placed.json()["id"],
    })
    assert result.status_code == 200, result.text
    assert desktop.get("/sync/summary").json()["revision"] != revision_before
    assert desktop.get(f"/projects/{project_id}/tasks").json()["tasks"][0]["status"] == "completed"


def test_project_phases_create_expand_and_schedule_remaining_hours(monkeypatch):
    TestingSessionLocal = _create_in_memory_session_factory()

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    try:
        fake_ai_service = Mock()
        fake_ai_service.expand_phase_tasks_with_ai = AsyncMock(
            return_value=[
                AITaskData(
                    title="阶段二任务 A",
                    description="实现核心功能 A",
                    estimated_hours=3.0,
                    order=1,
                    phase_order=2,
                    dependencies=[],
                    learning_resources=[],
                ),
                AITaskData(
                    title="阶段二任务 B",
                    description="实现核心功能 B",
                    estimated_hours=2.5,
                    order=2,
                    phase_order=2,
                    dependencies=[1],
                    learning_resources=[],
                ),
            ]
        )
        monkeypatch.setattr("app.api.projects._build_ai_project_service", lambda **kwargs: fake_ai_service)

        client = TestClient(app)
        create_res = client.post(
            "/projects/",
            json={
                "user_id": 1,
                "name": "四层项目测试",
                "description": "验证阶段与滚动波",
                "type": "work",
                "priority": "high",
                "start_date": date.today().isoformat(),
                "end_date": (date.today() + timedelta(days=20)).isoformat(),
                "total_estimated_hours": 18.0,
                "success_metrics": ["完成核心功能并通过验收"],
                "phases": [
                    {
                        "order": 1,
                        "title": "阶段一：准备",
                        "description": "环境准备",
                        "deliverable": "完成环境搭建",
                        "estimated_hours": 3.0,
                        "is_expanded": True,
                    },
                    {
                        "order": 2,
                        "title": "阶段二：落地",
                        "description": "核心开发",
                        "deliverable": "完成主流程",
                        "estimated_hours": 15.0,
                        "is_expanded": False,
                    },
                ],
                "tasks": [
                    {
                        "phase_order": 1,
                        "title": "初始化仓库",
                        "description": "创建项目目录",
                        "estimated_hours": 3.0,
                        "order": 1,
                        "learning_resources": [],
                    }
                ],
            },
        )
        assert create_res.status_code == 200
        project_payload = create_res.json()
        project_id = project_payload["id"]
        assert json.loads(project_payload["success_metrics"]) == ["完成核心功能并通过验收"]
        assert len(project_payload["phases"]) == 2
        assert project_payload["phases"][0]["is_expanded"] is True
        assert project_payload["phases"][0]["total_tasks"] == 1
        assert project_payload["phases"][1]["is_expanded"] is False
        assert project_payload["phases"][1]["total_tasks"] == 0

        # 验证任务包含 phase_id / phase_title / phase_order
        tasks_res = client.get(f"/projects/{project_id}/tasks")
        assert tasks_res.status_code == 200
        tasks_payload = tasks_res.json()
        assert tasks_payload["tasks"][0]["phase_id"] == project_payload["phases"][0]["id"]
        assert tasks_payload["tasks"][0]["phase_title"] == "阶段一：准备"
        assert tasks_payload["tasks"][0]["phase_order"] == 1

        planning = client.get("/schedules/planning", params={"from_date": date.today().isoformat()}).json()
        [step] = [item for item in planning["tasks"] if item["project_id"] == project_id]
        assert step["phase_title"] == "阶段一：准备"
        assert step["phase_deliverable"] == "完成环境搭建"
        assert step["phase_id"] == project_payload["phases"][0]["id"]
        assert step["phase_order"] == 1 and step["project_has_outline"] is True

        # 验证时间线工时估算包含未展开阶段（3.0 + 15.0 = 18.0）
        db = TestingSessionLocal()
        try:
            schedule_service = ScheduleService(db)
            loaded_projects = schedule_service.project_repo.get_user_projects_with_tasks(user_id=1)
            assert schedule_service._calculate_project_remaining_hours(loaded_projects[0]) == 18.0
        finally:
            db.close()

        # 展开阶段二
        phase2_id = project_payload["phases"][1]["id"]
        expand_res = client.post(f"/projects/{project_id}/phases/{phase2_id}/expand", json={})
        assert expand_res.status_code == 200
        expand_payload = expand_res.json()
        assert expand_payload["phase"]["is_expanded"] is True
        assert expand_payload["phase"]["status"] == "active"
        assert expand_payload["phase"]["total_tasks"] == 2
        assert len(expand_payload["created_tasks"]) == 2
        assert expand_payload["project"]["total_tasks"] == 3
    finally:
        app.dependency_overrides.clear()


def test_project_archive_excludes_schedule_and_delete_cleans_events(monkeypatch):
    session_factory = _create_in_memory_session_factory()

    def override_get_db():
        with session_factory() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_db, override_get_db)
    client = TestClient(app)

    today = date.today()
    create_res = client.post(
        "/projects/",
        json={
            "user_id": 1,
            "name": "待归档项目",
            "status": "in_progress",
            "start_date": today.isoformat(),
            "end_date": (today + timedelta(days=10)).isoformat(),
            "tasks": [
                {
                    "title": "验证归档行为",
                    "description": "归档后退出排程",
                    "estimated_hours": 1.0,
                    "order": 1,
                }
            ],
        },
    )
    assert create_res.status_code == 200
    project_id = create_res.json()["id"]
    task_id = client.get(f"/projects/{project_id}/tasks").json()["tasks"][0]["id"]

    # 归档前任务出现在未排程任务库
    unscheduled_before = client.get("/schedules/tasks/unscheduled").json()
    assert any(t["id"] == task_id for t in unscheduled_before)

    # 归档项目
    archive_res = client.patch(f"/projects/{project_id}/status", json={"status": "archived"})
    assert archive_res.status_code == 200
    assert archive_res.json()["status"] == "archived"

    # 归档后按 status=archived 可查到，且从任务库排除
    archived_list = client.get("/projects/?user_id=1&status=archived").json()
    assert archived_list["total_count"] == 1
    assert archived_list["projects"][0]["id"] == project_id
    unscheduled_after_archive = client.get("/schedules/tasks/unscheduled").json()
    assert all(t["id"] != task_id for t in unscheduled_after_archive)

    # 恢复后排入一条日程，再删除项目应级联删除该日程事件
    restore_res = client.patch(f"/projects/{project_id}/status", json={"status": "in_progress"})
    assert restore_res.status_code == 200
    ev_res = client.post(
        "/schedules/events",
        json={
            "user_id": 1,
            "title": "验证归档行为",
            "source_id": task_id,
            "source_type": "task",
            "start_time": f"{today.isoformat()}T10:00:00",
            "end_time": f"{today.isoformat()}T11:00:00",
        },
    )
    assert ev_res.status_code == 200
    assert len(client.get("/schedules/users/1/events").json()) == 1

    delete_res = client.delete(f"/projects/{project_id}")
    assert delete_res.status_code == 200
    assert client.get(f"/projects/{project_id}").status_code == 404
    assert client.get("/schedules/users/1/events").json() == []


def test_create_manual_phase_and_generate_next_phase_with_ai(monkeypatch):
    session_factory = _create_in_memory_session_factory()

    def override_get_db():
        with session_factory() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_db, override_get_db)

    fake_ai_service = Mock()
    fake_ai_service.generate_next_phase_with_ai = AsyncMock(
        return_value=(
            AIPhaseData(
                order=3,
                title="阶段三：AI 规划上线冲刺",
                description="结合前两阶段完成上线",
                deliverable="发布可运行版本",
                estimated_hours=5.0,
                is_expanded=True,
            ),
            [
                AITaskData(
                    title="端到端验收回归",
                    description="跑通核心路径",
                    estimated_hours=2.5,
                    order=1,
                    phase_order=3,
                    dependencies=[],
                    learning_resources=[],
                ),
                AITaskData(
                    title="部署与发布说明",
                    description="完成发布文档",
                    estimated_hours=2.5,
                    order=2,
                    phase_order=3,
                    dependencies=[1],
                    learning_resources=[],
                ),
            ],
        )
    )
    monkeypatch.setattr("app.api.projects._build_ai_project_service", lambda **kwargs: fake_ai_service)

    client = TestClient(app)
    today = date.today()
    create_res = client.post(
        "/projects/",
        json={
            "user_id": 1,
            "name": "滚动波追加阶段测试",
            "status": "in_progress",
            "start_date": today.isoformat(),
            "end_date": (today + timedelta(days=20)).isoformat(),
            "phases": [
                {
                    "order": 1,
                    "title": "阶段一：起步",
                    "deliverable": "完成原型",
                    "estimated_hours": 2.0,
                    "is_expanded": True,
                }
            ],
            "tasks": [
                {
                    "phase_order": 1,
                    "order": 1,
                    "title": "搭建原型",
                    "description": "完成初版",
                    "estimated_hours": 2.0,
                }
            ],
        },
    )
    assert create_res.status_code == 200
    project_id = create_res.json()["id"]

    # 手动追加阶段二
    manual_res = client.post(
        f"/projects/{project_id}/phases",
        json={
            "title": "阶段二：手工联调",
            "deliverable": "完成接口联调",
            "estimated_hours": 6.0,
        },
    )
    assert manual_res.status_code == 200
    manual_payload = manual_res.json()
    assert manual_payload["phase"]["order"] == 2
    assert manual_payload["phase"]["is_expanded"] is False
    assert len(manual_payload["project"]["phases"]) == 2

    # AI 生成并展开阶段三
    ai_res = client.post(
        f"/projects/{project_id}/phases/generate-next",
        json={"additional_context": "前两阶段已完成，重点做上线冲刺", "auto_expand": True},
    )
    assert ai_res.status_code == 200
    ai_payload = ai_res.json()
    assert ai_payload["phase"]["order"] == 3
    assert ai_payload["phase"]["title"] == "阶段三：AI 规划上线冲刺"
    assert ai_payload["phase"]["is_expanded"] is True
    assert len(ai_payload["created_tasks"]) == 2
    assert len(ai_payload["project"]["phases"]) == 3
    assert ai_payload["project"]["total_tasks"] == 3


def test_overdue_task_reappears_in_unscheduled_and_events_carry_project_meta(monkeypatch):
    session_factory = _create_in_memory_session_factory()

    def override_get_db():
        with session_factory() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_db, override_get_db)
    client = TestClient(app)

    today = date.today()
    yesterday = today - timedelta(days=1)
    create_res = client.post(
        "/projects/",
        json={
            "user_id": 1,
            "name": "日程联动测试项目",
            "status": "in_progress",
            "priority": "high",
            "start_date": yesterday.isoformat(),
            "end_date": (today + timedelta(days=10)).isoformat(),
            "phases": [
                {
                    "order": 1,
                    "title": "阶段一：核心联调",
                    "estimated_hours": 3.0,
                    "is_expanded": True,
                }
            ],
            "tasks": [
                {
                    "phase_order": 1,
                    "order": 1,
                    "title": "打通日程识别链路",
                    "description": "验证逾期回流与项目元信息",
                    "estimated_hours": 1.5,
                }
            ],
        },
    )
    assert create_res.status_code == 200
    project_id = create_res.json()["id"]
    task_id = client.get(f"/projects/{project_id}/tasks").json()["tasks"][0]["id"]

    # 在昨天排了一条日程但未完成
    ev_yesterday = client.post(
        "/schedules/events",
        json={
            "user_id": 1,
            "title": "打通日程识别链路",
            "source_id": task_id,
            "source_type": "task",
            "start_time": f"{yesterday.isoformat()}T09:00:00",
            "end_time": f"{yesterday.isoformat()}T10:30:00",
        },
    )
    assert ev_yesterday.status_code == 200
    assert ev_yesterday.json()["project_id"] == project_id
    assert ev_yesterday.json()["project_name"] == "日程联动测试项目"
    assert ev_yesterday.json()["phase_title"] == "阶段一：核心联调"

    # 今天查未排程任务库：昨日未完成任务应自动回流，且带上 project_name 与 is_overdue_scheduled
    unscheduled = client.get("/schedules/tasks/unscheduled").json()
    matched = [t for t in unscheduled if t["id"] == task_id]
    assert len(matched) == 1
    assert matched[0]["project_name"] == "日程联动测试项目"
    assert matched[0]["is_overdue_scheduled"] is True

    # 生成今日日程后，不应重复排入同一任务
    gen_first = client.post("/schedules/daily", params={"schedule_date": today.isoformat(), "force_workday": True})
    assert gen_first.status_code == 200
    events_first = gen_first.json()["events"]
    task_events = [e for e in events_first if e["source_id"] == task_id]
    assert len(task_events) == 1
    assert task_events[0]["project_name"] == "日程联动测试项目"

    gen_second = client.post("/schedules/daily", params={"schedule_date": today.isoformat(), "force_workday": True})
    assert gen_second.status_code == 200
    assert len([e for e in gen_second.json()["events"] if e["source_id"] == task_id]) == 1

    # 在今日日程完成该阶段最后一条任务，返回 phase_completed 提示
    event_id = task_events[0]["id"]
    stop_res = client.post("/schedules/progress", json={
        "action": "complete", "source_type": "task", "source_id": task_id, "event_id": event_id,
    })
    assert stop_res.status_code == 200
    stop_payload = stop_res.json()
    assert stop_payload["phase_completed"] is True
    assert stop_payload["project_id"] == project_id
    assert stop_payload["completed_phase_title"] == "阶段一：核心联调"
