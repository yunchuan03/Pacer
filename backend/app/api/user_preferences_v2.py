from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from typing import Optional
from datetime import time

from app.api.deps import get_current_user_id
from app.services.user_preferences_v2_service import UserPreferencesV2Service
from app.db.session import get_db
from app.models.user_preferences_improved import (
    UserPreferencesV2, UserPreferencesCreateV2, UserPreferencesUpdateV2,
    UserPreferencesSummary, DayPreferences
)

router = APIRouter()

@router.post("/", response_model=UserPreferencesV2)
def create_or_update_user_preferences_v2(
    *,
    db: Session = Depends(get_db),
    preferences_in: UserPreferencesCreateV2,
    user_id: int = Depends(get_current_user_id),
):
    """
    创建或更新用户偏好设置V2。
    如果用户已有偏好设置，则更新；否则创建新的。
    """
    user_preferences_service = UserPreferencesV2Service(db)
    return user_preferences_service.create_or_update_user_preferences(
        user_id=user_id, 
        preferences_in=preferences_in
    )

@router.get("/", response_model=Optional[UserPreferencesV2])
def get_user_preferences_v2(
    db: Session = Depends(get_db),
    user_id: int = Depends(get_current_user_id),
):
    """
    获取用户的偏好设置V2。
    """
    user_preferences_service = UserPreferencesV2Service(db)
    preferences = user_preferences_service.get_user_preferences(user_id=user_id)
    if not preferences:
        raise HTTPException(status_code=404, detail="未找到用户偏好设置")
    return preferences

@router.put("/", response_model=UserPreferencesV2)
def update_user_preferences_v2(
    *,
    db: Session = Depends(get_db),
    preferences_in: UserPreferencesUpdateV2,
    user_id: int = Depends(get_current_user_id),
):
    """
    更新用户偏好设置V2。
    """
    user_preferences_service = UserPreferencesV2Service(db)
    updated_preferences = user_preferences_service.update_user_preferences(
        user_id=user_id, 
        preferences_in=preferences_in
    )
    if not updated_preferences:
        raise HTTPException(status_code=404, detail="未找到用户偏好设置")
    return updated_preferences

@router.delete("/")
def delete_user_preferences_v2(
    db: Session = Depends(get_db),
    user_id: int = Depends(get_current_user_id),
):
    """
    删除用户偏好设置V2。
    """
    user_preferences_service = UserPreferencesV2Service(db)
    success = user_preferences_service.delete_user_preferences(user_id=user_id)
    if not success:
        raise HTTPException(status_code=404, detail="未找到用户偏好设置")
    return {"message": "用户偏好设置已删除"}

@router.get("/summary", response_model=UserPreferencesSummary)
def get_user_preferences_summary(
    db: Session = Depends(get_db),
    user_id: int = Depends(get_current_user_id),
):
    """
    获取用户偏好设置摘要。
    """
    user_preferences_service = UserPreferencesV2Service(db)
    summary = user_preferences_service.get_user_preferences_summary(user_id=user_id)
    if not summary:
        raise HTTPException(status_code=404, detail="未找到用户偏好设置")
    return summary

@router.get("/day/{day_of_week}", response_model=Optional[DayPreferences])
def get_day_preferences(
    day_of_week: int,
    db: Session = Depends(get_db),
    user_id: int = Depends(get_current_user_id),
):
    """
    获取用户在特定日期的偏好设置。
    
    Args:
        day_of_week: 星期几 (1=周一, 7=周日)
    """
    if day_of_week < 1 or day_of_week > 7:
        raise HTTPException(status_code=400, detail="day_of_week 必须在 1-7 之间")
    
    user_preferences_service = UserPreferencesV2Service(db)
    day_prefs = user_preferences_service.get_day_preferences(user_id=user_id, day_of_week=day_of_week)
    if not day_prefs:
        raise HTTPException(status_code=404, detail="未找到指定日期的偏好设置")
    return day_prefs

@router.get("/work-hours/{day_of_week}")
def get_work_hours_for_day(
    day_of_week: int,
    db: Session = Depends(get_db),
    user_id: int = Depends(get_current_user_id),
):
    """
    获取用户在特定日期的工作小时数。
    
    Args:
        day_of_week: 星期几 (1=周一, 7=周日)
    """
    if day_of_week < 1 or day_of_week > 7:
        raise HTTPException(status_code=400, detail="day_of_week 必须在 1-7 之间")
    
    user_preferences_service = UserPreferencesV2Service(db)
    work_hours = user_preferences_service.get_work_hours_for_day(user_id=user_id, day_of_week=day_of_week)
    return {"day_of_week": day_of_week, "work_hours": work_hours}

@router.get("/availability/{day_of_week}")
def check_availability(
    day_of_week: int,
    check_time: str = Query(..., description="检查时间，格式: HH:MM (如 14:30)"),
    db: Session = Depends(get_db),
    user_id: int = Depends(get_current_user_id),
):
    """
    检查用户在特定时间是否可用。
    
    Args:
        day_of_week: 星期几 (1=周一, 7=周日)
        check_time: 检查时间，格式: HH:MM
    """
    if day_of_week < 1 or day_of_week > 7:
        raise HTTPException(status_code=400, detail="day_of_week 必须在 1-7 之间")
    
    try:
        # 解析时间字符串
        hour, minute = map(int, check_time.split(':'))
        time_obj = time(hour, minute)
    except ValueError:
        raise HTTPException(status_code=400, detail="时间格式错误，应为 HH:MM")
    
    user_preferences_service = UserPreferencesV2Service(db)
    is_available = user_preferences_service.is_available_at_time(
        user_id=user_id, 
        day_of_week=day_of_week, 
        check_time=time_obj
    )
    
    return {
        "day_of_week": day_of_week,
        "check_time": check_time,
        "is_available": is_available
    }

