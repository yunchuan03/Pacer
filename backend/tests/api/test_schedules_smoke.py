from datetime import date, datetime
from unittest.mock import Mock

from fastapi.testclient import TestClient

from app.api.schedules import get_schedule_service
from app.main import app
from app.models.common import EventStatus, SourceType, TaskStatus
from app.models.schedule import DailyScheduleResponse, Event, ProjectTimelineDay, ProjectTimelineResponse
from app.models.task import Task, TaskDecompositionResponse, TaskWithSubtasks


def _build_fake_schedule_service() -> Mock:
    now = datetime(2026, 4, 16, 9, 0, 0)
    fake_service = Mock()
    fake_service.get_unscheduled_tasks_with_subtasks.return_value = [
        TaskWithSubtasks(
            id=11,
            project_id=3,
            title="task-a",
            status=TaskStatus.PENDING,
            subtasks=[],
            created_at=now,
            updated_at=now,
        )
    ]
    fake_service.create_daily_schedule_for_user.return_value = DailyScheduleResponse(
        user_id=7,
        schedule_date=date(2026, 4, 16),
        events=[
            Event(
                id=1,
                title="event-a",
                start_time=now,
                end_time=datetime(2026, 4, 16, 10, 0, 0),
                status=EventStatus.PENDING,
                source_type=SourceType.TASK,
                source_id=11,
                created_at=now,
                updated_at=now,
            )
        ],
        scheduling_summary={"scheduled_count": 1, "unscheduled": []},
    )
    fake_service.decompose_task_for_scheduling.return_value = TaskDecompositionResponse(
        task=TaskWithSubtasks(
            id=11,
            project_id=3,
            title="task-a",
            status=TaskStatus.PENDING,
            subtasks=[],
            created_at=now,
            updated_at=now,
        ),
        created_subtasks=[],
        used_fallback_blocks=True,
    )
    fake_service.generate_project_timeline.return_value = ProjectTimelineResponse(
        user_id=7,
        days=14,
        generated_at=now,
        timeline=[
            ProjectTimelineDay(
                date=date(2026, 4, 16),
                primary_project_id=3,
                primary_project_name="项目A",
                allocated_hours=4.0,
                remaining_capacity_hours=2.0,
                supporting_project_ids=[],
            )
        ],
        backlog_summary=[],
    )
    fake_service.mark_task_complete.return_value = Task(
        id=11,
        project_id=3,
        title="task-a",
        status=TaskStatus.COMPLETED,
        created_at=now,
        updated_at=now,
    )
    fake_service.get_daily_schedule_by_date.return_value = []
    fake_service.get_project_events.return_value = [
        Event(
            id=3,
            title="project-event",
            start_time=datetime(2026, 4, 16, 13, 0, 0),
            end_time=datetime(2026, 4, 16, 14, 0, 0),
            status=EventStatus.COMPLETED,
            source_type=SourceType.TASK,
            source_id=11,
            created_at=now,
            updated_at=now,
        )
    ]
    fake_service.manage_task_timer.return_value = {
        "status": "ok",
        "action": "start",
        "task_id": 11,
        "event_id": 3,
        "event_status": "in_progress",
        "actual_start_time": now,
        "actual_end_time": None,
        "total_elapsed_minutes": None,
    }
    return fake_service


def test_schedules_unscheduled_tasks_smoke():
    fake_service = _build_fake_schedule_service()
    app.dependency_overrides[get_schedule_service] = lambda: fake_service
    try:
        client = TestClient(app)
        response = client.get("/schedules/tasks/unscheduled", headers={"X-User-Id": "7"})
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    assert isinstance(response.json(), list)
    fake_service.get_unscheduled_tasks_with_subtasks.assert_called_once_with(user_id=7)


def test_schedules_create_daily_smoke():
    fake_service = _build_fake_schedule_service()
    app.dependency_overrides[get_schedule_service] = lambda: fake_service
    try:
        client = TestClient(app)
        response = client.post("/schedules/daily", params={"schedule_date": "2026-04-16"}, headers={"X-User-Id": "7"})
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    assert response.json()["user_id"] == 7
    fake_service.create_daily_schedule_for_user.assert_called_once_with(
        user_id=7,
        schedule_date=date(2026, 4, 16),
        force_workday=False,
    )


