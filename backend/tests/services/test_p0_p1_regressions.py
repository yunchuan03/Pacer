from datetime import date, datetime, time
from types import SimpleNamespace
from unittest.mock import Mock

from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.habits import get_habit_service
from app.api.task_dependencies import get_task_service as get_dep_task_service
from app.api.tasks import get_task_service
from app.api.users import get_user_service
from app.db.repositories.base import BaseRepository
from app.db.utils import db_project_to_model, db_task_to_model
from app.main import app
from app.models.common import DayOfWeek, EventStatus, Priority, ProjectStatus, ProjectType, TaskStatus
from app.models.habit import HabitCreate
from app.models.user import CreateUserRequest, UpdateUserRequest
from app.services.dailystats_service import DailyStatsService
from app.services.habit_service import HabitConflictError, HabitService
from app.services.task_service import TaskService
from app.services.user_service import UserService


def test_db_task_to_model_supports_explicit_visible_subtasks_and_mock():
    now = datetime(2026, 5, 3, 10, 0, 0)
    db_task = Mock(
        id=1,
        project_id=2,
        title="父任务",
        description="desc",
        status=TaskStatus.PENDING.value,
        estimated_hours=2.0,
        order=1,
        learning_resources=None,
        created_at=now,
        updated_at=now,
        subtasks=[
            Mock(
                id=10,
                task_id=1,
                title="原始子任务",
                description="d",
                status=TaskStatus.PENDING.value,
                estimated_hours=1.0,
                order=1,
                created_at=now,
                updated_at=now,
            )
        ],
    )
    explicit_sub = SimpleNamespace(
        id=11,
        task_id=1,
        title="显式子任务",
        description="d2",
        status=TaskStatus.PENDING.value,
        estimated_hours=1.0,
        order=2,
        created_at=now,
        updated_at=now,
    )

    model_default = db_task_to_model(db_task, with_subtasks=True)
    model_explicit = db_task_to_model(db_task, with_subtasks=True, visible_subtasks=[explicit_sub])

    assert [s.title for s in model_default.subtasks] == ["原始子任务"]
    assert [s.title for s in model_explicit.subtasks] == ["显式子任务"]


def test_db_project_to_model_reuses_loaded_tasks_without_db_query():
    now = datetime(2026, 5, 3, 10, 0, 0)
    db = Mock(spec=Session)
    project_obj = SimpleNamespace(
        id=1,
        user_id=7,
        name="预加载项目",
        description="desc",
        type=ProjectType.WORK,
        status=ProjectStatus.IN_PROGRESS,
        priority=Priority.HIGH,
        start_date=date(2026, 5, 1),
        end_date=date(2026, 5, 10),
        total_estimated_hours=8.0,
        success_metrics=None,
        created_at=now,
        updated_at=now,
        tasks=[
            SimpleNamespace(status=TaskStatus.COMPLETED),
            SimpleNamespace(status=TaskStatus.PENDING),
        ],
    )

    model = db_project_to_model(project_obj, db)

    assert model.total_tasks == 2
    assert model.completed_tasks == 1
    assert model.progress == 50.0
    db.query.assert_not_called()


def test_base_repository_remove_returns_none_when_missing():
    db = Mock(spec=Session)
    repo = BaseRepository(SimpleNamespace, db)
    repo.get = Mock(return_value=None)

    result = repo.remove(id=999)

    assert result is None
    db.delete.assert_not_called()
    db.commit.assert_not_called()


def test_delete_task_endpoint_success_and_404():
    fake_service = Mock(spec=TaskService)
    fake_service.delete_task.side_effect = [True, False]
    app.dependency_overrides[get_task_service] = lambda: fake_service
    try:
        client = TestClient(app)
        ok_resp = client.delete("/tasks/12")
        missing_resp = client.delete("/tasks/999")
    finally:
        app.dependency_overrides.clear()

    assert ok_resp.status_code == 200
    assert ok_resp.json()["message"] == "任务已删除"
    assert missing_resp.status_code == 404


def test_task_dependency_integrity_error_returns_400():
    db = Mock(spec=Session)
    task_repo = Mock()
    task_repo.get.return_value = SimpleNamespace(id=1)
    task_repo.create_task_dependency.side_effect = IntegrityError("stmt", {}, Exception("dup"))
    service = TaskService(db=db, task_repo=task_repo, project_repo=Mock(), subtask_repo=Mock())

    app.dependency_overrides[get_dep_task_service] = lambda: service
    try:
        client = TestClient(app)
        resp = client.post("/task-dependencies/", params={"task_id": 1, "dependency_id": 2})
    finally:
        app.dependency_overrides.clear()

    assert resp.status_code == 400
    db.rollback.assert_called_once()


