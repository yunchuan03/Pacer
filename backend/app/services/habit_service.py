from datetime import date
from typing import List, Optional

from sqlalchemy.orm import Session

from app.db.repositories.habit import HabitRepository
from app.models.habit import Habit, HabitCreate, HabitUpdate


class HabitConflictError(ValueError):
    """习惯名称或时间冲突异常。"""


class HabitService:
    """习惯业务服务，统一通过 HabitRepository 访问持久化层。"""

    def __init__(self, db: Session, habit_repo: Optional[HabitRepository] = None):
        self.db = db
        self.habit_repo = habit_repo or HabitRepository(db)

    def _check_habit_conflict(
        self,
        user_id: int,
        new_habit_data: dict,
        existing_habit_id: Optional[int] = None,
    ) -> None:
        new_name = new_habit_data.get("name")
        new_start_time = new_habit_data.get("start_time")
        new_end_time = new_habit_data.get("end_time")
        new_repeat_days = [
            day.value if hasattr(day, "value") else day
            for day in (new_habit_data.get("repeat_days") or [])
        ]

        existing_habits = self.habit_repo.get_by_user(user_id=user_id)
        for existing_habit in existing_habits:
            if existing_habit_id is not None and existing_habit.id == existing_habit_id:
                continue

            if new_name and existing_habit.name.lower() == new_name.lower():
                raise HabitConflictError(
                    f"习惯名称 '{new_name}' 已存在。建议您直接更新习惯。"
                )

            if not all([new_start_time, new_end_time, new_repeat_days]):
                continue

            existing_repeat_days = [
                day.value if hasattr(day, "value") else day
                for day in (existing_habit.repeat_days or [])
            ]
            if not any(day in new_repeat_days for day in existing_repeat_days):
                continue

            if new_start_time < existing_habit.end_time and new_end_time > existing_habit.start_time:
                raise HabitConflictError(
                    f"时间与习惯 '{existing_habit.name}' "
                    f"({existing_habit.start_time.strftime('%H:%M')}-{existing_habit.end_time.strftime('%H:%M')}) 冲突。"
                )

    def create_habit(self, habit: HabitCreate) -> Habit:
        habit_data = habit.model_dump()
        self._check_habit_conflict(user_id=habit.user_id, new_habit_data=habit_data)
        new_habit = self.habit_repo.create(obj_in=habit_data)
        return Habit.model_validate(new_habit)

    def get_all_habits_by_user(self, user_id: int) -> List[Habit]:
        habits_db = self.habit_repo.get_by_user(user_id=user_id)
        return [Habit.model_validate(habit) for habit in habits_db]

    def update_habit(self, habit_id: int, habit_update: HabitUpdate) -> Optional[Habit]:
        habit_db = self.habit_repo.get(id=habit_id)
        if not habit_db:
            return None

        update_data = habit_update.model_dump(exclude_unset=True)
        prospective_data = {
            "name": habit_db.name,
            "start_time": habit_db.start_time,
            "end_time": habit_db.end_time,
            "repeat_days": habit_db.repeat_days,
        }
        prospective_data.update(update_data)

        self._check_habit_conflict(
            user_id=habit_db.user_id,
            new_habit_data=prospective_data,
            existing_habit_id=habit_id,
        )

        updated_habit = self.habit_repo.update(db_obj=habit_db, obj_in=update_data)
        return Habit.model_validate(updated_habit)

    def delete_habit(self, habit_id: int) -> Optional[Habit]:
        habit_db = self.habit_repo.get(id=habit_id)
        if not habit_db:
            return None
        deleted_snapshot = Habit.model_validate(habit_db)
        self.habit_repo.remove(id=habit_id)
        return deleted_snapshot

    def get_habits_for_day(self, user_id: int, target_date: date) -> List[Habit]:
        habits_db = self.habit_repo.get_habits_for_date(user_id=user_id, target_date=target_date)
        return [Habit.model_validate(habit) for habit in habits_db]


def create_habit(db: Session, habit: HabitCreate) -> Habit:
    return HabitService(db).create_habit(habit)


def get_all_habits_by_user(db: Session, user_id: int) -> List[Habit]:
    return HabitService(db).get_all_habits_by_user(user_id)


def update_habit(db: Session, habit_id: int, habit_update: HabitUpdate) -> Optional[Habit]:
    return HabitService(db).update_habit(habit_id=habit_id, habit_update=habit_update)


def delete_habit(db: Session, habit_id: int) -> Optional[Habit]:
    return HabitService(db).delete_habit(habit_id=habit_id)


def get_habits_for_day(db: Session, user_id: int, target_date: date) -> List[Habit]:
    return HabitService(db).get_habits_for_day(user_id=user_id, target_date=target_date)
