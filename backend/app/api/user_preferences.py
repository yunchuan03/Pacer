from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from typing import List, Any

from app.api.deps import get_current_user_id
from app.services.user_preferences_service import UserPreferencesService
from app.db.session import get_db
from app.models.user_preferences import UserPreferences, UserPreferencesCreate, UserPreferencesUpdate


router = APIRouter()

# 注入UserPreferencesService
# user_preferences_service = UserPreferencesService()


@router.post("/", response_model=List[UserPreferences])
def create_or_update_user_preferences_batch(
    *, 
    db: Session = Depends(get_db), 
    preferences_in: List[UserPreferencesCreate],
    user_id: int = Depends(get_current_user_id),
) -> Any:
    """
    批量创建或更新用户偏好设置。
    """
    user_preferences_service = UserPreferencesService(db)
    # 假设所有操作都针对当前登录用户
    # user_id = current_user.id
    # for p in preferences_in:
    #     p.user_id = user_id
    return user_preferences_service.create_user_preferences(user_id=user_id, preferences_in=preferences_in)

@router.get("/", response_model=List[UserPreferences])
def get_all_user_preferences(
    db: Session = Depends(get_db),
    user_id: int = Depends(get_current_user_id),
) -> Any:
    """
    获取当前用户的所有偏好设置。
    """
    user_preferences_service = UserPreferencesService(db)
    return user_preferences_service.get_user_preferences(user_id=user_id)

@router.get("/{day_of_week}", response_model=UserPreferences)
def get_user_preference_for_day(
    day_of_week: int, 
    db: Session = Depends(get_db),
    user_id: int = Depends(get_current_user_id),
) -> Any:
    """
    获取当前用户特定日期的偏好设置。
    """
    user_preferences_service = UserPreferencesService(db)
    preference = user_preferences_service.get_preference_for_day(user_id=user_id, day_of_week=day_of_week)
    if not preference:
        raise HTTPException(status_code=404, detail="未找到指定日期的偏好设置")
    return preference


@router.put("/{day_of_week}", response_model=UserPreferences)
def update_user_preference_for_day(
    day_of_week: int, 
    *, 
    db: Session = Depends(get_db), 
    preference_in: UserPreferencesUpdate,
    user_id: int = Depends(get_current_user_id),
) -> Any:
    """
    更新当前用户特定日期的偏好设置。
    """
    user_preferences_service = UserPreferencesService(db)
    return user_preferences_service.update_user_preference(
        user_id=user_id, 
        day_of_week=day_of_week, 
        preference_in=preference_in
    )
