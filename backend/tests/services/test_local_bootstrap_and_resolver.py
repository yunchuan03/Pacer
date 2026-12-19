from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi import Depends
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

from app.api.deps import get_current_user_id
from app.db.bootstrap import ensure_default_ai_config, ensure_default_user
from app.db.models import AIConfigDB, Base, UserDB
from app.db.session import _configure_sqlite_connection
from app.main import app
from app.models.common import Priority, ProjectStatus, TaskStatus
from app.services.llm_config_resolver import resolve_llm_config
from app.services.plan_service import PlanService
from app.services.schedule_service import ScheduleService


def _make_in_memory_session():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    return engine, SessionLocal()


def test_bootstrap_creates_default_user_and_seeds_ai_config_idempotently(monkeypatch):
    _, db = _make_in_memory_session()
    monkeypatch.setattr("app.db.bootstrap.settings.openai_api_key", "sk-env-seed-key")
    monkeypatch.setattr("app.db.bootstrap.settings.openai_api_base_url", "https://api.example.com/v1/chat/completions/")
    monkeypatch.setattr("app.db.bootstrap.settings.openai_model", "seed-model")

    user_first = ensure_default_user(db)
    user_second = ensure_default_user(db)
    config_first = ensure_default_ai_config(db, user_id=user_first.id)
    config_second = ensure_default_ai_config(db, user_id=user_first.id)

    assert user_first.id == 1
    assert user_second.id == 1
    assert db.query(UserDB).count() == 1
    assert config_first is not None
    assert config_first.api_key == "sk-env-seed-key"
    assert config_first.api_base_url == "https://api.example.com/v1"
    assert config_first.is_active is True
    assert config_second is None
    assert db.query(AIConfigDB).count() == 1
    db.close()


def test_upgrading_existing_sqlite_preserves_estimates_and_historical_work(monkeypatch):
    from app.db import bootstrap

    workspace = create_engine("sqlite://")
    sessions = sessionmaker(bind=workspace)
    monkeypatch.setattr(bootstrap, "engine", workspace)
    monkeypatch.setattr(bootstrap, "local_ai_engine", None)
    monkeypatch.setattr(bootstrap, "SessionLocal", sessions)
    bootstrap.initialize_database()
    with workspace.begin() as connection:
        for table in ("tasks", "subtasks"):
            connection.exec_driver_sql(f"ALTER TABLE {table} DROP COLUMN remaining_minutes")
            connection.exec_driver_sql(f"ALTER TABLE {table} DROP COLUMN defer_until")
        connection.exec_driver_sql(
            "INSERT INTO tasks (id, project_id, title, status, estimated_hours, created_at, updated_at) "
            "VALUES (1,1,'draft','pending',2.5,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)"
        )
        connection.exec_driver_sql(
            """INSERT INTO events (user_id, title, start_time, end_time, source_type, status, work_log, created_at, updated_at)
               VALUES (1,'draft','2026-12-01 09:00','2026-12-01 10:00','task','completed','{"elapsed_seconds":120}',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)"""
        )
    bootstrap.initialize_database()
    bootstrap.initialize_database()
    with workspace.connect() as connection:
        assert connection.execute(text("SELECT estimated_hours, remaining_minutes, defer_until FROM tasks")).one() == (2.5, None, None)
        assert connection.execute(text("SELECT remaining_minutes, defer_until FROM subtasks")).all() == []
        assert connection.execute(text("SELECT work_log FROM events")).scalar() == '{"elapsed_seconds":120}'


def test_separate_ai_store_keeps_credentials_out_of_workspace(monkeypatch):
    from app.db import bootstrap
    from app.services.workspace_sync_service import WorkspaceSyncService

    workspace = create_engine("sqlite://")
    models = create_engine("sqlite://")
    sessions = sessionmaker(bind=workspace, binds={AIConfigDB: models})
    monkeypatch.setattr(bootstrap, "engine", workspace)
    monkeypatch.setattr(bootstrap, "local_ai_engine", models)
    monkeypatch.setattr(bootstrap, "SessionLocal", sessions)
    monkeypatch.setattr(bootstrap.settings, "openai_api_key", "offline-only")
    bootstrap.initialize_database()
    with sessions() as db:
        assert resolve_llm_config(db).api_key == "offline-only"
        assert db.execute(text("select count(*) from ai_configs")).scalar() == 0
        assert WorkspaceSyncService(db).get_sync_summary(1).revision
        db.query(AIConfigDB).update({"api_key": "changed-locally"})
        db.commit()
    bootstrap.initialize_database()
    with sessions() as db:
        assert resolve_llm_config(db).api_key == "changed-locally"
        assert db.execute(text("select count(*) from ai_configs")).scalar() == 0


