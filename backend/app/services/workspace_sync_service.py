import hashlib
from datetime import datetime
from typing import Any, List, Optional

from sqlalchemy import func, or_
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from app.db.models.inspiration_db import InspirationFragmentDB
from app.db.models.projectdb import ProjectDB, TaskDB
from app.db.models.scheduledb import EventDB
from app.db.models.workspace_sync_db import WorkspaceSyncStateDB
from app.models.workspace_sync import (
    SyncSummaryResponse,
    WorkspaceStateItem,
    WorkspaceStateListResponse,
)

MAX_STATE_KEY_LENGTH = 128


def normalize_state_key(raw_key: str) -> str:
    key = (raw_key or "").strip().strip("/")
    if not key:
        raise ValueError("state_key 不能为空")
    if len(key) > MAX_STATE_KEY_LENGTH:
        raise ValueError(f"state_key 长度不能超过 {MAX_STATE_KEY_LENGTH} 个字符")
    return key


class WorkspaceSyncService:
    """跨端工作区同步服务：负责草稿/对话状态持久化与轻量变更指纹计算。"""

    def __init__(self, db: Session):
        self.db = db

    def list_states(self, user_id: int, prefix: Optional[str] = None) -> WorkspaceStateListResponse:
        query = self.db.query(WorkspaceSyncStateDB).filter(WorkspaceSyncStateDB.user_id == user_id)
        normalized_prefix = (prefix or "").strip()
        if normalized_prefix:
            query = query.filter(WorkspaceSyncStateDB.state_key.like(f"{normalized_prefix}%"))
        rows = query.order_by(WorkspaceSyncStateDB.updated_at.desc()).all()
        return WorkspaceStateListResponse(
            items=[WorkspaceStateItem.model_validate(row) for row in rows],
            server_time=datetime.now(),
        )

    def get_state(self, user_id: int, state_key: str) -> Optional[WorkspaceStateItem]:
        key = normalize_state_key(state_key)
        row = (
            self.db.query(WorkspaceSyncStateDB)
            .filter(
                WorkspaceSyncStateDB.user_id == user_id,
                WorkspaceSyncStateDB.state_key == key,
            )
            .first()
        )
        if not row:
            return None
        return WorkspaceStateItem.model_validate(row)

    def upsert_state(
        self,
        user_id: int,
        state_key: str,
        payload: Any,
        client_updated_at: Optional[int] = None,
    ) -> WorkspaceStateItem:
        key = normalize_state_key(state_key)
        now = datetime.now()
        table = WorkspaceSyncStateDB.__table__
        insert = postgres_insert if self.db.get_bind().dialect.name == "postgresql" else sqlite_insert
        statement = insert(table).values(
            user_id=user_id,
            state_key=key,
            payload=payload,
            client_updated_at=client_updated_at,
            created_at=now,
            updated_at=now,
        )
        self.db.execute(statement.on_conflict_do_update(
            index_elements=[table.c.user_id, table.c.state_key],
            set_={
                "payload": statement.excluded.payload,
                "client_updated_at": func.coalesce(
                    statement.excluded.client_updated_at, table.c.client_updated_at
                ),
                "updated_at": statement.excluded.updated_at,
            },
            where=or_(
                statement.excluded.client_updated_at.is_(None),
                table.c.client_updated_at.is_(None),
                statement.excluded.client_updated_at > table.c.client_updated_at,
            ),
        ))
        self.db.commit()
        return self.get_state(user_id, key)

    def delete_state(self, user_id: int, state_key: str) -> bool:
        key = normalize_state_key(state_key)
        deleted = (
            self.db.query(WorkspaceSyncStateDB)
            .filter(
                WorkspaceSyncStateDB.user_id == user_id,
                WorkspaceSyncStateDB.state_key == key,
            )
            .delete(synchronize_session=False)
        )
        self.db.commit()
        return deleted > 0

    def delete_states_batch(self, user_id: int, keys: List[str]) -> int:
        normalized_keys: List[str] = []
        for raw_key in keys or []:
            try:
                normalized_keys.append(normalize_state_key(raw_key))
            except ValueError:
                continue
        if not normalized_keys:
            return 0
        deleted = (
            self.db.query(WorkspaceSyncStateDB)
            .filter(
                WorkspaceSyncStateDB.user_id == user_id,
                WorkspaceSyncStateDB.state_key.in_(normalized_keys),
            )
            .delete(synchronize_session=False)
        )
        self.db.commit()
        return int(deleted or 0)

    def get_sync_summary(self, user_id: int) -> SyncSummaryResponse:
        proj_count, proj_updated = (
            self.db.query(func.count(ProjectDB.id), func.max(ProjectDB.updated_at))
            .filter(ProjectDB.user_id == user_id)
            .first()
            or (0, None)
        )
        task_count, task_updated = (
            self.db.query(func.count(TaskDB.id), func.max(TaskDB.updated_at))
            .join(ProjectDB, TaskDB.project_id == ProjectDB.id)
            .filter(ProjectDB.user_id == user_id)
            .first()
            or (0, None)
        )
        event_count, event_updated = (
            self.db.query(func.count(EventDB.id), func.max(EventDB.updated_at))
            .filter(EventDB.user_id == user_id)
            .first()
            or (0, None)
        )
        state_count, state_updated = (
            self.db.query(
                func.count(WorkspaceSyncStateDB.id),
                func.max(WorkspaceSyncStateDB.updated_at),
            )
            .filter(WorkspaceSyncStateDB.user_id == user_id)
            .first()
            or (0, None)
        )

        fragment_count, fragment_updated = (
            self.db.query(func.count(InspirationFragmentDB.id), func.max(InspirationFragmentDB.updated_at))
            .filter(InspirationFragmentDB.user_id == user_id)
            .first()
            or (0, None)
        )

        def _fmt(dt: Optional[datetime]) -> str:
            return dt.isoformat() if dt else ""

        fingerprint = "|".join(
            [
                f"p:{proj_count}:{_fmt(proj_updated)}",
                f"t:{task_count}:{_fmt(task_updated)}",
                f"e:{event_count}:{_fmt(event_updated)}",
                f"s:{state_count}:{_fmt(state_updated)}",
                f"i:{fragment_count}:{_fmt(fragment_updated)}",
            ]
        )
        revision = hashlib.sha1(fingerprint.encode("utf-8")).hexdigest()[:16]

        return SyncSummaryResponse(
            revision=revision,
            projects_updated_at=proj_updated,
            tasks_updated_at=task_updated,
            events_updated_at=event_updated,
            states_updated_at=state_updated,
            server_time=datetime.now(),
        )
