from datetime import date, datetime
from typing import Any, List, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from sqlalchemy.orm import Session

from app.api.deps import get_current_user_id
from app.db.session import get_db
from app.models.schedule import DailyScheduleResponse, Event, EventContinuation, EventCreate, EventUpdate, serialize_actual_time
from app.models.task import Task, TaskDecompositionResponse, TaskWithSubtasks
from app.services.schedule_service import ScheduleService

router = APIRouter()


def get_schedule_service(db: Session = Depends(get_db)) -> ScheduleService:
    return ScheduleService(db)


@router.get("/tasks/unscheduled", response_model=List[TaskWithSubtasks])
def get_unscheduled_tasks(
    schedule_service: ScheduleService = Depends(get_schedule_service),
    user_id: int = Depends(get_current_user_id),
):
    return schedule_service.get_unscheduled_tasks_with_subtasks(user_id=user_id)


@router.post("/daily", response_model=DailyScheduleResponse)
def create_daily_schedule(
    schedule_date: date,
    force_workday: bool = Query(False),
    schedule_service: ScheduleService = Depends(get_schedule_service),
    user_id: int = Depends(get_current_user_id),
):
    return schedule_service.create_daily_schedule_for_user(
        user_id=user_id,
        schedule_date=schedule_date,
        force_workday=force_workday,
    )


@router.get("/daily/{schedule_date}", response_model=List[Event])
def get_daily_schedule(
    schedule_date: date,
    schedule_service: ScheduleService = Depends(get_schedule_service),
    user_id: int = Depends(get_current_user_id),
):
    return schedule_service.get_daily_schedule_by_date(user_id=user_id, schedule_date=schedule_date)


@router.put("/tasks/{id}/complete", response_model=Task)
def mark_task_as_complete(
    id: int,
    schedule_service: ScheduleService = Depends(get_schedule_service),
):
    completed_task = schedule_service.mark_task_complete(task_id=id)
    if not completed_task:
        raise HTTPException(status_code=404, detail="Task not found")
    return completed_task


@router.post("/tasks/{id}/decompose", response_model=TaskDecompositionResponse)
def decompose_task_for_schedule(
    id: int,
    schedule_service: ScheduleService = Depends(get_schedule_service),
    user_id: int = Depends(get_current_user_id),
):
    result = schedule_service.decompose_task_for_scheduling(task_id=id, user_id=user_id)
    if not result:
        raise HTTPException(status_code=404, detail="Task not found")
    return result


@router.post("/tasks/{id}/timers")
def control_task_timer(
    id: int,
    action: str = Query(..., pattern="^(start|pause|stop|finish_segment)$"),
    source_type: str | None = Query(None, pattern="^(task|subtask|habit)$"),
    event_id: int | None = Query(None),
    schedule_service: ScheduleService = Depends(get_schedule_service),
    user_id: int = Depends(get_current_user_id),
):
    kwargs: dict[str, Any] = {
        "task_id": id,
        "user_id": user_id,
        "action": action,
        "source_type": source_type,
    }
    if event_id is not None:
        kwargs["event_id"] = event_id
    try:
        result = schedule_service.manage_task_timer(**kwargs)
        for field in ("actual_start_time", "actual_end_time"):
            if isinstance(result.get(field), datetime):
                result[field] = serialize_actual_time(result[field])
        return result
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))


@router.post("/events", response_model=Event)
def create_schedule_event_endpoint(
    event: EventCreate,
    schedule_service: ScheduleService = Depends(get_schedule_service),
    user_id: int = Depends(get_current_user_id),
    idempotency_key: Optional[str] = Header(default=None, min_length=1, max_length=128),
):
    if event.user_id != user_id:
        raise HTTPException(status_code=400, detail="event.user_id 与当前登录用户不一致")
    try:
        return schedule_service.create_schedule_event(
            event=event, user_id=user_id, idempotency_key=idempotency_key
        )
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))


@router.get("/events/{event_id}", response_model=Event)
def get_schedule_event_endpoint(
    event_id: int,
    schedule_service: ScheduleService = Depends(get_schedule_service),
):
    db_event = schedule_service.get_schedule_event(event_id=event_id)
    if db_event is None:
        raise HTTPException(status_code=404, detail="Event not found")
    return db_event


@router.post("/events/{event_id}/continue", response_model=Event)
def continue_schedule_event(
    event_id: int,
    request: EventContinuation,
    schedule_service: ScheduleService = Depends(get_schedule_service),
    user_id: int = Depends(get_current_user_id),
):
    try:
        return schedule_service.continue_task_event(event_id, user_id, request.not_before)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))


@router.get("/users/{user_id}/events", response_model=List[Event])
def get_all_schedule_events_by_user_endpoint(
    user_id: int,
    schedule_service: ScheduleService = Depends(get_schedule_service),
):
    return schedule_service.get_all_schedule_events_by_user(user_id=user_id)


@router.get("/project/{project_id}", response_model=List[Event])
def get_project_events_endpoint(
    project_id: int,
    schedule_service: ScheduleService = Depends(get_schedule_service),
    user_id: int = Depends(get_current_user_id),
):
    return schedule_service.get_project_events(project_id=project_id, user_id=user_id)


@router.put("/events/{event_id}", response_model=Event)
def update_schedule_event_endpoint(
    event_id: int,
    event: EventUpdate,
    schedule_service: ScheduleService = Depends(get_schedule_service),
    user_id: int = Depends(get_current_user_id),
):
    try:
        db_event = schedule_service.update_schedule_event(
            event_id=event_id,
            event_update=event,
            user_id=user_id,
        )
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))
    if db_event is None:
        raise HTTPException(status_code=404, detail="Event not found")
    return db_event


@router.delete("/events/{event_id}", response_model=Event)
def delete_schedule_event_endpoint(
    event_id: int,
    schedule_service: ScheduleService = Depends(get_schedule_service),
    user_id: int = Depends(get_current_user_id),
):
    db_event = schedule_service.delete_schedule_event(event_id=event_id, user_id=user_id)
    if db_event is None:
        raise HTTPException(status_code=404, detail="Event not found")
    return db_event


@router.post("/users/{user_id}/daily-schedule/{schedule_date}/generate", response_model=List[Event])
def generate_daily_schedule_endpoint(
    user_id: int,
    schedule_date: date,
    force_workday: bool = Query(False),
    schedule_service: ScheduleService = Depends(get_schedule_service),
):
    _, events, _ = schedule_service.generate_daily_schedule_for_user(
        user_id=user_id,
        schedule_date=schedule_date,
        force_workday=force_workday,
    )
    return events
