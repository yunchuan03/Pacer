import json
import logging
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from app.config import settings
from app.db.models.projectdb import SubtaskDB, TaskDB
from app.models.task_launch import TaskLaunchLink
from app.services.inspiration_tools import complete_with_inspiration_tools
from app.db.models.scheduledb import EventDB
from app.db.repositories.event import EventRepository
from app.db.repositories.habit import HabitRepository
from app.db.repositories.project import ProjectRepository
from app.db.repositories.subtask import SubtaskRepository
from app.db.repositories.task import TaskRepository
from app.db.utils import db_subtask_to_model, db_task_to_model
from app.models.common import EventStatus, PhaseStatus, Priority, SourceType, TaskStatus, normalize_source_type
from app.services.llm_client_factory import get_shared_openai_client
from app.services.llm_config_resolver import resolve_llm_config

logger = logging.getLogger(__name__)
from app.models.schedule import (
    DailyScheduleResponse,
    DayPlan,
    EventCreate,
    EventUpdate,
    TaskProgress,
    ProjectTimelineDay,
    ProjectTimelineResponse,
    ScheduleCandidate,
)
from app.models.task import CreateSubtaskRequest, Task, TaskDecompositionResponse, TaskWithSubtasks
from app.models.user_preferences_improved import BreakTimeSlot, DayPreferences, UserPreferencesV2
from app.services.user_preferences_v2_service import UserPreferencesV2Service
from app.services.dailystats_service import DailyStatsService
from app.services.task_service import TaskService

DEFAULT_BUFFER_MINUTES = 15
DEFAULT_TEMP_BLOCK_MINUTES = 60
DEFAULT_DECOMPOSITION_THRESHOLD_MINUTES = 120
MAX_AUTO_DECOMPOSITIONS_PER_RUN = 1
MAX_SUBTASKS_PER_DECOMPOSITION = 5
DEFAULT_DAY_START = time(9, 0)
DEFAULT_DAY_END = time(18, 0)
DEFAULT_LUNCH_START = time(12, 0)
DEFAULT_LUNCH_END = time(13, 0)
DEFAULT_MAX_DAILY_HOURS = 8.0
DEFAULT_TIMELINE_DAYS = 14
PRIORITY_WEIGHT = {
    Priority.URGENT.value: 4.0,
    Priority.HIGH.value: 3.0,
    Priority.MEDIUM.value: 2.0,
    Priority.LOW.value: 1.0,
}


@dataclass
class GeneratedScheduleResult:
    user_id: int
    schedule_date: date
    events: List[Any]
    scheduling_summary: Dict[str, Any]


