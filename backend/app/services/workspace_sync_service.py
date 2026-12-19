import hashlib
from datetime import datetime
from typing import Any, List, Optional

from sqlalchemy import Text, cast, func, literal_column, or_, select
from sqlalchemy.dialects.postgresql import aggregate_order_by, insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from app.db.models import (
    AIConfigDB, AIPromptConfigDB, EventDB, HabitDB, InspirationFragmentDB,
    ProjectDB, ProjectPhaseDB, SubtaskDB, TaskDB, TaskDependencyDB,
    UserPersonaDB, UserPreferencesDB, UserPreferencesV2DB, WorkspaceSyncStateDB,
)
from app.db.models.projectdb import TaskLaunchLinkDB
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
        # A phone RPC and FastAPI can write different wall-clock times. MAX(updated_at)
        # alone misses edits to older rows and changes to tables without timestamps.
        projects = select(ProjectDB.id).where(ProjectDB.user_id == user_id)
        tasks = select(TaskDB.id).where(TaskDB.project_id.in_(projects))
        scopes = {
            model: model.user_id == user_id for model in (
                ProjectDB, EventDB, WorkspaceSyncStateDB, InspirationFragmentDB, HabitDB,
                UserPreferencesDB, UserPreferencesV2DB, UserPersonaDB, AIPromptConfigDB,
            )
        }
        if self.db.get_bind(mapper=AIConfigDB) is self.db.get_bind():
            scopes[AIConfigDB] = AIConfigDB.user_id == user_id
        scopes.update({
            ProjectPhaseDB: ProjectPhaseDB.project_id.in_(projects),
            TaskDB: TaskDB.project_id.in_(projects),
            SubtaskDB: SubtaskDB.task_id.in_(tasks),
            TaskLaunchLinkDB: TaskLaunchLinkDB.task_id.in_(tasks),
            TaskDependencyDB: TaskDependencyDB.id.in_(tasks),
        })

        def signature(model, scope):
            table = model.__table__
            keys = list(table.primary_key)
            if self.db.get_bind().dialect.name == "postgresql":
                # xmin changes on every committed row replacement, including direct RPC
                # writes. Keep the aggregate in PostgreSQL and return only the digest.
                version = func.json_build_array(*keys, literal_column("xmin::text"))
                ordered = func.json_agg(aggregate_order_by(version, *keys))
                return select(func.md5(cast(ordered, Text))).where(scope).scalar_subquery()

            # SQLite uses second-resolution server timestamps for preferences.
            fields = list(table.columns) if "updated_at" not in table.c or model is UserPreferencesV2DB else [
                *keys, table.c.updated_at,
            ]
            rows = select(func.json_array(*fields).label("v")).where(scope).order_by(*keys).subquery()
            return select(func.group_concat(rows.c.v)).scalar_subquery()

        # Read all fingerprints and the four public timestamps in one round trip.
        timestamps = [
            select(func.max(model.updated_at)).where(scopes[model]).scalar_subquery()
            for model in (ProjectDB, TaskDB, EventDB, WorkspaceSyncStateDB)
        ]
        proj_updated, task_updated, event_updated, state_updated, *parts = self.db.execute(
            select(*timestamps, *(signature(model, scope) for model, scope in scopes.items()))
        ).one()
        fingerprint = repr(parts)
        revision = hashlib.sha1(fingerprint.encode("utf-8")).hexdigest()[:16]

        return SyncSummaryResponse(
            revision=revision,
            projects_updated_at=proj_updated,
            tasks_updated_at=task_updated,
            events_updated_at=event_updated,
            states_updated_at=state_updated,
            server_time=datetime.now(),
        )
