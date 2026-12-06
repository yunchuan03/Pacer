from datetime import date
from typing import Dict, Any, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.deps import get_current_user_id
from app.db.session import get_db
from app.models.user import User
from app.services.plan_service import PlanService
from app.services.schedule_service import ScheduleService
from app.db.repositories.user import UserRepository

router = APIRouter()


class OverloadIndexRequest(BaseModel):
    user_id: int
    avg_daily_available_hours: float = 8.0


class TriageProjectsRequest(BaseModel):
    user_id: int
    weights: Dict[str, float]


class DecomposeTaskRequest(BaseModel):
    user_id: int
    task_title: str
    task_description: str


class GenerateScheduleRequest(BaseModel):
    user_id: int
    schedule_date: date


@router.post("/overload-index", response_model=float)
def get_overload_index(request: OverloadIndexRequest, db: Session = Depends(get_db)):
    """
    Calculate the global overload index for the current user.
    """
    plan_service = PlanService(db)
    overload_index = plan_service.calculate_overload_index(user_id=request.user_id, avg_daily_available_hours=request.avg_daily_available_hours)
    return overload_index

@router.post("/triage-projects", response_model=Dict[str, List[Any]])
def triage_projects(request: TriageProjectsRequest, db: Session = Depends(get_db)):
    """
    Perform intelligent triage of all active projects.
    """
    plan_service = PlanService(db)
    triage_result = plan_service.triage_projects(user_id=request.user_id, weights=request.weights)
    return triage_result


@router.post("/decompose-task/", response_model=List[Dict[str, Any]])
def decompose_task_endpoint(
    request: DecomposeTaskRequest, user_id: int = Depends(get_current_user_id), db: Session = Depends(get_db)
):
    """
    Decompose a task into sub-tasks using AI.
    """
    schedule_service = ScheduleService(db)
    if not schedule_service.llm_client:
        raise HTTPException(status_code=503, detail="AI service is not available. Please configure the OPENAI_API_KEY.")

    sub_tasks = schedule_service.decompose_task(
        task_title=request.task_title, task_description=request.task_description, user_id=user_id
    )
    return sub_tasks

from app.models.schedule import AIScheduleResponse

@router.post("/generate-schedule/", response_model=AIScheduleResponse, status_code=200)
def generate_schedule(request: GenerateScheduleRequest, db: Session = Depends(get_db)):
    """
    Generate a full day's schedule for the user.
    """
    schedule_service = ScheduleService(db)
    user_id, events, scheduling_summary = schedule_service.generate_daily_schedule_for_user(
        user_id=request.user_id,
        schedule_date=request.schedule_date,
    )
    
    # Convert EventDB objects to dictionaries
    events_dict = [event.__dict__ for event in events]
    for event in events_dict:
        # Remove the internal SQLAlchemy state
        event.pop('_sa_instance_state', None)

    return {"user_id": user_id, "events": events_dict, "scheduling_summary": scheduling_summary}
