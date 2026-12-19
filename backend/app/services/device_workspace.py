from datetime import date, datetime, time
from decimal import Decimal
import hashlib
import json
import math
from typing import Any, Literal

from fastapi.encoders import jsonable_encoder
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import Boolean, Date, DateTime, Enum, Float, Integer, Numeric, String, Time, select
from sqlalchemy.exc import IntegrityError, StatementError
from sqlalchemy.orm import Session

from app.db.models import EventDB, HabitDB, InspirationFragmentDB, ProjectDB, ProjectPhaseDB, SubtaskDB, TaskDB, UserPreferencesV2DB
from app.db.models.projectdb import TaskLaunchLinkDB
from app.models.task_launch import TaskLaunchLink


Table = Literal["projects", "phases", "tasks", "subtasks", "events", "habits", "inspirations", "preferences"]
# Source records must exist before their events, including habit occurrences.
MODELS = {
    "projects": ProjectDB, "phases": ProjectPhaseDB, "tasks": TaskDB, "subtasks": SubtaskDB,
    "habits": HabitDB, "events": EventDB, "inspirations": InspirationFragmentDB,
    "preferences": UserPreferencesV2DB,
}
ORDER = {name: index for index, name in enumerate(MODELS)}


class DeviceChange(BaseModel):
    table: Table
    id: int = Field(ge=1, le=2_147_483_647)
    value: dict[str, Any] | None = None
    version: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")


class DeviceChanges(BaseModel):
    changes: list[DeviceChange] = Field(default_factory=list, max_length=250)


def _query(model, user_id: int):
    projects = select(ProjectDB.id).where(ProjectDB.user_id == user_id)
    if model in (ProjectPhaseDB, TaskDB):
        return select(model).where(model.project_id.in_(projects))
    if model is SubtaskDB:
        return select(model).where(model.task_id.in_(select(TaskDB.id).where(TaskDB.project_id.in_(projects))))
    return select(model).where(model.user_id == user_id)


def _record(table: str, instance) -> dict:
    values = {column.name: getattr(instance, column.name) for column in instance.__table__.columns}
    if table == "preferences":
        values["id"] = 1
    if table == "tasks":
        values["launch_link"] = (
            {"url": instance.launch_link.url, "fallback_url": instance.launch_link.fallback_url}
            if instance.launch_link else None
        )
    value = jsonable_encoder(values)
    # An upgrade alone must not make outstanding edits from older devices stale.
    version_fields = value
    if table in ("tasks", "subtasks") and value["remaining_minutes"] is None and value["defer_until"] is None:
        version_fields = {k: v for k, v in value.items() if k not in ("remaining_minutes", "defer_until")}
    encoded = json.dumps(version_fields, sort_keys=True, ensure_ascii=False).encode()
    return {"value": value, "version": hashlib.sha256(encoded).hexdigest()}


def _field_value(column, value):
    if value is None:
        return None
    if isinstance(column.type, DateTime):
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if not column.type.timezone and parsed.tzinfo is not None:
            parsed = parsed.astimezone().replace(tzinfo=None)
        return parsed
    if isinstance(column.type, Date):
        return date.fromisoformat(value)
    if isinstance(column.type, Time):
        return time.fromisoformat(value)
    if isinstance(column.type, Enum):
        return column.type.enum_class(value)
    if isinstance(column.type, Float):
        number = float(value)
        if not math.isfinite(number):
            raise ValueError("数值无效")
        return number
    if isinstance(column.type, Numeric):
        number = Decimal(str(value))
        if not number.is_finite():
            raise ValueError("数值无效")
        return number
    if isinstance(column.type, Boolean) and not isinstance(value, bool):
        raise ValueError("布尔值无效")
    if isinstance(column.type, Integer) and (type(value) is not int or not (-2**31 <= value < 2**31)):
        raise ValueError("整数无效")
    if isinstance(column.type, String):
        if not isinstance(value, str) or len(value) > (column.type.length or 100_000) or "\x00" in value:
            raise ValueError("文本无效")
    return value


def _owned(db: Session, model, row_id, user_id: int):
    if row_id is None:
        return None
    return db.scalar(_query(model, user_id).where(model.id == row_id))


