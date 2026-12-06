from datetime import date
import logging
from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.models.habit import Habit, HabitCreate, HabitUpdate
from app.services.habit_service import HabitConflictError, HabitService

router = APIRouter()
logger = logging.getLogger(__name__)


def get_habit_service(db: Session = Depends(get_db)) -> HabitService:
    return HabitService(db)


@router.post("/", response_model=Habit)
def create_habit_endpoint(
    habit: HabitCreate,
    service: HabitService = Depends(get_habit_service),
):
    logger.info("接收到创建习惯的请求: user_id=%s, name=%s", habit.user_id, habit.name)
    try:
        return service.create_habit(habit)
    except HabitConflictError as error:
        raise HTTPException(status_code=409, detail=str(error))
    except Exception as error:
        logger.error("创建习惯时出错: %s", error, exc_info=True)
        raise HTTPException(status_code=400, detail=str(error))


@router.get("/user/{user_id}", response_model=List[Habit])
def get_all_habits_by_user_endpoint(
    user_id: int,
    service: HabitService = Depends(get_habit_service),
):
    return service.get_all_habits_by_user(user_id=user_id)


@router.put("/{habit_id}", response_model=Habit)
def update_habit_endpoint(
    habit_id: int,
    habit: HabitUpdate,
    service: HabitService = Depends(get_habit_service),
):
    try:
        updated_habit = service.update_habit(habit_id=habit_id, habit_update=habit)
    except HabitConflictError as error:
        raise HTTPException(status_code=409, detail=str(error))
    if not updated_habit:
        raise HTTPException(status_code=404, detail="Habit not found")
    return updated_habit


@router.delete("/{habit_id}", response_model=Habit)
def delete_habit_endpoint(
    habit_id: int,
    service: HabitService = Depends(get_habit_service),
):
    deleted_habit = service.delete_habit(habit_id=habit_id)
    if not deleted_habit:
        raise HTTPException(status_code=404, detail="Habit not found")
    return deleted_habit


@router.get("/user/{user_id}/day", response_model=List[Habit])
def get_habits_for_day_endpoint(
    user_id: int,
    target_date: date,
    service: HabitService = Depends(get_habit_service),
):
    return service.get_habits_for_day(user_id=user_id, target_date=target_date)
