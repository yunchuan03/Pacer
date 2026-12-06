from datetime import datetime, time, timezone
from types import SimpleNamespace

import pytest
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.db.models import Base, UserDB
from app.db.models.user_preferencesdb import UserPreferencesDB
from app.models.user_preferences import UserPreferences, UserPreferencesCreate
from app.models.user_preferences_improved import UserPreferencesV2, WorkTimeSlot
from app.services.user_preferences_service import UserPreferencesService


def test_legacy_preferences_compute_hours_for_supplied_times_and_database_rows():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    values = {
        "user_id": 1,
        "day_of_week": 1,
        "is_workday": True,
        "preferred_start_time": "22:00",
        "preferred_end_time": "02:00",
    }
    assert UserPreferences.model_validate(values).expected_work_hours == 4

    with Session(engine) as db:
        db.add(UserDB(id=1, username="preferences", email="preferences@example.test"))
        db.commit()
        service = UserPreferencesService(db)
        assert service.create_user_preferences(1, [UserPreferencesCreate(**values)])[0].expected_work_hours == 4
        assert db.query(UserPreferencesDB).one().expected_work_hours == 4
        assert service.get_preference_for_day(1, 1).expected_work_hours == 4


def test_preferences_v2_fills_missing_days_and_preserves_the_json_format():
    created = datetime(2026, 12, 3, tzinfo=timezone.utc)
    preferences = UserPreferencesV2.model_validate(SimpleNamespace(
        user_id=1,
        created_at=created,
        daily_preferences=[
            {"day_of_week": "1", "is_workday": True},
            {"day_of_week": 1, "is_workday": False},
        ],
    ))
    assert [day.day_of_week for day in preferences.daily_preferences] == list(range(1, 8))
    assert preferences.daily_preferences[0].is_workday is False
    assert preferences.daily_preferences[1].work_slots[0].start_time == time(9)
    assert preferences.daily_preferences[6].work_slots == []
    assert preferences.model_dump(mode="json")["created_at"] == created.isoformat()
    assert len(UserPreferencesV2(user_id=1, daily_preferences=None).daily_preferences) == 7
    assert len(UserPreferencesV2(user_id=1).daily_preferences) == 7


def test_work_slot_still_requires_an_end_time_after_its_start():
    with pytest.raises(ValidationError, match="结束时间必须晚于开始时间"):
        WorkTimeSlot(start_time="10:00", end_time="09:00")
