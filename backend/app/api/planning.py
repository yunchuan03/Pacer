from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.deps import get_current_user_id
from app.db.session import get_db
from app.models.schedule import ProjectTimelineResponse
from app.services.schedule_service import ScheduleService

router = APIRouter()


def get_schedule_service(db: Session = Depends(get_db)) -> ScheduleService:
    return ScheduleService(db)


@router.get("/project-timeline", response_model=ProjectTimelineResponse)
def get_project_timeline(
    days: int = Query(default=14, ge=1, le=30),
    schedule_service: ScheduleService = Depends(get_schedule_service),
    user_id: int = Depends(get_current_user_id),
):
    return schedule_service.generate_project_timeline(user_id=user_id, days=days)