def test_user_service_and_api_create_update_delete():
    now = datetime(2026, 5, 3, 10, 0, 0)
    db = Mock(spec=Session)
    user_repo = Mock()
    user_repo.get_by_email.return_value = None
    user_repo.create.side_effect = lambda *, obj_in: SimpleNamespace(
        id=3,
        username=obj_in["username"],
        email=obj_in["email"],
        created_at=obj_in["created_at"],
    )
    user_repo.get.return_value = SimpleNamespace(id=3, username="alice", email="alice@example.com", created_at=now)
    user_repo.update.side_effect = lambda *, db_obj, obj_in: SimpleNamespace(
        id=db_obj.id,
        username=obj_in.get("username", db_obj.username),
        email=obj_in.get("email", db_obj.email),
        created_at=db_obj.created_at,
    )
    user_repo.remove.return_value = None

    service = UserService(db=db, user_repo=user_repo)
    created = service.create_user(CreateUserRequest(email="alice@example.com", password_hash="ignored"))
    assert created.username == "alice"
    assert "password_hash" not in user_repo.create.call_args.kwargs["obj_in"]

    updated = service.update_user(3, UpdateUserRequest(username="alice2"))
    assert updated.username == "alice2"
    user_repo.update.assert_called_once()

    app.dependency_overrides[get_user_service] = lambda: service
    try:
        client = TestClient(app)
        del_resp = client.delete("/users/999")
    finally:
        app.dependency_overrides.clear()
    assert del_resp.status_code == 404


def test_habit_service_delegates_to_repo_and_api_maps_conflict_to_409():
    db = Mock(spec=Session)
    habit_repo = Mock()
    habit_repo.get_by_user.return_value = [
        SimpleNamespace(
            id=1,
            user_id=7,
            name="晨读",
            description="",
            start_time=time(8, 0),
            end_time=time(8, 30),
            repeat_days=["Mon"],
        )
    ]
    service = HabitService(db=db, habit_repo=habit_repo)

    try:
        service.create_habit(
            HabitCreate(
                user_id=7,
                name="晨读",
                start_time=time(9, 0),
                end_time=time(9, 30),
                repeat_days=[DayOfWeek.TUE],
            )
        )
        assert False, "Expected HabitConflictError"
    except HabitConflictError:
        pass

    app.dependency_overrides[get_habit_service] = lambda: service
    try:
        client = TestClient(app)
        resp = client.post(
            "/habits/",
            json={
                "user_id": 7,
                "name": "新习惯",
                "start_time": "08:15:00",
                "end_time": "08:45:00",
                "repeat_days": ["Mon"],
            },
        )
    finally:
        app.dependency_overrides.clear()

    assert resp.status_code == 409
    db.query.assert_not_called()


def test_dailystats_unifies_completed_count_and_actual_hours():
    target_day = date(2026, 5, 3)
    db = Mock(spec=Session)
    service = DailyStatsService(db)
    service.project_repo = Mock()
    service.project_repo.get_count_by_status.return_value = 1
    service.user_preferences_v2_service = Mock()
    service.user_preferences_v2_service.get_day_preferences.return_value = None
    service.dailystats_repo = Mock()
    service.dailystats_repo.get_by_user_and_date.return_value = None
    service.event_repo = Mock()
    service.event_repo.get_events_by_date_range.return_value = [
        SimpleNamespace(
            status=EventStatus.COMPLETED,
            start_time=datetime.combine(target_day, time(9, 0)),
            end_time=datetime.combine(target_day, time(10, 0)),
            actual_start_time=datetime.combine(target_day, time(9, 0)),
            actual_end_time=datetime.combine(date(2026, 5, 4), time(0, 30)),
        ),
        SimpleNamespace(
            status=EventStatus.COMPLETED,
            start_time=datetime.combine(target_day, time(10, 0)),
            end_time=datetime.combine(target_day, time(11, 0)),
            actual_start_time=None, actual_end_time=None,
        ),
        SimpleNamespace(
            status=EventStatus.COMPLETED,
            start_time=datetime.combine(target_day, time(11, 0)),
            end_time=datetime.combine(target_day, time(12, 0)),
            work_log={"completion": "segment", "elapsed_seconds": 900},
        ),
        SimpleNamespace(
            status=EventStatus.CANCELED,
            start_time=datetime.combine(target_day, time(13, 0)),
            end_time=datetime.combine(target_day, time(14, 0)),
        ),
    ]

    service.calculate_and_update_stats(user_id=7, stats_date=target_day)

    created_stats = service.dailystats_repo.create.call_args.kwargs["obj_in"]
    assert created_stats.completed_events_count == 2
    assert created_stats.estimated_hours_sum == 3
    assert created_stats.actual_hours_sum == 15.75