class ScheduleService:
    def __init__(self, db_session: Session):
        self.db = db_session
        self.event_repo = EventRepository(db_session)
        self.habit_repo = HabitRepository(db_session)
        self.task_repo = TaskRepository(db_session)
        self.subtask_repo = SubtaskRepository(db_session)
        self.project_repo = ProjectRepository(db_session)
        self.task_service = TaskService(
            db_session, self.task_repo, self.project_repo, self.subtask_repo, self.event_repo,
        )
        self.user_preferences_service = UserPreferencesV2Service(db_session)
        self.daily_stats_service = DailyStatsService(db_session)
        self.openai_api_key = (settings.openai_api_key or "").strip()
        self._llm_client_override: Any = None
        self._has_llm_client_override = False

    def _resolve_llm_runtime(self, user_id: int = 1) -> Tuple[Any, str]:
        if self._has_llm_client_override:
            return self._llm_client_override, settings.openai_model

        resolved = resolve_llm_config(self.db, user_id=user_id)
        if not resolved.api_key:
            return None, resolved.model_name

        client = get_shared_openai_client(
            api_key=resolved.api_key,
            base_url=resolved.api_base_url,
            timeout=resolved.timeout,
        )
        return client, resolved.model_name

    @property
    def llm_client(self) -> Any:
        client, _ = self._resolve_llm_runtime(user_id=1)
        return client

    @llm_client.setter
    def llm_client(self, value: Any) -> None:
        self._llm_client_override = value
        self._has_llm_client_override = True

    def get_unscheduled_tasks_with_subtasks(self, user_id: int) -> List[TaskWithSubtasks]:
        entries = self.task_repo.get_unscheduled_task_entries(user_id=user_id)
        overdue_task_ids, overdue_subtask_ids = (
            self.task_repo.get_overdue_scheduled_source_ids(user_id=user_id)
            if hasattr(self.task_repo, "get_overdue_scheduled_source_ids")
            else (set(), set())
        )
        models = [
            db_task_to_model(
                task,
                with_subtasks=True,
                visible_subtasks=visible_subtasks,
                is_overdue_scheduled=(
                    task.id in overdue_task_ids
                    or any(getattr(sub, "id", None) in overdue_subtask_ids for sub in visible_subtasks)
                ),
            )
            for task, visible_subtasks in entries
        ]
        blockers = self.task_repo.get_blocking_task_titles([model.id for model in models])
        for model in models:
            model.blocking_tasks = blockers.get(model.id, [])
        # 逾期未完成回流任务优先排在前面，其次按优先级和顺序
        models.sort(
            key=lambda item: (
                0 if item.is_overdue_scheduled else 1,
                -PRIORITY_WEIGHT.get(item.project_priority or Priority.MEDIUM.value, 2.0),
                item.order or 9999,
            )
        )
        return models

    def planning_inputs(self, user_id: int, from_date: date) -> dict:
        """A read-only snapshot. Both clients run the same rolling allocation on this data."""
        midnight = datetime.combine(from_date, time.min)
        preferences = self.user_preferences_service.get_user_preferences(user_id) or UserPreferencesV2(user_id=user_id)
        tasks = self.task_repo.get_uncompleted_tasks(user_id=user_id, include_phases=True)
        projects = {task.project_id: task.project for task in tasks}
        phases = {(project.id, phase.id): phase for project in projects.values() for phase in project.phases}
        outlines = {pid for (pid, _), phase in phases.items()
                    if not phase.is_expanded and phase.status != PhaseStatus.COMPLETED}
        blockers = self.task_repo.get_blocking_task_titles([task.id for task in tasks])
        recorded = self.event_repo.segment_seconds_before(user_id, midnight)
        items = []
        for task in tasks:
            project = task.project
            phase = phases.get((project.id, task.phase_id))
            launch_link = TaskLaunchLink.model_validate(task.launch_link) if task.launch_link else None
            kind = SourceType.SUBTASK if task.subtasks else SourceType.TASK
            for source in task.subtasks or [task]:
                if source.status == TaskStatus.COMPLETED:
                    continue
                items.append({
                    "id": source.id, "kind": kind, "title": source.title,
                    "launch_link": launch_link,
                    "description": source.description, "estimated_hours": source.estimated_hours,
                    "remaining_minutes": source.remaining_minutes, "defer_until": source.defer_until,
                    "project_id": project.id, "project_name": project.name,
                    "priority": project.priority, "start_date": project.start_date, "end_date": project.end_date,
                    "phase_id": phase.id if phase else None, "phase_title": phase.title if phase else None,
                    "phase_order": phase.order if phase else None,
                    "phase_deliverable": phase.deliverable if phase else None,
                    "project_has_outline": project.id in outlines,
                    "parent_order": task.order, "order": source.order, "blocking_tasks": blockers.get(task.id, []),
                    "previous_seconds": recorded.get((kind, source.id), 0),
                })
        events = self.event_repo.get_by_user_and_date_range(
            user_id=user_id, start_time=midnight, end_time=datetime.max,
        )
        return {
            "tasks": items, "daily_preferences": preferences.daily_preferences,
            "auto_schedule_enabled": preferences.auto_schedule_enabled,
            "default_task_duration": preferences.default_task_duration,
            "events": [{
                "id": event.id, "source_type": event.source_type, "source_id": event.source_id,
                "start_time": event.start_time, "end_time": event.end_time, "status": event.status,
                "is_flexible": event.is_flexible,
                "work_log": event.work_log, "started": bool(event.actual_start_time),
            } for event in events if event.status != EventStatus.CANCELED],
            "habits": [{
                "id": habit.id, "name": habit.name, "repeat_days": habit.repeat_days,
                "start_time": habit.start_time, "end_time": habit.end_time,
            } for habit in self.habit_repo.get_by_user(user_id=user_id)],
        }

    def fix_planned_blocks(self, user_id: int, plan: DayPlan) -> DailyScheduleResponse:
        """Validate the whole selection against the live calendar before a single batch write."""
        day = plan.schedule_date
        earliest = plan.not_before.replace(tzinfo=None)
        self.event_repo.lock_calendar(user_id)
        pref = self._get_day_preference(self._build_preferences_map(user_id), day)
        def read_calendar():
            return self.event_repo.get_by_user_and_date_range(
                user_id=user_id, start_time=datetime.combine(day, time.min), end_time=datetime.combine(day, time.max),
            )

        existing = read_calendar()
        habits = [event for event in self._generate_habit_events(user_id, day, existing) if event.start_time >= earliest]
        windows = self._build_work_windows(day, pref)
        busy = [(datetime.combine(day, pause.start_time), datetime.combine(day, pause.end_time)) for pause in pref.break_slots]
        remaining = timedelta(hours=self._get_day_capacity_hours(pref))
        for event in [*existing, *habits]:
            if event.status == EventStatus.CANCELED:
                continue
            if event.source_type in (SourceType.TASK, SourceType.SUBTASK):
                log = getattr(event, "work_log", None) or {}
                if event.start_time.date() == day:
                    remaining -= timedelta(minutes=int(log.get("elapsed_seconds") or 0) // 60)
                if event.status == EventStatus.COMPLETED:
                    continue
                end = min(event.end_time, datetime.combine(day + timedelta(days=1), time.min))
                remaining -= max(timedelta(), end - max(event.start_time, earliest, datetime.combine(day, time.min)))
            busy.append((event.start_time, event.end_time))

        seen = set()
        approved = []
        for block in plan.blocks:
            start, end = block.start_time.replace(tzinfo=None), block.end_time.replace(tzinfo=None)
            key = (block.source_type, block.source_id)
            if (key in seen or start < earliest or end - start < timedelta(minutes=15)
                    or end - start > remaining or self._is_rest_day(pref)
                    or not any(left <= start < end <= right for left, right in windows)
                    or any(start < right and end > left for left, right in busy)):
                raise ValueError("可用时间已变化，请查看更新后的安排。")
            source = (self.subtask_repo if block.source_type == "subtask" else self.task_repo).get(id=block.source_id)
            if not source:
                raise ValueError("任务已移除，请重新查看安排。")
            if source.defer_until and start < source.defer_until:
                raise ValueError("任务已推迟，请刷新后重新安排。")
            if source.remaining_minutes and end - start > timedelta(minutes=max(15, source.remaining_minutes)):
                raise ValueError("剩余工作量已变化，请刷新后重新安排。")
            request = EventCreate(
                user_id=user_id, title=source.title, description=source.description, start_time=start, end_time=end,
                source_type=block.source_type, source_id=block.source_id, is_flexible=False,
            )
            self._validate_task_placement(request)
            seen.add(key)
            busy.append((start, end))
            remaining -= end - start
            approved.append(request)

        to_create = approved + (habits if plan.include_habits else [])
        created = self.event_repo.create_multi(events_in=to_create) if to_create else []
        summary = {"scheduled_count": len(approved), "habit_count": len(created) - len(approved)}
        result = self._annotate_schedule_events(read_calendar(), created, summary)
        if created:
            self._refresh_daily_stats_for_date(user_id=user_id, target_date=day)
        return DailyScheduleResponse(user_id=user_id, schedule_date=day, events=result, scheduling_summary=summary)

    def get_daily_schedule_with_annotations(self, user_id: int, schedule_date: date) -> List[Any]:
        events = self.get_daily_schedule_by_date(user_id=user_id, schedule_date=schedule_date)
        return self._annotate_schedule_events(events, [], {})

    def create_daily_schedule_for_user(
        self,
        user_id: int,
        schedule_date: date,
        force_workday: bool = False,
        not_before: Optional[datetime] = None,
    ) -> DailyScheduleResponse:
        result = self._internal_generate_daily_schedule(
            user_id=user_id,
            schedule_date=schedule_date,
            force_workday=force_workday,
            not_before=not_before,
        )
        return DailyScheduleResponse(
            user_id=result.user_id,
            schedule_date=result.schedule_date,
            events=result.events,
            scheduling_summary=result.scheduling_summary,
        )

    def generate_daily_schedule_for_user(
        self,
        user_id: int,
        schedule_date: date,
        force_workday: bool = False,
    ) -> Tuple[int, List[Any], Dict[str, Any]]:
        result = self._internal_generate_daily_schedule(
            user_id=user_id,
            schedule_date=schedule_date,
            force_workday=force_workday,
        )
        return result.user_id, result.events, result.scheduling_summary

    def get_daily_schedule_by_date(self, user_id: int, schedule_date: date) -> List[EventDB]:
        start_of_day = datetime.combine(schedule_date, datetime.min.time())
        end_of_day = datetime.combine(schedule_date, datetime.max.time())
        events = self.event_repo.get_by_user_and_date_range(
            user_id=user_id, start_time=start_of_day, end_time=end_of_day
        )
        return self._annotate_schedule_events(events, [], {})

    def mark_task_complete(self, task_id: int) -> Optional[Task]:
        return self.task_service.update_task_status(task_id, TaskStatus.COMPLETED)

    def _normalize_event_status(self, status: Any) -> EventStatus:
        raw = status.value if hasattr(status, "value") else status
        normalized = str(raw or EventStatus.PENDING.value).strip().lower()
        try:
            return EventStatus(normalized)
        except ValueError as error:
            raise ValueError(f"不支持的日程状态: {status}") from error

    @staticmethod
    def _status_updates(event: EventDB, status: EventStatus) -> dict:
        if event.status == EventStatus.CANCELED and status in (EventStatus.IN_PROGRESS, EventStatus.COMPLETED):
            raise ValueError("已取消的日程事项不能直接流转为进行中或已完成")
        updates = {"status": status}
        # Old open intervals have no trustworthy end. Keep only the seconds already saved.
        log = getattr(event, "work_log", None)
        if isinstance(log, dict) and not log.get("completion"):
            updates["work_log"] = {**log, "resumed_at": None, "completion": "task" if status == EventStatus.COMPLETED else None}
        return updates

    def _update_event(self, event: EventDB, updates: dict) -> EventDB:
        target_status = updates.get("status")
        if event.source_id is not None and target_status in (EventStatus.IN_PROGRESS, EventStatus.PENDING, EventStatus.COMPLETED):
            source_type, _ = self._resolve_event_source(event)
            if source_type in (SourceType.TASK.value, SourceType.SUBTASK.value):
                is_subtask = source_type == SourceType.SUBTASK.value
                source = (self.subtask_repo if is_subtask else self.task_repo).get(id=event.source_id)
                if source:
                    if (source.status == TaskStatus.COMPLETED and target_status == EventStatus.IN_PROGRESS
                            and event.status != EventStatus.COMPLETED):
                        raise ValueError("项目任务已完成，请先在项目中重新打开任务")
                    apply_status = self.task_service.apply_subtask_status if is_subtask else self.task_service.apply_task_status
                    apply_status(source, TaskStatus(target_status.value), current_event_id=event.id)
        return self.event_repo.update(db_obj=event, obj_in=updates)

    def update_task_progress(self, user_id: int, progress: TaskProgress) -> dict:
        """Resolve a suggestion or a reservation atomically with the task and its parent."""
        self.event_repo.lock_calendar(user_id)
        subtask = progress.source_type == "subtask"
        source = (self.subtask_repo if subtask else self.task_repo).get(id=progress.source_id)
        task = source.task if source and subtask else source
        if not task or task.project.user_id != user_id:
            raise ValueError("找不到对应的项目任务")
        event = None
        if progress.event_id:
            event = self.event_repo.get(id=progress.event_id)
            if (not event or event.user_id != user_id or event.source_id != source.id
                    or self._resolve_event_source(event)[0] != progress.source_type
                    or event.status not in (EventStatus.PENDING, EventStatus.IN_PROGRESS)):
                raise ValueError("日程已变化，请刷新后重试。")
        else:
            suggestion = EventCreate(
                user_id=user_id, title=source.title, description=source.description,
                source_type=progress.source_type, source_id=source.id,
                start_time=progress.start_time, end_time=progress.end_time,
            )
            self._validate_task_placement(suggestion)
            if progress.action == "undo_defer":
                if source.defer_until != progress.expected_defer_until:
                    raise ValueError("推迟时间已变化，保留当前安排。")
                self._ensure_available(user_id, progress.start_time, progress.end_time)
            elif source.defer_until and progress.start_time < source.defer_until:
                raise ValueError("任务已推迟，请刷新后重试。")
            if progress.action == "complete":
                event = EventDB(**suggestion.model_dump())
                self.db.add(event)
                self.db.flush()

        complete = progress.action == "complete"
        if complete:
            apply = self.task_service.apply_subtask_status if subtask else self.task_service.apply_task_status
            apply(source, TaskStatus.COMPLETED, current_event_id=event.id)
            for key, value in self._status_updates(event, EventStatus.COMPLETED).items():
                setattr(event, key, value)
        else:
            if task.status == TaskStatus.COMPLETED or source.status == TaskStatus.COMPLETED:
                raise ValueError("任务已完成，请刷新后重试。")
            if progress.action == "remaining":
                source.remaining_minutes = progress.remaining_minutes
                apply = self.task_service.apply_subtask_status if subtask else self.task_service.apply_task_status
                apply(source, TaskStatus.IN_PROGRESS)
            source.defer_until = progress.defer_until
            if event:
                # Release this slot only. Historical work stays visible as a partial record.
                if (event.work_log or {}).get("elapsed_seconds"):
                    event.status = EventStatus.COMPLETED
                    event.work_log = {**event.work_log, "resumed_at": None, "completion": "segment"}
                else:
                    event.status = EventStatus.CANCELED
                    if event.work_log:
                        event.work_log = {**event.work_log, "resumed_at": None}
        self.db.commit()
        if event:
            self._refresh_daily_stats_for_date(user_id=user_id, target_date=event.start_time.date())
        return {
            "action": progress.action, "event_id": event.id if event else None,
            "remaining_minutes": source.remaining_minutes, "defer_until": source.defer_until,
            **(self._check_phase_completion_for_event(event) if complete else {}),
        }

    def _check_phase_completion_for_event(self, event: EventDB) -> Dict[str, Any]:
        """当日程任务完成时，检查所属阶段是否所有任务已全部完成，以便前端提示进入下一阶段。"""
        source_id = getattr(event, "source_id", None)
        if source_id is None:
            return {}
        resolved_type, parent_task_id = self._resolve_event_source(event)
        target_task_id = source_id if resolved_type == SourceType.TASK.value else parent_task_id
        if not target_task_id:
            return {}
        db_task = self.task_repo.get(id=target_task_id)
        if not isinstance(db_task, TaskDB):
            return {}
        phase_id = getattr(db_task, "phase_id", None)
        project_id = getattr(db_task, "project_id", None)
        if not phase_id or not project_id:
            return {}
        project_tasks = self.task_repo.get_by_project(project_id=project_id)
        if not isinstance(project_tasks, list):
            return {}
        phase_tasks = [t for t in project_tasks if getattr(t, "phase_id", None) == phase_id]
        if not phase_tasks:
            return {}
        if all(self._normalize_status(getattr(t, "status", None)) == TaskStatus.COMPLETED.value for t in phase_tasks):
            phase_obj = getattr(db_task, "phase", None)
            return {
                "phase_completed": True,
                "completed_phase_id": phase_id,
                "completed_phase_title": getattr(phase_obj, "title", None) if phase_obj else None,
                "project_id": project_id,
            }
        return {}

    def create_schedule_event(
        self, event: EventCreate, user_id: int, idempotency_key: Optional[str] = None
    ) -> EventDB:
        if event.user_id != user_id:
            raise ValueError("event.user_id 与请求用户不一致")
        if event.end_time <= event.start_time:
            raise ValueError("结束时间须晚于开始时间")
        if event.source_type == SourceType.CUSTOM and (idempotency_key or "").startswith("inspiration:"):
            self.event_repo.lock_calendar(user_id)
            existing = self.event_repo.get_created_event(user_id, idempotency_key)
            if existing:
                return self._annotate_schedule_events([existing], [], {})[0]
            self._ensure_available(user_id, event.start_time, event.end_time)
        if event.source_type in (SourceType.TASK, SourceType.SUBTASK) and event.source_id is not None:
            self.event_repo.lock_calendar(user_id)
            if idempotency_key:
                existing = self.event_repo.get_created_event(user_id, idempotency_key)
                if (existing and existing.start_time.date() == event.start_time.date()
                        and existing.status != EventStatus.CANCELED and (existing.work_log or {}).get("completion") != "segment"):
                    return self._annotate_schedule_events([existing], [], {})[0]
                if existing:
                    idempotency_key = None
            self._validate_task_placement(event)
        created_event = (
            self.event_repo.create_once(event, idempotency_key)
            if idempotency_key
            else self.event_repo.create(obj_in=event)
        )
        self._refresh_daily_stats_for_date(user_id=user_id, target_date=created_event.start_time.date())
        return self._annotate_schedule_events([created_event], [], {})[0]

    def _validate_task_placement(self, event: EventCreate) -> None:
        is_subtask = event.source_type == SourceType.SUBTASK
        source = (self.subtask_repo if is_subtask else self.task_repo).get(id=event.source_id)
        task = getattr(source, "task", None) if is_subtask else source
        if not task or task.project.user_id != event.user_id:
            raise ValueError("找不到对应的项目任务")
        if source.status == TaskStatus.COMPLETED or task.status == TaskStatus.COMPLETED:
            raise ValueError("已完成的任务无需安排日程")
        if task.project.status != "in_progress":
            raise ValueError("请先将项目设为进行中")
        blockers = self.task_repo.get_blocking_task_titles([task.id]).get(task.id, [])
        if blockers:
            raise ValueError(f"请先完成前置任务：{'、'.join(blockers)}")
        if not is_subtask and task.subtasks:
            raise ValueError("此任务已拆分，请安排其中的子任务")
        placements = self.event_repo.get_open_placements(
            user_id=event.user_id, source_type=event.source_type, source_ids=[event.source_id],
            since=datetime.combine(min(date.today(), event.start_time.date()), time.min),
        )
        if placements:
            raise ValueError(f"该任务已安排在 {placements[0].start_time:%m月%d日 %H:%M}，请修改原日程")

    def get_schedule_event(self, event_id: int) -> Optional[EventDB]:
        return self.event_repo.get(id=event_id)

    def get_all_schedule_events_by_user(self, user_id: int) -> List[EventDB]:
        return self.event_repo.get_by_user(user_id=user_id)

    def get_project_events(self, project_id: int, user_id: int) -> List[EventDB]:
        return self.event_repo.get_by_project(project_id=project_id, user_id=user_id)

    def _ensure_available(self, user_id: int, start: datetime, end: datetime, except_id: Optional[int] = None):
        events = self.event_repo.get_by_user_and_date_range(user_id=user_id, start_time=start, end_time=end)
        for event in events:
            if event.id == except_id or event.status == EventStatus.CANCELED:
                continue
            if event.status == EventStatus.COMPLETED and event.source_type in (SourceType.TASK, SourceType.SUBTASK):
                continue
            if event.start_time < end and event.end_time > start:
                raise ValueError("时段已被占用，保留当前安排。")

    def update_schedule_event(self, event_id: int, event_update: EventUpdate, user_id: int) -> Optional[EventDB]:
        self.event_repo.lock_calendar(user_id)
        db_event = self.event_repo.get(id=event_id)
        if not db_event or db_event.user_id != user_id:
            return None
        original_date = db_event.start_time.date() if db_event.start_time else None
        update_data = event_update.model_dump(exclude_unset=True)
        expected = (update_data.pop("expected_start_time", None), update_data.pop("expected_end_time", None))
        guarded = any(expected)
        if guarded and (expected != (db_event.start_time, db_event.end_time)
                        or db_event.status not in (EventStatus.PENDING, EventStatus.IN_PROGRESS)):
            raise ValueError("日程已变化，保留当前安排。")
        if "start_time" in update_data or "end_time" in update_data:
            start = update_data.get("start_time", db_event.start_time)
            end = update_data.get("end_time", db_event.end_time)
            if start is None or end is None or end <= start:
                raise ValueError("结束时间须晚于开始时间")
            if guarded:
                self._ensure_available(user_id, start, end, event_id)

        target_status: Optional[EventStatus] = None
        if "status" in update_data and update_data["status"] is not None:
            target_status = self._normalize_event_status(update_data["status"])
            update_data.update(self._status_updates(db_event, target_status))

        updated_event = self._update_event(db_event, update_data)

        if original_date:
            self._refresh_daily_stats_for_date(user_id=user_id, target_date=original_date)
        if updated_event and updated_event.start_time:
            updated_date = updated_event.start_time.date()
            if updated_date != original_date:
                self._refresh_daily_stats_for_date(user_id=user_id, target_date=updated_date)
        return self._annotate_schedule_events([updated_event], [], {})[0] if updated_event else None

    def delete_schedule_event(self, event_id: int, user_id: int, only_unstarted: bool = False) -> Optional[EventDB]:
        self.event_repo.lock_calendar(user_id)
        db_event = self.event_repo.get(id=event_id)
        if not db_event or db_event.user_id != user_id:
            return None
        if only_unstarted and (
            db_event.status != EventStatus.PENDING or db_event.actual_start_time
            or db_event.source_type not in (SourceType.TASK, SourceType.SUBTASK)
            or (db_event.work_log or {}).get("elapsed_seconds")
        ):
            raise ValueError("只能解除尚未开始的项目任务，请刷新日程。")
        original_date = db_event.start_time.date() if db_event.start_time else None
        deleted_event = self.event_repo.remove(id=event_id)
        if original_date:
            self._refresh_daily_stats_for_date(user_id=user_id, target_date=original_date)
        return deleted_event

    def decompose_task(
        self,
        task_title: str,
        task_description: str,
        user_id: int = 1,
    ) -> List[Dict[str, Any]]:
        client, model_name = self._resolve_llm_runtime(user_id=user_id)
        if not client:
            return []

        from app.services.llm_config_resolver import resolve_user_persona_block

        persona_block = resolve_user_persona_block(self.db, user_id=user_id)
        persona_suffix = f"\n\n{persona_block}" if persona_block else ""
        prompt = (
            "你是一名擅长任务拆解的项目规划助手。"
            "请把下面的任务拆解为一组具体、可执行的子任务。"
            "每个子任务的预计时长应在 15 到 90 分钟之间。"
            "你必须只返回一个 JSON 对象，且只能包含键 \"subtasks\"。"
            "subtasks 的值必须是数组，数组中的每一项都必须包含 "
            "\"title\"、\"description\" 和 \"estimated_duration_minutes\"。"
            "所有 title 和 description 都必须使用简体中文。"
            "除非是无法避免的专有名词，否则不要输出英文。"
            "description 必须针对该子任务本身，不能重复父任务描述。"
            "示例："
            "{\"subtasks\": [{\"title\": \"梳理需求要点\", \"description\": \"阅读任务说明并整理出关键约束与目标。\", \"estimated_duration_minutes\": 45}]}"
            f"{persona_suffix}"
            f"\n\n任务标题：{task_title}\n任务描述：{task_description}"
        )

        try:
            response = complete_with_inspiration_tools(
                client.chat.completions.create, self.db, user_id,
                model=model_name or settings.openai_model,
                messages=[{"role": "user", "content": prompt}],
                response_format={"type": "json_object"},
                temperature=0.2,
            )
            content = response.choices[0].message.content
            if content:
                subtasks_data = json.loads(content)
                return subtasks_data.get("subtasks", [])
            return []
        except Exception:
            return []

    def decompose_task_for_scheduling(
        self,
        task_id: int,
        user_id: Optional[int] = None,
    ) -> Optional[TaskDecompositionResponse]:
        task = self.task_repo.get_with_subtasks(id=task_id)
        if not task:
            return None

        owner_id = getattr(getattr(task, "project", None), "user_id", None)
        if user_id is not None and owner_id != user_id:
            return None
        resolved_user_id = user_id or owner_id or 1
        created_subtasks: List[SubtaskDB] = []
        used_fallback_blocks = False

        if not task.subtasks:
            ai_subtasks = self.decompose_task(
                task.title,
                task.description or "",
                user_id=resolved_user_id,
            )
            if ai_subtasks:
                for index, item in enumerate(ai_subtasks[:MAX_SUBTASKS_PER_DECOMPOSITION], start=1):
                    estimated_minutes = max(int(item.get("estimated_duration_minutes", DEFAULT_TEMP_BLOCK_MINUTES)), 15)
                    created_subtasks.append(
                        self.subtask_repo.create(
                            obj_in=CreateSubtaskRequest(
                                task_id=task.id,
                                title=item.get("title") or f"{task.title} - 子任务 {index}",
                                description=(
                                    item.get("description")
                                    or item.get("detail")
                                    or item.get("details")
                                    or f"围绕「{item.get('title') or task.title}」完成该子步骤。"
                                ),
                                estimated_hours=round(estimated_minutes / 60, 2),
                                order=index,
                            )
                        )
                    )
            else:
                used_fallback_blocks = True

        refreshed_task = self.task_repo.get_with_subtasks(id=task_id)
        if not refreshed_task:
            return None

        return TaskDecompositionResponse(
            task=db_task_to_model(refreshed_task, with_subtasks=True),
            created_subtasks=[db_subtask_to_model(subtask) for subtask in created_subtasks],
            used_fallback_blocks=used_fallback_blocks,
        )

    def _compute_occupied_hours_by_date(
        self,
        events: List[Any],
        start_date: date,
        horizon_days: int,
    ) -> Dict[date, float]:
        occupied_hours: Dict[date, float] = {}
        end_date = start_date + timedelta(days=horizon_days - 1)
        for event in events:
            event_status = getattr(getattr(event, "status", None), "value", getattr(event, "status", None))
            if str(event_status or "").lower() == EventStatus.CANCELED.value:
                continue
            start_dt = getattr(event, "start_time", None)
            end_dt = getattr(event, "end_time", None)
            if not start_dt or not end_dt or end_dt <= start_dt:
                continue

            cursor_date = max(start_dt.date(), start_date)
            last_date = min(end_dt.date(), end_date)
            while cursor_date <= last_date:
                day_start = datetime.combine(cursor_date, time.min)
                day_end = datetime.combine(cursor_date + timedelta(days=1), time.min)
                overlap_start = max(start_dt, day_start)
                overlap_end = min(end_dt, day_end)
                if overlap_end > overlap_start:
                    hours = (overlap_end - overlap_start).total_seconds() / 3600
                    occupied_hours[cursor_date] = occupied_hours.get(cursor_date, 0.0) + hours
                cursor_date += timedelta(days=1)
        return occupied_hours

    def generate_project_timeline(self, user_id: int, days: int = DEFAULT_TIMELINE_DAYS) -> ProjectTimelineResponse:
        horizon_days = max(1, min(days, 30))
        projects = self.project_repo.get_user_projects_with_tasks(user_id, status="in_progress")
        if not isinstance(projects, (list, tuple)):
            projects = []
        preferences_by_day = self._build_preferences_map(user_id)
        backlog_summary: List[dict] = []
        project_workloads: List[dict] = []

        for project in projects:
            remaining_hours = self._calculate_project_remaining_hours(project)
            project_priority = self._normalize_priority(getattr(project.priority, "value", project.priority))
            days_left = self._days_until(getattr(project, "end_date", None))
            urgency_score = 1 / max(days_left, 1) if days_left is not None else 0.05
            project_workloads.append(
                {
                    "project": project,
                    "remaining_hours": remaining_hours,
                    "priority_weight": PRIORITY_WEIGHT.get(project_priority, 2.0),
                    "days_left": days_left,
                    "urgency_score": urgency_score,
                }
            )
            backlog_summary.append(
                {
                    "project_id": project.id,
                    "project_name": project.name,
                    "remaining_hours": round(remaining_hours, 2),
                    "priority": project_priority,
                    "days_left": days_left,
                }
            )

        current_date = date.today()
        horizon_start = datetime.combine(current_date, time.min)
        horizon_end = datetime.combine(current_date + timedelta(days=horizon_days - 1), time.max)
        existing_events = self.event_repo.get_by_user_and_date_range(
            user_id=user_id,
            start_time=horizon_start,
            end_time=horizon_end,
        )
        if not isinstance(existing_events, (list, tuple)):
            existing_events = []
        occupied_hours_by_date = self._compute_occupied_hours_by_date(
            existing_events,
            current_date,
            horizon_days,
        )

        timeline: List[ProjectTimelineDay] = []

        for offset in range(horizon_days):
            target_date = current_date + timedelta(days=offset)
            day_pref = self._get_day_preference(preferences_by_day, target_date)
            raw_capacity_hours = self._get_day_capacity_hours(day_pref)
            occupied_hours = occupied_hours_by_date.get(target_date, 0.0)
            available_capacity_hours = max(raw_capacity_hours - occupied_hours, 0.0)
            if available_capacity_hours <= 0 or not project_workloads:
                timeline.append(
                    ProjectTimelineDay(
                        date=target_date,
                        primary_project_allocated_hours=0.0,
                        allocated_hours=0.0,
                        remaining_capacity_hours=round(available_capacity_hours, 2),
                    )
                )
                continue

            ranked_projects = sorted(
                project_workloads,
                key=lambda item: self._score_project_for_date(item["project"], item["remaining_hours"], target_date),
                reverse=True,
            )
            allocated_hours = 0.0
            primary_project = None
            primary_project_allocated_hours = 0.0
            supporting_ids: List[int] = []

            for workload in ranked_projects:
                if workload["remaining_hours"] <= 0 or available_capacity_hours <= allocated_hours:
                    continue
                assignable = min(workload["remaining_hours"], available_capacity_hours - allocated_hours)
                if assignable <= 0:
                    continue
                workload["remaining_hours"] -= assignable
                allocated_hours += assignable
                if primary_project is None:
                    primary_project = workload["project"]
                    primary_project_allocated_hours = assignable
                else:
                    supporting_ids.append(workload["project"].id)

            timeline.append(
                ProjectTimelineDay(
                    date=target_date,
                    primary_project_id=getattr(primary_project, "id", None),
                    primary_project_name=getattr(primary_project, "name", None),
                    primary_project_allocated_hours=round(primary_project_allocated_hours, 2),
                    allocated_hours=round(allocated_hours, 2),
                    remaining_capacity_hours=round(max(available_capacity_hours - allocated_hours, 0), 2),
                    supporting_project_ids=supporting_ids,
                )
            )

        return ProjectTimelineResponse(
            user_id=user_id,
            days=horizon_days,
            generated_at=datetime.now(),
            timeline=timeline,
            backlog_summary=backlog_summary,
        )

    def _internal_generate_daily_schedule(
        self,
        user_id: int,
        schedule_date: date,
        force_workday: bool = False,
        not_before: Optional[datetime] = None,
    ) -> GeneratedScheduleResult:
        start_of_day = datetime.combine(schedule_date, datetime.min.time())
        end_of_day = datetime.combine(schedule_date, datetime.max.time())

        preferences_by_day = self._build_preferences_map(user_id)
        original_day_pref = self._get_day_preference(preferences_by_day, schedule_date)
        rest_day_override_applied = force_workday and self._is_rest_day(original_day_pref)
        day_pref = self._get_effective_day_preference(
            original_day_pref,
            force_workday=force_workday,
        )

        candidates, summary = self._build_schedule_candidates(
            user_id,
            schedule_date,
            day_pref,
        )
        # Candidate preparation may split a task with AI. Lock only while checking and saving the plan.
        self.event_repo.lock_calendar(user_id)
        booked = self._booked_task_sources(user_id, schedule_date)
        if candidates:
            unfinished = self.task_repo.get_uncompleted_task_ids(user_id=user_id)
            subtasks = self.subtask_repo.get_by_ids(ids=[item.source_id for item in candidates if item.is_subtask])
            candidates = [
                item for item in candidates
                if (item.parent_task_id if item.is_subtask else item.source_id) in unfinished
                and (item.source_type, item.source_id) not in booked
                and (not item.is_subtask or (
                    (subtask := subtasks.get(item.source_id)) and subtask.status != TaskStatus.COMPLETED
                ))
            ]
        existing_events = self.event_repo.get_by_user_and_date_range(
            user_id=user_id, start_time=start_of_day, end_time=end_of_day,
        )
        # Planned times are local wall times. The device may be in a different zone from the server.
        earliest = not_before.replace(tzinfo=None) if not_before else start_of_day
        habit_events_to_create = [
            habit for habit in self._generate_habit_events(user_id, schedule_date, existing_events)
            if habit.start_time >= earliest
        ]
        all_current_events = sorted(existing_events + habit_events_to_create, key=lambda event: event.start_time)
        summary["forced_workday"] = rest_day_override_applied
        free_slots = [
            (max(start, earliest), end)
            for start, end in self._find_free_time_slots(all_current_events, schedule_date, day_pref)
            if end > earliest
        ]
        has_work_windows = not self._is_rest_day(day_pref) and bool(self._build_work_windows(schedule_date, day_pref))
        booked_tasks = [
            event for event in existing_events
            if event.source_type in (SourceType.TASK, SourceType.SUBTASK)
        ]
        used_hours = self._compute_occupied_hours_by_date(booked_tasks, schedule_date, 1).get(schedule_date, 0)
        capacity = max(0, self._get_day_capacity_hours(day_pref) - used_hours)
        summary["habit_count"] = len(habit_events_to_create)
        scheduled_events_to_create, summary = self._schedule_candidates_in_slots(
            user_id=user_id,
            schedule_date=schedule_date,
            candidates=candidates,
            free_slots=free_slots,
            summary=summary,
            has_work_windows=has_work_windows,
            remaining_capacity=timedelta(hours=capacity),
        )

        all_events_to_create = habit_events_to_create + scheduled_events_to_create
        created_events = []
        if all_events_to_create:
            created_events = self.event_repo.create_multi(events_in=all_events_to_create)

        final_events = self.event_repo.get_by_user_and_date_range(
            user_id=user_id, start_time=start_of_day, end_time=end_of_day
        )
        annotated_events = self._annotate_schedule_events(final_events, created_events, summary)
        self._refresh_daily_stats_for_date(user_id=user_id, target_date=schedule_date)
        return GeneratedScheduleResult(
            user_id=user_id,
            schedule_date=schedule_date,
            events=annotated_events,
            scheduling_summary=summary,
        )

    def _refresh_daily_stats_for_date(self, *, user_id: int, target_date: date) -> None:
        try:
            self.daily_stats_service.calculate_and_update_stats(user_id=user_id, stats_date=target_date)
        except Exception as error:
            logger.warning("刷新每日统计失败 (user_id=%s, date=%s): %s", user_id, target_date, error)

    def _generate_habit_events(
        self, user_id: int, target_date: date, existing_events: List[EventDB]
    ) -> List[EventCreate]:
        user_habits = self.habit_repo.get_habits_for_date(user_id=user_id, target_date=target_date)
        habit_events: List[EventCreate] = []

        for habit in user_habits:
            start_time = datetime.combine(target_date, habit.start_time)
            end_time = datetime.combine(target_date, habit.end_time)

            has_conflict = any(
                (event.source_type == SourceType.HABIT and event.source_id == habit.id)
                or (event.status != EventStatus.CANCELED and event.start_time < end_time and event.end_time > start_time)
                for event in [*existing_events, *habit_events]
            )
            if has_conflict:
                continue

            habit_events.append(
                EventCreate(
                    user_id=user_id,
                    title=habit.name,
                    description=habit.description,
                    start_time=start_time,
                    end_time=end_time,
                    source_type=SourceType.HABIT,
                    status=EventStatus.PENDING,
                    source_id=habit.id,
                )
            )

        return habit_events

    def _booked_task_sources(self, user_id: int, schedule_date: date) -> set[tuple[str, int]]:
        task_ids, subtask_ids = self.task_repo.get_scheduled_source_ids(
            user_id=user_id, from_date=min(date.today(), schedule_date),
        )
        return {(SourceType.TASK.value, task_id) for task_id in task_ids} | {
            (SourceType.SUBTASK.value, subtask_id) for subtask_id in subtask_ids
        }

    def _build_schedule_candidates(
        self,
        user_id: int,
        schedule_date: date,
        day_pref: DayPreferences,
    ) -> Tuple[List[ScheduleCandidate], Dict[str, Any]]:
        pending_tasks = self.task_repo.get_uncompleted_tasks(user_id=user_id)
        blockers = self.task_repo.get_blocking_task_titles([task.id for task in pending_tasks])
        already_scheduled_keys = self._booked_task_sources(user_id, schedule_date)
        day_capacity_hours = self._get_day_capacity_hours(day_pref)
        timeline = self.generate_project_timeline(user_id=user_id, days=DEFAULT_TIMELINE_DAYS)
        day_focus = next((item for item in timeline.timeline if item.date == schedule_date), None)

        candidates: List[ScheduleCandidate] = []
        blocked_count = 0
        decomposed_count = 0
        fallback_count = 0
        auto_decomposition_attempts = 0

        for task in pending_tasks:
            prerequisites = blockers.get(task.id, [])
            dependency_blocked = bool(prerequisites)
            dependency_reason = f"等待 {'、'.join(prerequisites)}" if prerequisites else None
            project = getattr(task, "project", None)
            if project is None and getattr(task, "project_id", None):
                project = self.project_repo.get(task.project_id)
            project_priority = self._normalize_priority(
                getattr(project.priority, "value", getattr(project, "priority", None)) if project else None
            )
            project_end_date = getattr(project, "end_date", None) if project else None
            project_name = getattr(project, "name", None) if project else None

            if (SourceType.TASK.value, task.id) in already_scheduled_keys:
                continue

            if dependency_blocked:
                blocked_count += 1

            open_subtasks = [
                subtask for subtask in getattr(task, "subtasks", [])
                if self._normalize_status(subtask.status) != TaskStatus.COMPLETED.value
                and (SourceType.SUBTASK.value, subtask.id) not in already_scheduled_keys
            ]
            if open_subtasks:
                for subtask in open_subtasks:
                    candidates.append(
                        ScheduleCandidate(
                            source_type="subtask",
                            source_id=subtask.id,
                            title=subtask.title,
                            description=subtask.description,
                            estimated_hours=self._remaining_hours(subtask),
                            defer_until=getattr(subtask, "defer_until", None),
                            project_id=task.project_id,
                            project_name=project_name,
                            project_priority=project_priority,
                            project_end_date=project_end_date,
                            parent_task_id=task.id,
                            order=subtask.order,
                            scheduling_status="dependency_blocked" if dependency_blocked else "pending",
                            scheduling_reason=dependency_reason,
                            dependency_blocked=dependency_blocked,
                            is_subtask=True,
                        )
                    )
                continue

            if getattr(task, "subtasks", []):
                continue

            estimated_minutes = int(round(self._remaining_hours(task) * 60))
            if not dependency_blocked and not getattr(task, "remaining_minutes", None) and estimated_minutes > DEFAULT_DECOMPOSITION_THRESHOLD_MINUTES:
                fallback_reason = "AI 拆分失败，回退为临时工作块"
                if auto_decomposition_attempts < MAX_AUTO_DECOMPOSITIONS_PER_RUN:
                    auto_decomposition_attempts += 1
                    decomposition_result = self.decompose_task_for_scheduling(task.id, user_id=user_id)
                    if decomposition_result and decomposition_result.created_subtasks:
                        decomposed_count += 1
                        refreshed_task = self.task_repo.get_with_subtasks(id=task.id)
                        refreshed_subtasks = [
                            subtask for subtask in getattr(refreshed_task, "subtasks", [])
                            if self._normalize_status(subtask.status) != TaskStatus.COMPLETED.value
                        ]
                        for subtask in refreshed_subtasks:
                            candidates.append(
                                ScheduleCandidate(
                                    source_type="subtask",
                                    source_id=subtask.id,
                                    title=subtask.title,
                                    description=subtask.description,
                                    estimated_hours=self._remaining_hours(subtask),
                                    defer_until=getattr(subtask, "defer_until", None),
                                    project_id=task.project_id,
                                    project_name=project_name,
                                    project_priority=project_priority,
                                    project_end_date=project_end_date,
                                    parent_task_id=task.id,
                                    order=subtask.order,
                                    scheduling_status="dependency_blocked" if dependency_blocked else "pending",
                                    scheduling_reason=dependency_reason,
                                    dependency_blocked=dependency_blocked,
                                    is_subtask=True,
                                )
                            )
                        continue
                else:
                    fallback_reason = "本次排程跳过额外 AI 拆分，回退为临时工作块"

                fallback_count += 1
                block_hours = max(DEFAULT_TEMP_BLOCK_MINUTES / 60, min(self._remaining_hours(task), day_capacity_hours or 1))
                candidates.append(
                    ScheduleCandidate(
                        source_type=SourceType.TASK,
                        source_id=task.id,
                        title=task.title,
                        description=task.description,
                        estimated_hours=block_hours,
                        defer_until=getattr(task, "defer_until", None),
                        project_id=task.project_id,
                        project_name=project_name,
                        project_priority=project_priority,
                        project_end_date=project_end_date,
                        parent_task_id=task.id,
                        order=task.order,
                        scheduling_status="needs_decomposition" if not dependency_blocked else "dependency_blocked",
                        scheduling_reason=dependency_reason or fallback_reason,
                        requires_decomposition=not dependency_blocked,
                        dependency_blocked=dependency_blocked,
                    )
                )
                continue

            candidates.append(
                ScheduleCandidate(
                    source_type=SourceType.TASK,
                    source_id=task.id,
                    title=task.title,
                    description=task.description,
                    estimated_hours=self._remaining_hours(task),
                    defer_until=getattr(task, "defer_until", None),
                    project_id=task.project_id,
                    project_name=project_name,
                    project_priority=project_priority,
                    project_end_date=project_end_date,
                    parent_task_id=task.id,
                    order=task.order,
                    scheduling_status="dependency_blocked" if dependency_blocked else "pending",
                    scheduling_reason=dependency_reason,
                    dependency_blocked=dependency_blocked,
                )
            )

        ranked_candidates = sorted(
            candidates,
            key=lambda candidate: self._score_candidate(candidate, schedule_date, day_focus),
            reverse=True,
        )

        focus_project_id = getattr(day_focus, "primary_project_id", None)
        focus_project_name = getattr(day_focus, "primary_project_name", None)
        focus_target_hours = self._resolve_focus_target_hours(day_focus, day_capacity_hours)

        summary = {
            "scheduled_count": 0,
            "blocked_count": blocked_count,
            "needs_decomposition_count": sum(1 for candidate in ranked_candidates if candidate.requires_decomposition),
            "overflow_count": 0,
            "non_workday_count": 0,
            "decomposed_tasks_count": decomposed_count,
            "fallback_blocks_count": fallback_count,
            "day_capacity_hours": round(day_capacity_hours, 2),
            "focus_project_id": focus_project_id,
            "focus_project_name": focus_project_name,
            "focus_project_target_hours": round(focus_target_hours, 2),
            "focus_project_scheduled_hours": 0.0,
            "unscheduled": [],
        }
        return ranked_candidates, summary

    def _resolve_focus_target_hours(
        self,
        day_focus: Optional[ProjectTimelineDay],
        day_capacity_hours: float,
    ) -> float:
        if day_focus is None or getattr(day_focus, "primary_project_id", None) is None:
            return 0.0
        primary_hours = getattr(day_focus, "primary_project_allocated_hours", None)
        if primary_hours is not None:
            return max(float(primary_hours), 0.0)
        allocated_hours = getattr(day_focus, "allocated_hours", None)
        if allocated_hours is not None and float(allocated_hours) > 0:
            return float(allocated_hours)
        return max(float(day_capacity_hours), 0.0)

    def _schedule_candidates_in_slots(
        self,
        user_id: int,
        schedule_date: date,
        candidates: List[ScheduleCandidate],
        free_slots: List[Tuple[datetime, datetime]],
        summary: Dict[str, Any],
        has_work_windows: bool = True,
        remaining_capacity: Optional[timedelta] = None,
    ) -> Tuple[List[EventCreate], Dict[str, Any]]:
        task_events: List[EventCreate] = []
        summary.setdefault("focus_project_target_hours", 0.0)
        summary.setdefault("focus_project_scheduled_hours", 0.0)

        ready_candidates: List[ScheduleCandidate] = []
        for candidate in candidates:
            if candidate.dependency_blocked:
                summary["unscheduled"].append(
                    {
                        "source_type": "subtask" if candidate.is_subtask else candidate.source_type,
                        "source_id": candidate.source_id,
                        "title": candidate.title,
                        "status": "dependency_blocked",
                        "reason": candidate.scheduling_reason or "存在前置任务未完成",
                        "project_id": candidate.project_id,
                    }
                )
            else:
                ready_candidates.append(candidate)

        def try_place(candidate: ScheduleCandidate) -> bool:
            nonlocal remaining_capacity
            duration = timedelta(minutes=max(int(round(candidate.estimated_hours * 60)), 15))
            for index, (slot_start, slot_end) in enumerate(free_slots):
                slot_start = max(slot_start, candidate.defer_until or slot_start)
                if slot_start + duration > slot_end or (remaining_capacity is not None and duration > remaining_capacity):
                    continue

                task_events.append(
                    EventCreate(
                        user_id=user_id,
                        title=candidate.title,
                        description=candidate.description,
                        start_time=slot_start,
                        end_time=slot_start + duration,
                        source_type=SourceType.SUBTASK if candidate.is_subtask else SourceType.TASK,
                        status=EventStatus.PENDING,
                        source_id=candidate.source_id,
                    )
                )

                next_slot_start = slot_start + duration + timedelta(minutes=DEFAULT_BUFFER_MINUTES)
                free_slots[index] = (min(next_slot_start, slot_end), slot_end)
                if remaining_capacity is not None:
                    remaining_capacity -= duration
                summary["scheduled_count"] += 1
                return True

            # 长任务弹性适配：仅对超过 2 小时（或标记待拆分）的大块任务，若单段空窗略短但 >= 60 分钟，切入可执行专注工作块
            min_chunk = timedelta(minutes=DEFAULT_TEMP_BLOCK_MINUTES)
            if (
                duration > timedelta(minutes=DEFAULT_DECOMPOSITION_THRESHOLD_MINUTES)
                or candidate.requires_decomposition
            ):
                best_index = None
                best_span = timedelta(0)
                for index, (slot_start, slot_end) in enumerate(free_slots):
                    span = slot_end - max(slot_start, candidate.defer_until or slot_start)
                    if remaining_capacity is not None:
                        span = min(span, remaining_capacity)
                    if span >= min_chunk and span > best_span:
                        best_span = span
                        best_index = index
                if best_index is not None:
                    slot_start, slot_end = free_slots[best_index]
                    slot_start = max(slot_start, candidate.defer_until or slot_start)
                    chunk_duration = min(best_span, duration)
                    task_events.append(
                        EventCreate(
                            user_id=user_id,
                            title=candidate.title,
                            description=candidate.description,
                            start_time=slot_start,
                            end_time=slot_start + chunk_duration,
                            source_type=SourceType.SUBTASK if candidate.is_subtask else SourceType.TASK,
                            status=EventStatus.PENDING,
                            source_id=candidate.source_id,
                        )
                    )
                    next_slot_start = slot_start + chunk_duration + timedelta(minutes=DEFAULT_BUFFER_MINUTES)
                    free_slots[best_index] = (min(next_slot_start, slot_end), slot_end)
                    if remaining_capacity is not None:
                        remaining_capacity -= chunk_duration
                    summary["scheduled_count"] += 1
                    return True
            return False

        focus_project_id = summary.get("focus_project_id")
        focus_target_hours = float(summary.get("focus_project_target_hours") or 0.0)
        unplaced_candidates: List[ScheduleCandidate] = []

        if focus_project_id is not None:
            focus_candidates = [c for c in ready_candidates if c.project_id == focus_project_id]
            other_candidates = [c for c in ready_candidates if c.project_id != focus_project_id]
            focus_scheduled_hours = 0.0
            deferred_focus_candidates: List[ScheduleCandidate] = []

            # 分层 1：当天主推项目优先占满目标配额（或耗尽）
            for candidate in focus_candidates:
                candidate_hours = max(int(round(candidate.estimated_hours * 60)), 15) / 60.0
                if focus_target_hours > 0 and focus_scheduled_hours >= focus_target_hours - 1e-6:
                    deferred_focus_candidates.append(candidate)
                    continue
                if (
                    focus_target_hours > 0
                    and focus_scheduled_hours > 0
                    and focus_scheduled_hours + candidate_hours > focus_target_hours + 1e-6
                ):
                    deferred_focus_candidates.append(candidate)
                    continue

                if try_place(candidate):
                    focus_scheduled_hours += (task_events[-1].end_time - task_events[-1].start_time).total_seconds() / 3600
                else:
                    unplaced_candidates.append(candidate)

            # 分层 2：剩余空闲时段由辅助/其他项目按综合评分补位
            for candidate in other_candidates:
                if not try_place(candidate):
                    unplaced_candidates.append(candidate)

            # 分层 3：若仍存在空余时段，再回填主推项目超出配额的候选
            for candidate in deferred_focus_candidates:
                if try_place(candidate):
                    focus_scheduled_hours += (task_events[-1].end_time - task_events[-1].start_time).total_seconds() / 3600
                else:
                    unplaced_candidates.append(candidate)

            summary["focus_project_scheduled_hours"] = round(focus_scheduled_hours, 2)
        else:
            for candidate in ready_candidates:
                if not try_place(candidate):
                    unplaced_candidates.append(candidate)

        for candidate in unplaced_candidates:
            unscheduled_status = "overflow" if has_work_windows else "non_workday"
            unscheduled_reason = "当天容量不足" if has_work_windows else "当天未配置可用工作时段"
            summary_key = "overflow_count" if has_work_windows else "non_workday_count"
            summary[summary_key] += 1
            summary["unscheduled"].append(
                {
                    "source_type": "subtask" if candidate.is_subtask else candidate.source_type,
                    "source_id": candidate.source_id,
                    "title": candidate.title,
                    "status": unscheduled_status,
                    "reason": unscheduled_reason,
                    "project_id": candidate.project_id,
                }
            )

        return task_events, summary

    def _find_free_time_slots(
        self,
        events: List[Any],
        schedule_date: date,
        day_pref: DayPreferences,
    ) -> List[Tuple[datetime, datetime]]:
        work_windows = self._build_work_windows(schedule_date, day_pref)
        busy_ranges = self._build_busy_ranges(events, schedule_date, day_pref)
        free_slots: List[Tuple[datetime, datetime]] = []

        for window_start, window_end in work_windows:
            current_time = window_start
            overlapping_busy = [
                (busy_start, busy_end)
                for busy_start, busy_end in busy_ranges
                if busy_start < window_end and busy_end > window_start
            ]
            overlapping_busy.sort(key=lambda item: item[0])

            for busy_start, busy_end in overlapping_busy:
                if busy_start > current_time:
                    free_slots.append((current_time, busy_start))
                current_time = max(current_time, busy_end)

            if current_time < window_end:
                free_slots.append((current_time, window_end))

        return [slot for slot in free_slots if slot[1] - slot[0] >= timedelta(minutes=15)]

    def _prefetch_event_sources(
        self,
        events: List[Any],
    ) -> Tuple[Optional[Dict[int, Any]], Optional[Dict[int, Any]]]:
        """批量预取事件关联的 task / subtask，避免逐事件 N+1 查询；Mock 场景自动回退。"""
        task_candidate_ids: List[int] = []
        subtask_candidate_ids: List[int] = []

        for event in events:
            source_id = getattr(event, "source_id", None)
            if source_id is None:
                continue
            normalized_source_type = normalize_source_type(getattr(event, "source_type", None))
            if normalized_source_type == SourceType.SUBTASK.value:
                subtask_candidate_ids.append(source_id)
            elif normalized_source_type == SourceType.TASK.value:
                task_candidate_ids.append(source_id)

        tasks_by_id: Optional[Dict[int, Any]] = None
        subtasks_by_id: Optional[Dict[int, Any]] = None

        if task_candidate_ids:
            if not hasattr(self.task_repo, "get_by_ids"):
                return None, None
            fetched_tasks = self.task_repo.get_by_ids(ids=task_candidate_ids)
            if not isinstance(fetched_tasks, dict):
                return None, None
            tasks_by_id = fetched_tasks
            missing_task_ids = [item_id for item_id in task_candidate_ids if item_id not in tasks_by_id]
            subtask_candidate_ids.extend(missing_task_ids)
        else:
            tasks_by_id = {}

        if subtask_candidate_ids:
            if not hasattr(self.subtask_repo, "get_by_ids"):
                return tasks_by_id, None
            fetched_subtasks = self.subtask_repo.get_by_ids(ids=subtask_candidate_ids)
            if not isinstance(fetched_subtasks, dict):
                return tasks_by_id, None
            subtasks_by_id = fetched_subtasks
        else:
            subtasks_by_id = {}

        return tasks_by_id, subtasks_by_id

    def _resolve_event_source(
        self,
        event: Any,
        tasks_by_id: Optional[Dict[int, Any]] = None,
        subtasks_by_id: Optional[Dict[int, Any]] = None,
    ) -> Tuple[str, Optional[int]]:
        """解析事件真实来源类型与父任务 ID，兼容字符串大小写与历史 task 误标兜底。"""
        normalized_source_type = normalize_source_type(getattr(event, "source_type", None))
        source_id = getattr(event, "source_id", None)
        parent_task_id = None
        resolved_source_type = normalized_source_type

        if source_id is not None:
            if normalized_source_type == SourceType.SUBTASK.value:
                subtask = (
                    subtasks_by_id.get(source_id)
                    if subtasks_by_id is not None
                    else self.subtask_repo.get(id=source_id)
                )
                parent_task_id = getattr(subtask, "task_id", None)
                resolved_source_type = SourceType.SUBTASK.value
            elif normalized_source_type == SourceType.TASK.value:
                existing_task = (
                    tasks_by_id.get(source_id)
                    if tasks_by_id is not None
                    else self.task_repo.get(id=source_id)
                )
                if not existing_task:
                    subtask = (
                        subtasks_by_id.get(source_id)
                        if subtasks_by_id is not None
                        else self.subtask_repo.get(id=source_id)
                    )
                    if subtask:
                        resolved_source_type = SourceType.SUBTASK.value
                        parent_task_id = getattr(subtask, "task_id", None)

        return resolved_source_type, parent_task_id

    def _annotate_schedule_events(
        self,
        final_events: List[EventDB],
        created_events: List[EventDB],
        summary: Dict[str, Any],
    ) -> List[Any]:
        created_map = {
            (normalize_source_type(getattr(event, "source_type", None)), event.source_id): event
            for event in created_events
            if getattr(event, "source_id", None) is not None
        }
        tasks_by_id, subtasks_by_id = self._prefetch_event_sources(final_events)
        launch_tasks = dict(tasks_by_id or {})
        parent_ids = {
            subtask.task_id for subtask in (subtasks_by_id or {}).values()
            if isinstance(subtask, SubtaskDB) and subtask.task_id not in launch_tasks
        }
        if parent_ids:
            launch_tasks.update(self.task_repo.get_by_ids(ids=list(parent_ids)))
        result: List[Any] = []

        for event in final_events:
            normalized_source_type = normalize_source_type(getattr(event, "source_type", None))
            key = (normalized_source_type, event.source_id)
            scheduling_status = "scheduled" if key in created_map else None
            scheduling_reason = "已排入日程" if scheduling_status == "scheduled" else None
            resolved_source_type, parent_task_id = self._resolve_event_source(
                event,
                tasks_by_id=tasks_by_id,
                subtasks_by_id=subtasks_by_id,
            )

            event.resolved_source_type = resolved_source_type
            event.scheduling_status = scheduling_status
            event.scheduling_reason = scheduling_reason
            event.parent_task_id = parent_task_id
            task_id = event.source_id if resolved_source_type == SourceType.TASK.value else parent_task_id
            task = launch_tasks.get(task_id)
            task_project = getattr(task, "project", None) if isinstance(task, TaskDB) else None
            task_phase = getattr(task, "phase", None) if isinstance(task, TaskDB) else None
            event.project_id = getattr(task, "project_id", None) if isinstance(task, TaskDB) else None
            event.project_name = (
                getattr(task_project, "name", None)
                if task_project is not None and isinstance(getattr(task_project, "name", None), str)
                else None
            )
            event.phase_title = (
                getattr(task_phase, "title", None)
                if task_phase is not None and isinstance(getattr(task_phase, "title", None), str)
                else None
            )
            event.launch_link = (
                TaskLaunchLink.model_validate(task.launch_link)
                if isinstance(task, TaskDB) and task.launch_link and task.project.user_id == event.user_id
                else None
            )
            result.append(event)

        return result

    def _build_preferences_map(self, user_id: int) -> Dict[int, DayPreferences]:
        preferences = self.user_preferences_service.get_user_preferences(user_id)
        if not preferences:
            preferences = UserPreferencesV2(user_id=user_id, daily_preferences=[])
        return {pref.day_of_week: pref for pref in preferences.daily_preferences}

    def _get_day_preference(self, preferences_by_day: Dict[int, DayPreferences], target_date: date) -> DayPreferences:
        day_of_week = target_date.isoweekday()
        preference = preferences_by_day.get(day_of_week) or DayPreferences(
            day_of_week=day_of_week,
            is_workday=True,
            work_slots=[],
            break_slots=[],
            max_daily_hours=DEFAULT_MAX_DAILY_HOURS,
        )
        return preference.for_date(target_date)

    def _get_effective_day_preference(
        self,
        day_pref: DayPreferences,
        *,
        force_workday: bool,
    ) -> DayPreferences:
        if not force_workday or not self._is_rest_day(day_pref):
            return day_pref

        return DayPreferences(
            day_of_week=day_pref.day_of_week,
            is_workday=True,
            work_slots=[],
            break_slots=day_pref.break_slots,
            max_daily_hours=DEFAULT_MAX_DAILY_HOURS,
            notes=day_pref.notes,
        )

    def _is_rest_day(self, day_pref: DayPreferences) -> bool:
        if not day_pref.is_workday:
            return True
        if day_pref.max_daily_hours is not None and float(day_pref.max_daily_hours) <= 0:
            return True
        return False

    def _build_work_windows(self, schedule_date: date, day_pref: DayPreferences) -> List[Tuple[datetime, datetime]]:
        slots = [day_pref.flexible_window] if getattr(day_pref, "flexible_window", None) else day_pref.work_slots or []
        if not slots and day_pref.is_workday:
            slots = [
                {"start_time": DEFAULT_DAY_START, "end_time": DEFAULT_LUNCH_START},
                {"start_time": DEFAULT_LUNCH_END, "end_time": DEFAULT_DAY_END},
            ]

        windows: List[Tuple[datetime, datetime]] = []
        for slot in slots:
            start_value = slot.start_time if hasattr(slot, "start_time") else slot["start_time"]
            end_value = slot.end_time if hasattr(slot, "end_time") else slot["end_time"]
            start_dt = datetime.combine(schedule_date, self._coerce_time(start_value))
            end_dt = datetime.combine(schedule_date, self._coerce_time(end_value))
            if end_dt > start_dt:
                windows.append((start_dt, end_dt))
        # Overlapping work templates must not expose the same free minutes twice.
        merged: List[Tuple[datetime, datetime]] = []
        for start, end in sorted(windows):
            if merged and start <= merged[-1][1]:
                merged[-1] = (merged[-1][0], max(merged[-1][1], end))
            else:
                merged.append((start, end))
        return merged

    def _build_busy_ranges(
        self,
        events: List[Any],
        schedule_date: date,
        day_pref: DayPreferences,
    ) -> List[Tuple[datetime, datetime]]:
        busy_ranges: List[Tuple[datetime, datetime]] = []

        for event in events:
            if getattr(event, "status", None) == EventStatus.CANCELED:
                continue
            busy_start = event.start_time - timedelta(minutes=DEFAULT_BUFFER_MINUTES)
            busy_end = event.end_time + timedelta(minutes=DEFAULT_BUFFER_MINUTES)
            busy_ranges.append((busy_start, busy_end))

        breaks = day_pref.break_slots
        if not breaks and not getattr(day_pref, "flexible_window", None):
            breaks = [BreakTimeSlot(start_time=DEFAULT_LUNCH_START, end_time=DEFAULT_LUNCH_END)]
        for break_slot in breaks:
            start_value = break_slot.start_time if hasattr(break_slot, "start_time") else break_slot["start_time"]
            end_value = break_slot.end_time if hasattr(break_slot, "end_time") else break_slot["end_time"]
            start_dt = datetime.combine(schedule_date, self._coerce_time(start_value))
            end_dt = datetime.combine(schedule_date, self._coerce_time(end_value))
            if end_dt > start_dt:
                busy_ranges.append((start_dt, end_dt))

        busy_ranges.sort(key=lambda item: item[0])
        merged: List[Tuple[datetime, datetime]] = []
        for start_dt, end_dt in busy_ranges:
            if not merged or start_dt > merged[-1][1]:
                merged.append((start_dt, end_dt))
            else:
                merged[-1] = (merged[-1][0], max(merged[-1][1], end_dt))
        return merged

    def _get_day_capacity_hours(self, day_pref: DayPreferences) -> float:
        if not day_pref.is_workday:
            return 0.0
        if day_pref.max_daily_hours is not None:
            return float(day_pref.max_daily_hours)

        total_hours = 0.0
        for start_dt, end_dt in self._build_work_windows(date.today(), day_pref):
            total_hours += (end_dt - start_dt).total_seconds() / 3600
        return round(total_hours or DEFAULT_MAX_DAILY_HOURS, 2)

    def _score_candidate(
        self,
        candidate: ScheduleCandidate,
        schedule_date: date,
        day_focus: Optional[ProjectTimelineDay],
    ) -> float:
        days_left = self._days_until(candidate.project_end_date, from_date=schedule_date)
        urgency_score = 1 / max(days_left, 1) if days_left is not None else 0.05
        priority_score = PRIORITY_WEIGHT.get(candidate.project_priority or Priority.MEDIUM.value, 2.0)
        focus_bonus = 2.5 if day_focus and candidate.project_id == day_focus.primary_project_id else 0.0
        supporting_ids = getattr(day_focus, "supporting_project_ids", None) or []
        supporting_bonus = 1.0 if day_focus and candidate.project_id in supporting_ids else 0.0
        decomposition_penalty = -0.2 if candidate.requires_decomposition else 0.0
        order_bonus = max(0, 1 - ((candidate.order or 1) - 1) * 0.05)
        return (
            priority_score * 2
            + urgency_score * 10
            + focus_bonus
            + supporting_bonus
            + order_bonus
            + decomposition_penalty
        )

    def _score_project_for_date(self, project: Any, remaining_hours: float, target_date: date) -> float:
        project_priority = self._normalize_priority(getattr(project.priority, "value", project.priority))
        priority_score = PRIORITY_WEIGHT.get(project_priority, 2.0)
        days_left = self._days_until(getattr(project, "end_date", None), from_date=target_date)
        urgency_score = 1 / max(days_left, 1) if days_left is not None else 0.05
        return priority_score * 2 + urgency_score * 12 + min(remaining_hours, 8)

    def _remaining_hours(self, source: Any) -> float:
        minutes = getattr(source, "remaining_minutes", None)
        return minutes / 60 if isinstance(minutes, int) and minutes > 0 else self._to_float(source.estimated_hours, fallback=1.0)

    def _calculate_project_remaining_hours(self, project: Any) -> float:
        remaining = 0.0
        for task in getattr(project, "tasks", []) or []:
            task_status = self._normalize_status(task.status)
            if task_status == TaskStatus.COMPLETED.value:
                continue
            open_subtasks = [
                subtask for subtask in getattr(task, "subtasks", [])
                if self._normalize_status(subtask.status) != TaskStatus.COMPLETED.value
            ]
            if open_subtasks:
                remaining += sum(self._remaining_hours(subtask) for subtask in open_subtasks)
            else:
                remaining += self._remaining_hours(task)

        for phase in getattr(project, "phases", []) or []:
            if getattr(phase, "is_expanded", False):
                continue
            if self._normalize_status(getattr(phase, "status", None)) == TaskStatus.COMPLETED.value:
                continue
            remaining += max(self._to_float(getattr(phase, "estimated_hours", 0), fallback=0.0), 0.0)

        return round(remaining, 2)

    def _days_until(self, target_date: Optional[date], from_date: Optional[date] = None) -> Optional[int]:
        if not target_date:
            return None
        origin = from_date or date.today()
        return max((target_date - origin).days, 0)

    def _normalize_priority(self, priority: Any) -> str:
        if hasattr(priority, "value"):
            return priority.value
        return str(priority or Priority.MEDIUM.value).lower()

    def _normalize_status(self, status: Any) -> str:
        if hasattr(status, "value"):
            return status.value
        return str(status or TaskStatus.PENDING.value).lower()

    def _to_float(self, value: Any, fallback: float) -> float:
        if value is None:
            return fallback
        if isinstance(value, Decimal):
            return float(value)
        try:
            return float(value)
        except (TypeError, ValueError):
            return fallback

    def _coerce_time(self, value: Any) -> time:
        if isinstance(value, time):
            return value
        if isinstance(value, str):
            parts = value.split(":")
            hour = int(parts[0])
            minute = int(parts[1])
            second = int(parts[2]) if len(parts) > 2 else 0
            return time(hour, minute, second)
        raise TypeError("Invalid time value")