def test_resolve_llm_config_priority_and_mock_safety(monkeypatch):
    monkeypatch.setattr("app.services.llm_config_resolver.settings.openai_api_key", "sk-env")
    monkeypatch.setattr("app.services.llm_config_resolver.settings.openai_api_base_url", "https://env.example/v1")
    monkeypatch.setattr("app.services.llm_config_resolver.settings.openai_model", "env-model")

    # 1. Mock Session 不应误把 MagicMock 属性当成密钥
    mock_db = MagicMock()
    env_resolved = resolve_llm_config(mock_db, user_id=1)
    assert env_resolved.source == "env"
    assert env_resolved.api_key == "sk-env"
    assert env_resolved.model_name == "env-model"

    # 2. 真实 DB 存在激活配置时优先于 .env
    _, db = _make_in_memory_session()
    ensure_default_user(db)
    db.add(
        AIConfigDB(
            user_id=1,
            provider="custom",
            model_name="db-model",
            api_key="sk-db-active",
            api_base_url="https://db.example/v1/chat/completions",
            timeout=45,
            temperature=0.3,
            max_tokens=4096,
            is_active=True,
        )
    )
    db.commit()

    db_resolved = resolve_llm_config(db, user_id=1)
    assert db_resolved.source == "db_active"
    assert db_resolved.api_key == "sk-db-active"
    assert db_resolved.api_base_url == "https://db.example/v1"
    assert db_resolved.model_name == "db-model"

    # 3. 显式 Key 优先级最高
    explicit_resolved = resolve_llm_config(db, user_id=1, explicit_api_key="sk-explicit")
    assert explicit_resolved.source == "explicit"
    assert explicit_resolved.api_key == "sk-explicit"
    db.close()


def test_schedule_service_decompose_uses_active_db_ai_config(monkeypatch):
    _, db = _make_in_memory_session()
    ensure_default_user(db)
    db.add(
        AIConfigDB(
            user_id=1,
            provider="openai",
            model_name="schedule-custom-model",
            api_key="sk-schedule-db-key",
            api_base_url="https://schedule.example/v1",
            timeout=60,
            is_active=True,
        )
    )
    db.commit()

    monkeypatch.setattr("app.services.llm_config_resolver.settings.openai_api_key", "")

    mock_client = MagicMock()
    mock_client.chat.completions.create.return_value = SimpleNamespace(
        choices=[
            SimpleNamespace(
                message=SimpleNamespace(
                    content='{"subtasks":[{"title":"步骤一","description":"完成步骤一","estimated_duration_minutes":30}]}'
                )
            )
        ]
    )
    factory_spy = MagicMock(return_value=mock_client)
    monkeypatch.setattr("app.services.schedule_service.get_shared_openai_client", factory_spy)

    service = ScheduleService(db_session=db)
    subtasks = service.decompose_task("大任务", "任务说明", user_id=1)

    assert len(subtasks) == 1
    assert subtasks[0]["title"] == "步骤一"
    factory_spy.assert_called_once_with(
        api_key="sk-schedule-db-key",
        base_url="https://schedule.example/v1",
        timeout=60,
    )
    call_kwargs = mock_client.chat.completions.create.call_args.kwargs
    assert call_kwargs["model"] == "schedule-custom-model"
    db.close()


def test_get_current_user_id_defaults_to_local_user_1():
    @app.get("/__test_local_user_dep")
    def _dummy_endpoint(user_id: int = Depends(get_current_user_id)):
        return {"user_id": user_id}

    client = TestClient(app)
    try:
        resp_default = client.get("/__test_local_user_dep")
        assert resp_default.status_code == 200
        assert resp_default.json() == {"user_id": 1}

        resp_explicit = client.get("/__test_local_user_dep", headers={"X-User-Id": "7"})
        assert resp_explicit.status_code == 200
        assert resp_explicit.json() == {"user_id": 7}

        resp_invalid = client.get("/__test_local_user_dep", headers={"X-User-Id": "0"})
        assert resp_invalid.status_code == 401
    finally:
        app.router.routes = [r for r in app.router.routes if getattr(r, "path", None) != "/__test_local_user_dep"]


def test_plan_service_handles_zero_hours_and_none_estimates():
    db = MagicMock()
    service = PlanService(db)
    service.project_repo = MagicMock()
    service.project_repo.get_by_user.return_value = [
        SimpleNamespace(
            status=ProjectStatus.IN_PROGRESS,
            priority=Priority.HIGH,
            end_date=None,
            tasks=[SimpleNamespace(status=TaskStatus.PENDING, estimated_hours=None)],
        )
    ]

    overload = service.calculate_overload_index(user_id=1, avg_daily_available_hours=0)
    score = service.calculate_daily_criticality_score(
        service.project_repo.get_by_user.return_value[0],
        {"importance": 0.6, "urgency": 0.4},
    )

    assert overload == 0.0
    assert score == pytest.approx(1.8)


def test_sqlite_pragma_enables_foreign_keys():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    raw_conn = engine.raw_connection()
    _configure_sqlite_connection(raw_conn, None)
    fk_value = raw_conn.execute("PRAGMA foreign_keys").fetchone()[0]
    raw_conn.close()
    assert fk_value == 1
