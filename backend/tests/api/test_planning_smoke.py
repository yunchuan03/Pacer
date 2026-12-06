from datetime import date, datetime
from unittest.mock import Mock

from fastapi.testclient import TestClient

from app.api.planning import get_schedule_service
from app.main import app
from app.models.schedule import ProjectTimelineDay, ProjectTimelineResponse


def test_project_timeline_smoke():
    now = datetime(2026, 5, 3, 10, 0, 0)
    fake_service = Mock()
    fake_service.generate_project_timeline.return_value = ProjectTimelineResponse(
        user_id=7,
        days=14,
        generated_at=now,
        timeline=[
            ProjectTimelineDay(
                date=date(2026, 5, 3),
                primary_project_id=2,
                primary_project_name="核心项目",
                allocated_hours=4.0,
                remaining_capacity_hours=2.0,
                supporting_project_ids=[5],
            )
        ],
        backlog_summary=[{"project_id": 2, "remaining_hours": 12.0}],
    )
    app.dependency_overrides[get_schedule_service] = lambda: fake_service

    try:
        client = TestClient(app)
        response = client.get("/planning/project-timeline?days=14", headers={"X-User-Id": "7"})
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    assert response.json()["timeline"][0]["primary_project_name"] == "核心项目"
    fake_service.generate_project_timeline.assert_called_once_with(user_id=7, days=14)
