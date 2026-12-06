from datetime import datetime

from sqlalchemy import BigInteger, Column, DateTime, ForeignKey, Integer, JSON, String, UniqueConstraint

from .base import Base


class WorkspaceSyncStateDB(Base):
    """跨端同步的工作区中间态（AI 对话快照、输入框草稿、未提交表单草稿）。

    设计要点：
    - 仅使用 SQLite / PostgreSQL 通用字段类型（Integer / BigInteger / String / JSON / DateTime）；
    - 以 `(user_id, state_key)` 联合唯一，支持幂等 Upsert 与基于 `client_updated_at` 的防乱序保护；
    - 与业务实体表（projects / tasks / events）解耦，独立演进。
    """

    __tablename__ = "workspace_sync_states"
    __table_args__ = (
        UniqueConstraint("user_id", "state_key", name="uq_workspace_sync_user_key"),
    )

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(
        Integer,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    state_key = Column(String(128), nullable=False, index=True)
    payload = Column(JSON, nullable=True)
    client_updated_at = Column(BigInteger, nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.now)
    updated_at = Column(DateTime, nullable=False, default=datetime.now, onupdate=datetime.now)
