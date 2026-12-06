from datetime import datetime

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.db.models import Base, ProjectDB, UserDB
from app.db.session import get_db
from app.main import app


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
