from datetime import date, datetime, time
import logging
from sqlalchemy.orm import Session

from app.db.repositories.dailystats import DailyStatsRepository
from app.db.repositories.event import EventRepository
from app.db.repositories.project import ProjectRepository
from app.models.common import EventStatus, ProjectStatus
from app.models.dailystats import DailyStatsCreate
from app.services.user_preferences_v2_service import UserPreferencesV2Service

logger = logging.getLogger(__name__)


class DailyStatsService:
    def __init__(self, db: Session):
        self.db = db
        self.dailystats_repo = DailyStatsRepository(db)
        self.project_repo = ProjectRepository(db)
        self.event_repo = EventRepository(db)
        self.user_preferences_v2_service = UserPreferencesV2Service(db)

    def calculate_and_update_stats(self, user_id: int, stats_date: date | None = None):
        """
        计算并更新指定用户指定日期的每日统计数据。

        - active_projects_count: 统计状态为 'in_progress' 的项目数量。
        - completed_events_count: 统计当天（按 start_time 归日）已完成的事件数量。
        - estimated_hours_sum: 当天所有活动事件的预估小时数总和。
        - actual_hours_sum: 当天（按 start_time 归日）已完成事件的实际小时数总和。
        - overload_index: 过载指数，计算公式为 (预估总小时 / 用户每日最大工作小时) * 100。
        """
        today = stats_date or date.today()

        # 1. 计算活跃项目数
        active_projects_count = self.project_repo.get_count_by_status(
            user_id=user_id,
            status=ProjectStatus.IN_PROGRESS,
        )

        # 2. 获取当天事件，并统一完成事件的归日口径（均按 start_time 归属到 today）
        start_of_day = datetime.combine(today, time.min)
        end_of_day = datetime.combine(today, time.max)

        active_events_today = self.event_repo.get_events_by_date_range(
            user_id=user_id,
            start_date=start_of_day,
            end_date=end_of_day,
        )
        estimated_hours_sum = sum(
            max((event.end_time - event.start_time).total_seconds() / 3600, 0)
            for event in active_events_today
            if event.start_time and event.end_time
        )

        completed_events_today = [
            event
            for event in active_events_today
            if getattr(getattr(event, "status", None), "value", getattr(event, "status", None))
            == EventStatus.COMPLETED.value
            and event.start_time
            and event.start_time.date() == today
        ]
        completed_events_count = len(completed_events_today)
        actual_hours_sum = sum(
            work_log["elapsed_seconds"] / 3600
            if isinstance(work_log, dict) and work_log.get("completion") else max(
                (
                    (event.actual_end_time or event.end_time)
                    - (event.actual_start_time or event.start_time)
                ).total_seconds()
                / 3600,
                0,
            )
            for event in completed_events_today
            for work_log in [getattr(event, "work_log", None)]
            if (event.actual_start_time or event.start_time)
            and (event.actual_end_time or event.end_time)
        )

        # 3. 计算过载指数
        day_of_week = today.isoweekday()
        user_preferences = self.user_preferences_v2_service.get_day_preferences(
            user_id=user_id,
            day_of_week=day_of_week,
        )

        overload_index = 0
        if (
            user_preferences
            and user_preferences.is_workday
            and user_preferences.max_daily_hours
            and user_preferences.max_daily_hours > 0
        ):
            overload_index = (estimated_hours_sum / float(user_preferences.max_daily_hours)) * 100

        # 4. 创建或更新统计数据
        stats_data = DailyStatsCreate(
            user_id=user_id,
            date=today,
            active_projects_count=active_projects_count,
            completed_events_count=completed_events_count,
            estimated_hours_sum=estimated_hours_sum,
            actual_hours_sum=actual_hours_sum,
            overload_index=overload_index,
        )

        existing_stats = self.dailystats_repo.get_by_user_and_date(user_id=user_id, date=today)
        if existing_stats:
            self.dailystats_repo.update(db_obj=existing_stats, obj_in=stats_data)
            logger.info("Updated stats for user %s on %s", user_id, today)
        else:
            self.dailystats_repo.create(obj_in=stats_data)
            logger.info("Created stats for user %s on %s", user_id, today)

    def get_stats_for_user(self, user_id: int, start_date: date, end_date: date):
        """
        获取指定用户在日期范围内的每日统计数据。
        """
        return self.dailystats_repo.get_by_user_and_date_range(
            user_id=user_id,
            start_date=start_date,
            end_date=end_date,
        )