def _check_relations(db: Session, table: str, values: dict, user_id: int) -> None:
    if table in ("phases", "tasks"):
        project = _owned(db, ProjectDB, values.get("project_id"), user_id)
        if project is None:
            raise ValueError("项目不存在")
        if values.get("phase_id") is not None:
            phase = _owned(db, ProjectPhaseDB, values["phase_id"], user_id)
            if phase is None or phase.project_id != project.id:
                raise ValueError("任务阶段不属于此项目")
    if table == "subtasks" and _owned(db, TaskDB, values.get("task_id"), user_id) is None:
        raise ValueError("任务不存在")
    if table == "events" and values.get("source_id") is not None:
        source = {"task": TaskDB, "subtask": SubtaskDB, "habit": HabitDB}.get(values.get("source_type"))
        if source is not None and _owned(db, source, values["source_id"], user_id) is None:
            raise ValueError("日程关联的事项不存在")


def _apply(db: Session, user_id: int, change: DeviceChange) -> bool:
    model = MODELS[change.table]
    stmt = _query(model, user_id)
    if change.table != "preferences":
        stmt = stmt.where(model.id == change.id)
    instance = db.scalar(stmt.with_for_update())
    previous = _record(change.table, instance) if instance else None
    if change.value is None and instance is None:
        return True
    current_version = previous["version"] if previous else None
    raw = change.value or {}
    values = {
        column.name: _field_value(column, raw[column.name])
        for column in model.__table__.columns
        if column.name in raw and column.name not in {"id", "user_id", "created_at", "updated_at"}
    }
    link = TaskLaunchLink.model_validate(raw["launch_link"]) if raw.get("launch_link") else None
    if current_version != change.version:
        if not previous or change.value is None:
            return False
        canonical = previous["value"]
        same = all(_field_value(model.__table__.columns[name], canonical[name]) == value
                   for name, value in values.items())
        return same and ("launch_link" not in raw or canonical.get("launch_link") == raw["launch_link"])
    if change.value is None:
        # Children are submitted first. Any remaining ones were added elsewhere
        # or failed their own version check and must survive a parent deletion.
        child_queries = {
            "projects": [(TaskDB, TaskDB.project_id), (ProjectPhaseDB, ProjectPhaseDB.project_id)],
            "phases": [(TaskDB, TaskDB.phase_id)],
            "tasks": [(SubtaskDB, SubtaskDB.task_id)],
        }
        for child, parent_id in child_queries.get(change.table, ()):
            if db.scalar(select(child.id).where(parent_id == change.id).limit(1)) is not None:
                return False
        db.delete(instance)
        return True

    relations = {**(previous["value"] if previous else {}), **values}
    _check_relations(db, change.table, relations, user_id)
    if instance is None:
        instance = model(**({"id": change.id} if change.table != "preferences" else {}))
        if hasattr(model, "user_id"):
            instance.user_id = user_id
        if raw.get("created_at") and "created_at" in model.__table__.columns:
            instance.created_at = _field_value(model.__table__.columns["created_at"], raw["created_at"])
        db.add(instance)
    for name, value in values.items():
        setattr(instance, name, value)
    if change.table == "tasks" and "launch_link" in raw:
        if link and link.url:
            if instance.launch_link is None:
                instance.launch_link = TaskLaunchLinkDB(url=link.url, fallback_url=link.fallback_url)
            else:
                instance.launch_link.url = link.url
                instance.launch_link.fallback_url = link.fallback_url
        else:
            instance.launch_link = None
    return True


def read_device_records(db: Session, user_id: int) -> dict:
    return {
        name: [_record(name, row) for row in db.scalars(_query(model, user_id)).all()]
        for name, model in MODELS.items()
    }


def synchronize_device_workspace(db: Session, user_id: int, changes: list[DeviceChange]) -> dict:
    accepted = []
    conflicts = []
    # Insert parents before children. Apply removals in reverse dependency order.
    changes = sorted(changes, key=lambda item: (item.value is None, ORDER[item.table] * (-1 if item.value is None else 1)))
    for change in changes:
        key = f"{change.table}/{change.id}"
        try:
            with db.begin_nested():
                applied = _apply(db, user_id, change)
        except (IntegrityError, StatementError, ValidationError, ValueError, TypeError, ArithmeticError, AttributeError):
            applied = False
        (accepted if applied else conflicts).append(key)
    db.commit()
    return {"records": read_device_records(db, user_id), "accepted": accepted, "conflicts": conflicts}
