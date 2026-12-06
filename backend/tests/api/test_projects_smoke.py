from datetime import datetime
from unittest.mock import Mock

from fastapi.testclient import TestClient

from app.main import app
from app.models.common import TaskStatus


def test_project_tasks_include_subtasks(monkeypatch):
    now = datetime(2026, 5, 3, 10, 0, 0)

    fake_project_repo = Mock()
    fake_project_repo.get.return_value = Mock(id=5, user_id=1)

    fake_task_repo = Mock()
    fake_task_repo.get_blocking_task_titles.return_value = {}
    fake_event_repo = Mock()
    fake_event_repo.get_by_project.return_value = []
    fake_task_repo.get_tasks.return_value = [
        Mock(
            id=11,
            project_id=5,
            title="父任务",
            description="desc",
            status=TaskStatus.IN_PROGRESS.value,
            estimated_hours=4.0,
            order=1,
            learning_resources=None,
            created_at=now,
            updated_at=now,
            subtasks=[
                Mock(
                    id=21,
                    task_id=11,
                    title="子任务一",
                    description="拆分项",
                    status=TaskStatus.PENDING.value,
                    estimated_hours=1.5,
                    order=1,
                    created_at=now,
                    updated_at=now,
                )
            ],
        )
    ]

    monkeypatch.setattr("app.api.projects.ProjectRepository", lambda db: fake_project_repo)
    monkeypatch.setattr("app.api.projects.TaskRepository", lambda db: fake_task_repo)
    monkeypatch.setattr("app.services.project_service.EventRepository", lambda db: fake_event_repo)

    client = TestClient(app)
    response = client.get("/projects/5/tasks")

    assert response.status_code == 200
    payload = response.json()
    assert payload["total_count"] == 1
    assert payload["tasks"][0]["title"] == "父任务"
    assert payload["tasks"][0]["subtasks"][0]["title"] == "子任务一"
