from datetime import date, datetime
from typing import List, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from sqlalchemy.orm import Session

from app.api.deps import get_current_user_id
from app.db.session import get_db
from app.models.schedule import DailyScheduleResponse, DayPlan, Event, EventCreate, EventUpdate, TaskProgress
from app.models.task import Task, TaskDecompositionResponse, TaskWithSubtasks
from app.models.user_preferences_improved import BudgetChange, DayPreferences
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


@router.get("/planning")
def get_planning_inputs(
    from_date: date,
    schedule_service: ScheduleService = Depends(get_schedule_service),
    user_id: int = Depends(get_current_user_id),
):
    return schedule_service.planning_inputs(user_id, from_date)


@router.put("/capacity/{schedule_date}", response_model=DayPreferences)
def set_date_budget(
    schedule_date: date,
    change: BudgetChange,
    schedule_service: ScheduleService = Depends(get_schedule_service),
    user_id: int = Depends(get_current_user_id),
):
    schedule_service.event_repo.lock_calendar(user_id)
    return schedule_service.user_preferences_service.set_date_budget(user_id, schedule_date, change.budget)


@router.post("/placements", response_model=DailyScheduleResponse)
def fix_planned_blocks(
    plan: DayPlan,
    schedule_service: ScheduleService = Depends(get_schedule_service),
    user_id: int = Depends(get_current_user_id),
):
    try:
        return schedule_service.fix_planned_blocks(user_id, plan)
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error))


@router.post("/daily", response_model=DailyScheduleResponse)
def create_daily_schedule(
    schedule_date: date,
    force_workday: bool = Query(False),
    not_before: datetime | None = Query(None, description="按用户本地日历时间，只安排此刻以后的事项"),
    schedule_service: ScheduleService = Depends(get_schedule_service),
    user_id: int = Depends(get_current_user_id),
):
    return schedule_service.create_daily_schedule_for_user(
        user_id=user_id,
        schedule_date=schedule_date,
        force_workday=force_workday,
        not_before=not_before,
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


@router.post("/progress")
def update_task_progress(
    progress: TaskProgress,
    schedule_service: ScheduleService = Depends(get_schedule_service),
    user_id: int = Depends(get_current_user_id),
):
    try:
        return schedule_service.update_task_progress(user_id, progress)
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error))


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
    only_unstarted: bool = False,
    schedule_service: ScheduleService = Depends(get_schedule_service),
    user_id: int = Depends(get_current_user_id),
):
    try:
        db_event = schedule_service.delete_schedule_event(event_id=event_id, user_id=user_id, only_unstarted=only_unstarted)
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error))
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
