from datetime import datetime
from typing import Optional

from sqlalchemy import inspect, text
from sqlalchemy.orm import Session
from sqlalchemy.schema import CreateIndex

from app.config import settings
from app.db.models import AIConfigDB, Base, UserDB
from app.db.models.projectdb import task_progress_index
from app.db.session import SessionLocal, engine, local_ai_engine
from app.services.llm_client_factory import normalize_openai_base_url

DEFAULT_LOCAL_USER_ID = 1
DEFAULT_LOCAL_USERNAME = "default_user"
DEFAULT_LOCAL_EMAIL = "user@example.com"


def _sync_postgres_user_sequence(session: Session) -> None:
    bind = session.get_bind()
    if bind is None or bind.dialect.name != "postgresql":
        return
    session.execute(
        text(
            "SELECT setval(pg_get_serial_sequence('users', 'id'), "
            "COALESCE((SELECT MAX(id) FROM users), 1), true)"
        )
    )


def normalize_legacy_enum_values(db: Optional[Session] = None) -> None:
    """
    将历史 SQLite 数据库中以大写枚举名保存的列值（如 MEDIUM / IN_PROGRESS / TASK）
    幂等归一化为规范小写值，确保与 portable_enum（SQLite & PostgreSQL）完全兼容。
    """
    owns_session = db is None
    session = db or SessionLocal()
    try:
        session.execute(
            text(
                "UPDATE projects "
                "SET priority = LOWER(priority), status = LOWER(status), type = LOWER(type) "
                "WHERE priority != LOWER(priority) OR status != LOWER(status) OR type != LOWER(type)"
            )
        )
        session.execute(
            text(
                "UPDATE events "
                "SET source_type = LOWER(source_type), status = LOWER(status) "
                "WHERE source_type != LOWER(source_type) OR status != LOWER(status)"
            )
        )
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        if owns_session:
            session.close()


def ensure_default_user(db: Optional[Session] = None) -> UserDB:
    """确保本地单用户默认账号（ID=1）存在，避免开箱首次请求出现用户不存在错误。"""
    owns_session = db is None
    session = db or SessionLocal()
    try:
        existing_user = session.query(UserDB).filter(UserDB.id == DEFAULT_LOCAL_USER_ID).first()
        if existing_user:
            return existing_user

        default_user = UserDB(
            id=DEFAULT_LOCAL_USER_ID,
            username=DEFAULT_LOCAL_USERNAME,
            email=DEFAULT_LOCAL_EMAIL,
            created_at=datetime.now(),
        )
        session.add(default_user)
        session.flush()
        _sync_postgres_user_sequence(session)
        session.commit()
        session.refresh(default_user)
        return default_user
    except Exception:
        session.rollback()
        raise
    finally:
        if owns_session:
            session.close()


def ensure_default_ai_config(
    db: Optional[Session] = None,
    user_id: int = DEFAULT_LOCAL_USER_ID,
) -> Optional[AIConfigDB]:
    """当本地数据库尚无任何 AI 配置且环境变量已提供 Key 时，自动初始化一条默认激活配置。"""
    env_api_key = (settings.openai_api_key or "").strip()
    if not env_api_key:
        return None

    owns_session = db is None
    session = db or SessionLocal()
    try:
        has_any_config = (
            session.query(AIConfigDB.id).filter(AIConfigDB.user_id == user_id).first() is not None
        )
        if has_any_config:
            return None

        raw_base_url = (settings.openai_api_base_url or "").strip()
        normalized_base_url = normalize_openai_base_url(raw_base_url) or raw_base_url or None
        default_config = AIConfigDB(
            user_id=user_id,
            provider=(settings.ai_provider or "openai").lower(),
            model_name=settings.openai_model,
            api_key=env_api_key,
            api_base_url=normalized_base_url,
            max_tokens=settings.openai_max_tokens,
            temperature=settings.openai_temperature,
            timeout=settings.ai_request_timeout,
            extra_params={},
            is_active=True,
            is_tested=False,
        )
        session.add(default_config)
        session.commit()
        session.refresh(default_config)
        return default_config
    except Exception:
        session.rollback()
        raise
    finally:
        if owns_session:
            session.close()


def initialize_database() -> None:
    """应用启动自举：建表、迁移旧枚举值并初始化默认单用户与默认 AI 配置。"""
    if local_ai_engine is not None:
        Base.metadata.create_all(local_ai_engine, tables=[UserDB.__table__, AIConfigDB.__table__])
        with Session(local_ai_engine) as local:
            ensure_default_user(local)
    with engine.begin() as connection:
        if connection.dialect.name == "postgresql":
            # Avoid a network round trip and a table lock per model on every cloud startup.
            connection.execute(text("SELECT pg_advisory_xact_lock(21232001, 0)"))
            existing = dict(connection.execute(text(
                "SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = current_schema()"
            )).all())
            tables = Base.metadata.sorted_tables
            missing = [table for table in tables if table.name not in existing]
            if missing:
                Base.metadata.create_all(bind=connection, tables=missing, checkfirst=False)
            if "events" in existing:
                connection.exec_driver_sql("ALTER TABLE events ADD COLUMN IF NOT EXISTS work_log JSON")
            for table in ("tasks", "subtasks"):
                if table in existing:
                    connection.exec_driver_sql(
                        f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS remaining_minutes INTEGER, "
                        "ADD COLUMN IF NOT EXISTS defer_until TIMESTAMP"
                    )
            format_table = connection.dialect.identifier_preparer.format_table
            for table in tables:
                if not existing.get(table.name):
                    connection.exec_driver_sql(f"ALTER TABLE {format_table(table)} ENABLE ROW LEVEL SECURITY")
        else:
            Base.metadata.create_all(bind=connection)
            if "work_log" not in {column["name"] for column in inspect(connection).get_columns("events")}:
                connection.exec_driver_sql("ALTER TABLE events ADD COLUMN work_log JSON")
            for table in ("tasks", "subtasks"):
                columns = {column["name"] for column in inspect(connection).get_columns(table)}
                if "remaining_minutes" not in columns:
                    connection.exec_driver_sql(f"ALTER TABLE {table} ADD COLUMN remaining_minutes INTEGER")
                if "defer_until" not in columns:
                    connection.exec_driver_sql(f"ALTER TABLE {table} ADD COLUMN defer_until DATETIME")
        connection.execute(CreateIndex(task_progress_index, if_not_exists=True))
    db = SessionLocal()
    try:
        normalize_legacy_enum_values(db)
        user = ensure_default_user(db)
        if engine.dialect.name == "sqlite" or local_ai_engine is not None or settings.seed_postgres_ai_config:
            ensure_default_ai_config(db, user_id=user.id)
    finally:
        db.close()