def test_schedules_get_daily_returns_annotated_events():
    fake_service = _build_fake_schedule_service()
    annotated_event = Event(
        id=2,
        title="subtask-event",
        start_time=datetime(2026, 4, 16, 11, 0, 0),
        end_time=datetime(2026, 4, 16, 12, 0, 0),
        status=EventStatus.PENDING,
        source_type=SourceType.SUBTASK,
        source_id=21,
        resolved_source_type="subtask",
        parent_task_id=11,
        created_at=datetime(2026, 4, 16, 11, 0, 0),
        updated_at=datetime(2026, 4, 16, 11, 0, 0),
    )
    fake_service.get_daily_schedule_by_date.return_value = [annotated_event]
    app.dependency_overrides[get_schedule_service] = lambda: fake_service
    try:
        client = TestClient(app)
        response = client.get("/schedules/daily/2026-04-16", headers={"X-User-Id": "7"})
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    assert response.json()[0]["resolved_source_type"] == "subtask"
    fake_service.get_daily_schedule_by_date.assert_called_once_with(user_id=7, schedule_date=date(2026, 4, 16))


def test_schedules_complete_task_smoke():
    fake_service = _build_fake_schedule_service()
    app.dependency_overrides[get_schedule_service] = lambda: fake_service
    try:
        client = TestClient(app)
        response = client.put("/schedules/tasks/11/complete", headers={"X-User-Id": "7"})
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    assert response.json()["status"] == TaskStatus.COMPLETED
    fake_service.mark_task_complete.assert_called_once_with(task_id=11)


def test_schedules_decompose_task_smoke():
    fake_service = _build_fake_schedule_service()
    app.dependency_overrides[get_schedule_service] = lambda: fake_service
    try:
        client = TestClient(app)
        response = client.post("/schedules/tasks/11/decompose", headers={"X-User-Id": "7"})
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    assert response.json()["used_fallback_blocks"] is True
    fake_service.decompose_task_for_scheduling.assert_called_once_with(task_id=11, user_id=7)


def test_schedules_get_project_events_smoke():
    fake_service = _build_fake_schedule_service()
    app.dependency_overrides[get_schedule_service] = lambda: fake_service
    try:
        client = TestClient(app)
        response = client.get("/schedules/project/3", headers={"X-User-Id": "7"})
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    assert response.json()[0]["title"] == "project-event"
    fake_service.get_project_events.assert_called_once_with(project_id=3, user_id=7)


def test_schedules_control_timer_smoke():
    fake_service = _build_fake_schedule_service()
    app.dependency_overrides[get_schedule_service] = lambda: fake_service
    try:
        client = TestClient(app)
        response = client.post(
            "/schedules/tasks/11/timers",
            params={"action": "start", "source_type": "task"},
            headers={"X-User-Id": "7"},
        )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    assert response.json()["event_status"] == "in_progress"
    fake_service.manage_task_timer.assert_called_once_with(
        task_id=11,
        user_id=7,
        action="start",
        source_type="task",
    )


def test_schedules_control_timer_passes_optional_event_id():
    fake_service = _build_fake_schedule_service()
    app.dependency_overrides[get_schedule_service] = lambda: fake_service
    try:
        client = TestClient(app)
        response = client.post(
            "/schedules/tasks/11/timers",
            params={"action": "start", "source_type": "task", "event_id": 88},
            headers={"X-User-Id": "7"},
        )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    fake_service.manage_task_timer.assert_called_once_with(
        task_id=11,
        user_id=7,
        action="start",
        source_type="task",
        event_id=88,
    )


def test_schedules_update_event_returns_400_on_invalid_transition():
    fake_service = _build_fake_schedule_service()
    fake_service.update_schedule_event.side_effect = ValueError("已取消的日程事项不能直接流转为进行中或已完成")
    app.dependency_overrides[get_schedule_service] = lambda: fake_service
    try:
        client = TestClient(app)
        response = client.put(
            "/schedules/events/10",
            json={"status": "completed"},
            headers={"X-User-Id": "7"},
        )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 400
    assert "已取消" in response.json()["detail"]
