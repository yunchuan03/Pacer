from datetime import datetime, time

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.db.models import (
    Base, HabitDB, ProjectDB, ProjectPhaseDB, SubtaskDB, TaskDB, UserDB, UserPreferencesV2DB,
)
from app.db.models.projectdb import TaskLaunchLinkDB
from app.db.session import get_db
from app.main import app
from app.services.device_workspace import DeviceChange, synchronize_device_workspace


def _create_test_client():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    db = TestingSessionLocal()
    try:
        db.add(UserDB(id=1, username="u1", email="u1@example.com", created_at=datetime.now()))
        db.add(UserDB(id=2, username="u2", email="u2@example.com", created_at=datetime.now()))
        db.commit()
    finally:
        db.close()

    def override_get_db():
        session = TestingSessionLocal()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = override_get_db
    return TestClient(app), TestingSessionLocal


def test_workspace_sync_state_crud_and_lww_protection():
    client, _ = _create_test_client()
    try:
        headers_u1 = {"X-User-Id": "1"}
        headers_u2 = {"X-User-Id": "2"}

        # 初始不存在返回 404
        res_missing = client.get("/sync/states/conversation:idea-triage", headers=headers_u1)
        assert res_missing.status_code == 404

        # 写入对话快照（t=2000）
        res_put = client.put(
            "/sync/states/conversation:idea-triage",
            headers=headers_u1,
            json={
                "payload": {"messages": [{"role": "user", "content": "手机上的新想法"}], "savedAt": 2000},
                "client_updated_at": 2000,
            },
        )
        assert res_put.status_code == 200
        assert res_put.json()["state_key"] == "conversation:idea-triage"
        assert res_put.json()["client_updated_at"] == 2000

        # 弱网乱序旧包（t=1500）不会覆盖较新的 t=2000 状态
        res_stale = client.put(
            "/sync/states/conversation:idea-triage",
            headers=headers_u1,
            json={
                "payload": {"messages": [{"role": "user", "content": "旧内容"}], "savedAt": 1500},
                "client_updated_at": 1500,
            },
        )
        assert res_stale.status_code == 200
        assert res_stale.json()["client_updated_at"] == 2000
        assert res_stale.json()["payload"]["messages"][0]["content"] == "手机上的新想法"

        # 用户隔离：用户 2 看不到用户 1 的状态
        res_u2 = client.get("/sync/states/conversation:idea-triage", headers=headers_u2)
        assert res_u2.status_code == 404

        # 再写入一条草稿，测试前缀列表与批量删除
        client.put(
            "/sync/states/draft:idea-triage",
            headers=headers_u1,
            json={"payload": {"text": "半截草稿"}, "client_updated_at": 2100},
        )
        res_list = client.get("/sync/states?prefix=draft:", headers=headers_u1)
        assert res_list.status_code == 200
        assert [item["state_key"] for item in res_list.json()["items"]] == ["draft:idea-triage"]

        res_batch = client.post(
            "/sync/states/batch-delete",
            headers=headers_u1,
            json={"keys": ["conversation:idea-triage", "draft:idea-triage"]},
        )
        assert res_batch.status_code == 200
        assert res_batch.json()["deleted_count"] == 2

        res_after = client.get("/sync/states", headers=headers_u1)
        assert res_after.json()["items"] == []
    finally:
        app.dependency_overrides.clear()


def test_sync_summary_revision_changes_when_data_mutates():
    client, session_factory = _create_test_client()
    try:
        headers_u1 = {"X-User-Id": "1"}

        rev1 = client.get("/sync/summary", headers=headers_u1).json()["revision"]
        rev1_repeat = client.get("/sync/summary", headers=headers_u1).json()["revision"]
        assert rev1 == rev1_repeat

        # 修改同步状态后 revision 必须变化
        client.put(
            "/sync/states/draft:idea-triage",
            headers=headers_u1,
            json={"payload": {"text": "新想法"}, "client_updated_at": 3000},
        )
        rev2 = client.get("/sync/summary", headers=headers_u1).json()["revision"]
        assert rev2 != rev1

        # 新增项目后 revision 再次变化
        db = session_factory()
        try:
            db.add(ProjectDB(user_id=1, name="Android 同步验证"))
            db.commit()
        finally:
            db.close()

        rev3 = client.get("/sync/summary", headers=headers_u1).json()["revision"]
        assert rev3 != rev2
    finally:
        app.dependency_overrides.clear()


