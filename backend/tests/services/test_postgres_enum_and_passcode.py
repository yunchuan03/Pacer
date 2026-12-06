from datetime import datetime

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.dialects import postgresql
from sqlalchemy.orm import sessionmaker
from sqlalchemy.schema import CreateTable

from app.config import DEFAULT_SQLITE_PATH, normalize_database_url
from app.db.bootstrap import ensure_default_user, normalize_legacy_enum_values
from app.db.models import Base, EventDB, ProjectDB, ProjectPhaseDB, SubtaskDB, TaskDB
from app.main import app
from app.models.common import EventStatus, Priority, ProjectStatus, ProjectType, SourceType


def test_all_enum_columns_compile_without_native_postgres_enum():
    pg_dialect = postgresql.dialect()
    checked_columns = [
        ProjectDB.__table__.c.priority,
        ProjectDB.__table__.c.status,
        ProjectDB.__table__.c.type,
        ProjectPhaseDB.__table__.c.status,
        TaskDB.__table__.c.status,
        SubtaskDB.__table__.c.status,
        EventDB.__table__.c.source_type,
        EventDB.__table__.c.status,
    ]

    for col in checked_columns:
        assert getattr(col.type, "native_enum", True) is False, f"{col} must disable native_enum"

    for table in (
        ProjectDB.__table__,
        ProjectPhaseDB.__table__,
        TaskDB.__table__,
        SubtaskDB.__table__,
        EventDB.__table__,
    ):
        ddl = str(CreateTable(table).compile(dialect=pg_dialect))
        assert "CREATE TYPE" not in ddl
        assert "VARCHAR(32)" in ddl


def test_normalize_database_url_converts_legacy_postgres_scheme():
    url = "postgres://postgres.abc:secret@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres?sslmode=require"
    assert normalize_database_url(url).startswith("postgresql://postgres.abc:secret@")


def test_blank_database_url_uses_local_sqlite():
    assert normalize_database_url(" ") == f"sqlite:///{DEFAULT_SQLITE_PATH.as_posix()}"


def test_legacy_uppercase_sqlite_enum_rows_normalize_and_load_cleanly():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    db = SessionLocal()
    try:
        ensure_default_user(db)
        now_str = datetime.now().isoformat(sep=" ")
        db.execute(
            text(
                "INSERT INTO projects (user_id, name, priority, status, type, created_at, updated_at) "
                "VALUES (1, 'Legacy Project', 'HIGH', 'IN_PROGRESS', 'LEARNING', :now, :now)"
            ),
            {"now": now_str},
        )
        db.execute(
            text(
                "INSERT INTO events (user_id, source_type, title, start_time, end_time, status, created_at, updated_at) "
                "VALUES (1, 'CUSTOM', 'Legacy Event', :now, :now, 'PENDING', :now, :now)"
            ),
            {"now": now_str},
        )
        db.commit()

        normalize_legacy_enum_values(db)

        project = db.query(ProjectDB).first()
        event = db.query(EventDB).first()
        assert project.priority == Priority.HIGH
        assert project.status == ProjectStatus.IN_PROGRESS
        assert project.type == ProjectType.LEARNING
        assert event.source_type == SourceType.CUSTOM
        assert event.status == EventStatus.PENDING
    finally:
        db.close()


def test_passcode_middleware_disabled_by_default(monkeypatch):
    monkeypatch.setattr("app.config.settings.access_passcode", None)
    client = TestClient(app)

    status_resp = client.get("/auth/passcode/status")
    assert status_resp.status_code == 200
    assert status_resp.json() == {"enabled": False}

    root_resp = client.get("/")
    assert root_resp.status_code == 200


def test_passcode_middleware_enforces_header_and_exempts_auth_endpoints(monkeypatch):
    monkeypatch.setattr("app.config.settings.access_passcode", "my-secret-pass-2026")
    client = TestClient(app)

    # 1. 白名单端点始终可访问
    status_resp = client.get("/auth/passcode/status")
    assert status_resp.status_code == 200
    assert status_resp.json() == {"enabled": True}

    health_resp = client.get("/health")
    assert health_resp.status_code == 200
    assert health_resp.json()["passcode_enabled"] is True

    # 2. 无口令或错误口令访问业务路由被拦截（返回 401 + PASSCODE_REQUIRED + CORS 头）
    denied = client.get("/projects/", headers={"Origin": "http://localhost:3000"})
    assert denied.status_code == 401
    assert denied.json()["code"] == "PASSCODE_REQUIRED"
    assert denied.headers.get("access-control-allow-origin") == "http://localhost:3000"

    wrong = client.get("/projects/", headers={"X-Access-Passcode": "wrong-pass"})
    assert wrong.status_code == 401

    # 3. 校验端点测试
    verify_bad = client.post("/auth/passcode/verify", json={"passcode": "wrong"})
    assert verify_bad.status_code == 401

    verify_ok = client.post("/auth/passcode/verify", json={"passcode": "my-secret-pass-2026"})
    assert verify_ok.status_code == 200
    assert verify_ok.json() == {"enabled": True, "valid": True}

    # 4. 正确口令（X-Access-Passcode 或 Bearer）放行（即使路由本身依赖 DB，至少不再被中间件 401 拦住）
    allowed_header = client.get("/ai_project/status", headers={"X-Access-Passcode": "my-secret-pass-2026"})
    assert allowed_header.status_code == 200

    allowed_bearer = client.get(
        "/ai_project/status",
        headers={"Authorization": "Bearer my-secret-pass-2026"},
    )
    assert allowed_bearer.status_code == 200
