from pathlib import Path

from sqlalchemy import create_engine, event
from sqlalchemy.engine import URL
from sqlalchemy.orm import sessionmaker

from app.config import BACKEND_DIR, settings
from app.db.models import AIConfigDB

# 数据库配置
DATABASE_URL = settings.database_url
IS_SQLITE = DATABASE_URL.startswith("sqlite")

engine_kwargs = {}
if IS_SQLITE:
    engine_kwargs["connect_args"] = {"check_same_thread": False}
else:
    engine_kwargs["pool_size"] = settings.db_pool_size
    engine_kwargs["max_overflow"] = settings.db_max_overflow
    engine_kwargs["pool_timeout"] = settings.db_pool_timeout
    engine_kwargs["pool_pre_ping"] = True
    engine_kwargs["pool_recycle"] = 300

engine = create_engine(DATABASE_URL, **engine_kwargs)

def _configure_sqlite_connection(dbapi_connection, _connection_record):
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA foreign_keys=ON")
    cursor.execute("PRAGMA journal_mode=WAL")
    cursor.close()


local_ai_engine = None
if IS_SQLITE:
    event.listen(engine, "connect", _configure_sqlite_connection)
elif settings.local_ai_config_path:
    # Keep model credentials and subsequent settings edits on this machine.
    path = (BACKEND_DIR / Path(settings.local_ai_config_path)).resolve()
    path.parent.mkdir(parents=True, exist_ok=True)
    local_ai_engine = create_engine(URL.create("sqlite", database=str(path)))
    event.listen(local_ai_engine, "connect", _configure_sqlite_connection)

SessionLocal = sessionmaker(
    autocommit=False, autoflush=False, bind=engine,
    binds={AIConfigDB: local_ai_engine} if local_ai_engine is not None else None,
)

def get_db():
    """
    获取数据库会话。
    每次请求结束后都会关闭会话。
    """
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