def test_summary_detects_child_rows_preferences_and_changes_behind_the_latest_timestamp():
    client, session_factory = _create_test_client()
    db = session_factory()

    def revision(user_id=1):
        db.commit()
        return client.get("/sync/summary", headers={"X-User-Id": str(user_id)}).json()["revision"]

    try:
        other = revision(2)
        db.add(ProjectDB(id=1, user_id=1, name="项目"))
        db.add(TaskDB(id=1, project_id=1, title="任务"))
        db.add(TaskDB(id=2, project_id=1, title="另一时区", updated_at=datetime(2099, 1, 1)))
        revisions = [revision()]
        db.get(TaskDB, 1).title = "手机改名"
        revisions.append(revision())
        for row, field, value in [
            (ProjectPhaseDB(project_id=1, title="阶段"), "title", "新阶段"),
            (SubtaskDB(task_id=1, title="步骤"), "title", "新步骤"),
            (TaskLaunchLinkDB(task_id=1, url="https://example.org"), "url", "https://example.com"),
            (HabitDB(user_id=1, name="阅读", start_time=time(8), end_time=time(9), repeat_days=["Mon"]),
             "repeat_days", ["Tue"]),
            (UserPreferencesV2DB(user_id=1), "default_task_duration", 2),
        ]:
            db.add(row)
            revisions.append(revision())
            setattr(row, field, value)
            revisions.append(revision())
        assert len(set(revisions)) == len(revisions)
        assert revision() == revisions[-1]
        db.delete(row)
        assert revision() != revisions[-1]
        assert revision(2) == other
    finally:
        db.close()
        app.dependency_overrides.clear()


def test_device_sync_orders_habit_events_and_protects_changed_children():
    _, session_factory = _create_test_client()
    try:
        with session_factory() as db:
            created = synchronize_device_workspace(db, 1, [
                DeviceChange(table="events", id=7, value={
                    "title": "阅读", "source_type": "habit", "source_id": 6,
                    "start_time": "2026-12-17T09:00:00", "end_time": "2026-12-17T10:00:00",
                }),
                DeviceChange(table="habits", id=6, value={
                    "name": "阅读", "start_time": "09:00", "end_time": "10:00", "repeat_days": ["Thu"],
                }),
                DeviceChange(table="tasks", id=5, value={"project_id": 4, "title": "原任务"}),
                DeviceChange(table="projects", id=4, value={"name": "原项目"}),
            ])
            assert created["conflicts"] == []
            db.get(TaskDB, 5).title = "另一端编辑"
            db.commit()
            delete_project = DeviceChange(table="projects", id=4, version=created["records"]["projects"][0]["version"])
            delete_task = DeviceChange(table="tasks", id=5, version=created["records"]["tasks"][0]["version"])
            stale = synchronize_device_workspace(db, 1, [delete_project, delete_task])
            assert stale["conflicts"] == ["tasks/5", "projects/4"]
            assert stale["records"]["tasks"][0]["value"]["title"] == "另一端编辑"
            delete_task.version = stale["records"]["tasks"][0]["version"]
            confirmed = synchronize_device_workspace(db, 1, [delete_project, delete_task])
            assert confirmed["accepted"] == ["tasks/5", "projects/4"]
    finally:
        app.dependency_overrides.clear()


def test_device_sync_accepts_pre_upgrade_edits_and_detects_conflicting_progress():
    import hashlib
    import json

    _, session_factory = _create_test_client()
    try:
        with session_factory() as db:
            created = synchronize_device_workspace(db, 1, [
                DeviceChange(table="projects", id=4, value={"name": "项目"}),
                DeviceChange(table="tasks", id=5, value={"project_id": 4, "title": "任务", "estimated_hours": 3}),
                DeviceChange(table="subtasks", id=6, value={"task_id": 5, "title": "子任务"}),
            ])
            edits = []
            for table in ("tasks", "subtasks"):
                old = dict(created["records"][table][0]["value"])
                old.pop("remaining_minutes")
                old.pop("defer_until")
                version = hashlib.sha256(json.dumps(old, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
                edits.append(DeviceChange(table=table, id=old["id"], version=version, value={
                    "remaining_minutes": 35, "defer_until": "2026-12-24T10:30:00",
                }))
            saved = synchronize_device_workspace(db, 1, edits)
            assert not saved["conflicts"]
            assert saved["records"]["tasks"][0]["value"]["estimated_hours"] == 3
            assert saved["records"]["subtasks"][0]["value"]["remaining_minutes"] == 35
            assert saved["records"]["subtasks"][0]["value"]["defer_until"] == "2026-12-24T10:30:00"
            edits[1].value["remaining_minutes"] = 20
            assert synchronize_device_workspace(db, 1, edits)["conflicts"] == ["subtasks/6"]
    finally:
        app.dependency_overrides.clear()
