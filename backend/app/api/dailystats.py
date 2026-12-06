from datetime import date
from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.models.dailystats import DailyStats
from app.services.dailystats_service import DailyStatsService
from app.models.user import User


router = APIRouter()

@router.get("/", response_model=List[DailyStats])
def get_daily_stats(
    start_date: date,
    end_date: date,
    user_id: int = 1, # TODO: Remove hardcoded user_id and implement auth
    db: Session = Depends(get_db)
):
    """
    获取当前用户在指定日期范围内的每日统计数据。
    """
    service = DailyStatsService(db)
    stats = service.get_stats_for_user(user_id=user_id, start_date=start_date, end_date=end_date)
    return stats

@router.post("/calculate", response_model=DailyStats)

def calculate_daily_stats(
    user_id: int, # 通常应该是从当前会话中获取，但为了方便测试，这里作为参数传入
    db: Session = Depends(get_db),
    # current_user: User = Depends(get_current_user) # 在生产环境中应该添加权限检查
):
    """
    为指定用户计算并更新当天的每日统计数据。
    这是一个管理端点，用于手动触发计算。
    """
    # if not current_user.is_superuser: # 假设有超级用户概念
    #     raise HTTPException(status_code=403, detail="Not authorized")
    service = DailyStatsService(db)
    service.calculate_and_update_stats(user_id=user_id)
    today_stats = service.get_stats_for_user(user_id=user_id, start_date=date.today(), end_date=date.today())
    if not today_stats:
        raise HTTPException(status_code=404, detail="Stats not found after calculation.")
    return today_stats[0]