"""灵感助手（idea-triage）专用的只读查询接口。

设计原则（配合前端 6 个细粒度工具）：
- **每个端点只返回一小块信息**，由助手自己决定调哪个、调几次，
  而不是一次性把项目 + 任务 + 日程全塞进提示词。
- 全部为只读 GET，不提供任何写操作。
- 字段做白名单投影：不含 success_metrics / ai_plan_data / learning_resources
  / 任务长描述 / 日程 description 等冗长或敏感字段。
"""

from __future__ import annotations

from datetime import date, datetime, time, timedelta
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Path, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.api.deps import get_current_user_id
from app.db.models.projectdb import ProjectDB
from app.db.repositories.event import EventRepository
from app.db.session import get_db
from app.models.common import ProjectStatus, TaskStatus

router = APIRouter()

# 每个端点都有自己的硬上限，保证单次返回足够小
MAX_PROJECTS = 12
MAX_TASKS = 12
MAX_DAYS = 14
MAX_EVENTS_PER_DAY = 10

_PROJECT_STATUS_LABELS = {
    ProjectStatus.PENDING.value: "未开始",
    ProjectStatus.IN_PROGRESS.value: "进行中",
    ProjectStatus.COMPLETED.value: "已完成",
}

_EVENT_STATUS_LABELS = {
    "pending": "待进行",
    "in_progress": "进行中",
    "completed": "已完成",
    "canceled": "已取消",
}


def _val(raw: object) -> str:
    return str(getattr(raw, "value", raw) or "")


def _truncate(text: Optional[str], limit: int) -> Optional[str]:
    if not text:
        return None
    normalized = " ".join(str(text).split())
    if not normalized:
        return None
    return normalized if len(normalized) <= limit else f"{normalized[: limit - 1].rstrip()}…"


def _project_status_label(raw: object) -> str:
    value = _val(raw)
    return _PROJECT_STATUS_LABELS.get(value, value or "未知")


def _event_status_label(raw: object) -> str:
    value = _val(raw)
    return _EVENT_STATUS_LABELS.get(value, value or "未知")


def _pending_task_titles(db_project: ProjectDB, limit: int) -> List[str]:
    tasks = sorted(
        getattr(db_project, "tasks", None) or [],
        key=lambda t: (getattr(t, "order", 0) or 0, getattr(t, "id", 0) or 0),
    )
    titles = [
        _truncate(getattr(task, "title", None), 60)
        for task in tasks
        if _val(getattr(task, "status", None)) != TaskStatus.COMPLETED.value
    ]
    return [title for title in titles if title][:limit]


def _current_phase(db_project: ProjectDB) -> Optional[str]:
    phases = sorted(
        getattr(db_project, "phases", None) or [],
        key=lambda p: (getattr(p, "order", 0) or 0, getattr(p, "id", 0) or 0),
    )
    for phase in phases:
        if _val(getattr(phase, "status", None)) != "completed":
            title = _truncate(getattr(phase, "title", None), 40)
            if title:
                return title
    return None


# ---------------------------------------------------------------- 响应模型


class ProjectBrief(BaseModel):
    """项目概览：只有做「要不要新建/并入」判断所需的最少字段。"""

    id: int
    name: str
    status: str
    progress: float = 0.0


class ProjectListResponse(BaseModel):
    projects: List[ProjectBrief] = Field(default_factory=list)
    total: int = 0
    has_more: bool = False


class ProjectDetail(BaseModel):
    """单个项目的详情：阶段、剩余任务量、少量待办标题。"""

    id: int
    name: str
    description: Optional[str] = None
    status: str
    priority: str
    project_type: str
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    total_tasks: int = 0
    completed_tasks: int = 0
    pending_tasks: int = 0
    progress: float = 0.0
    current_phase: Optional[str] = None
    pending_task_titles: List[str] = Field(default_factory=list)


class TaskBrief(BaseModel):
    id: int
    title: str
    status: str
    phase_title: Optional[str] = None
    estimated_hours: Optional[float] = None


class TaskListResponse(BaseModel):
    project_id: int
    project_name: str
    tasks: List[TaskBrief] = Field(default_factory=list)
    total: int = 0
    has_more: bool = False


class DayLoad(BaseModel):
    """一天的负载摘要，不含具体事件明细。"""

    date: date
    event_count: int = 0
    busy_hours: float = 0.0
    titles: List[str] = Field(default_factory=list, description="最多 2 条事件标题示例")


class ScheduleOverviewResponse(BaseModel):
    start_date: date
    days: int
    total_events: int = 0
    busiest_date: Optional[date] = None
    daily: List[DayLoad] = Field(default_factory=list)


class EventBrief(BaseModel):
    title: str
    start_time: datetime
    end_time: datetime
    status: str


class DayScheduleResponse(BaseModel):
    date: date
    events: List[EventBrief] = Field(default_factory=list)
    total: int = 0
    busy_hours: float = 0.0


# ---------------------------------------------------------------- 端点


@router.get(
    "/projects",
    response_model=ProjectListResponse,
    summary="项目概览列表（细粒度工具 1）",
)
def list_projects(
    status: Optional[str] = Query(None, description="按状态过滤：pending / in_progress / completed"),
    keyword: Optional[str] = Query(None, description="按名称关键词过滤"),
    limit: int = Query(8, ge=1, le=MAX_PROJECTS),
    db: Session = Depends(get_db),
    user_id: int = Depends(get_current_user_id),
) -> ProjectListResponse:
    """只返回 id / 名称 / 状态 / 进度，让助手先看清「有哪些项目」。"""

    query = db.query(ProjectDB).filter(ProjectDB.user_id == user_id)
    if status:
        query = query.filter(ProjectDB.status == status)
    if keyword:
        query = query.filter(ProjectDB.name.ilike(f"%{keyword}%"))

    rows = (
        query.order_by(ProjectDB.updated_at.desc(), ProjectDB.id.desc())
        .limit(limit + 1)
        .all()
    )
    has_more = len(rows) > limit
    rows = rows[:limit]

    projects = []
    for item in rows:
        tasks = list(getattr(item, "tasks", None) or [])
        total = len(tasks)
        done = sum(1 for t in tasks if _val(getattr(t, "status", None)) == TaskStatus.COMPLETED.value)
        projects.append(
            ProjectBrief(
                id=item.id,
                name=_truncate(getattr(item, "name", None), 60) or "未命名项目",
                status=_project_status_label(getattr(item, "status", None)),
                progress=round((done / total) * 100, 1) if total else 0.0,
            )
        )

    return ProjectListResponse(projects=projects, total=len(projects), has_more=has_more)


@router.get(
    "/projects/{project_id}",
    response_model=ProjectDetail,
    summary="单个项目详情（细粒度工具 2）",
)
def get_project_detail(
    project_id: int = Path(..., ge=1),
    pending_preview: int = Query(5, ge=0, le=8, description="附带几条待办标题"),
    db: Session = Depends(get_db),
    user_id: int = Depends(get_current_user_id),
) -> ProjectDetail:
    """确认某个项目细节：目标、阶段、剩余任务量、少量待办。"""

    db_project = (
        db.query(ProjectDB)
        .filter(ProjectDB.id == project_id, ProjectDB.user_id == user_id)
        .first()
    )
    if not db_project:
        raise HTTPException(status_code=404, detail="未找到该项目")

    tasks = list(getattr(db_project, "tasks", None) or [])
    total = len(tasks)
    done = sum(1 for t in tasks if _val(getattr(t, "status", None)) == TaskStatus.COMPLETED.value)

    return ProjectDetail(
        id=db_project.id,
        name=_truncate(getattr(db_project, "name", None), 80) or "未命名项目",
        description=_truncate(getattr(db_project, "description", None), 160),
        status=_project_status_label(getattr(db_project, "status", None)),
        priority=_val(getattr(db_project, "priority", None)) or "medium",
        project_type=_val(getattr(db_project, "type", None)) or "other",
        start_date=getattr(db_project, "start_date", None),
        end_date=getattr(db_project, "end_date", None),
        total_tasks=total,
        completed_tasks=done,
        pending_tasks=total - done,
        progress=round((done / total) * 100, 1) if total else 0.0,
        current_phase=_current_phase(db_project),
        pending_task_titles=_pending_task_titles(db_project, pending_preview),
    )


@router.get(
    "/projects/{project_id}/tasks",
    response_model=TaskListResponse,
    summary="某项目的任务列表（细粒度工具 3）",
)
def list_project_tasks(
    project_id: int = Path(..., ge=1),
    only_pending: bool = Query(True, description="是否只看未完成任务"),
    limit: int = Query(8, ge=1, le=MAX_TASKS),
    db: Session = Depends(get_db),
    user_id: int = Depends(get_current_user_id),
) -> TaskListResponse:
    """项目里还剩哪些具体任务，判断新想法能否作为一条任务挂进去。"""

    db_project = (
        db.query(ProjectDB)
        .filter(ProjectDB.id == project_id, ProjectDB.user_id == user_id)
        .first()
    )
    if not db_project:
        raise HTTPException(status_code=404, detail="未找到该项目")

    tasks = sorted(
        getattr(db_project, "tasks", None) or [],
        key=lambda t: (getattr(t, "order", 0) or 0, getattr(t, "id", 0) or 0),
    )
    if only_pending:
        tasks = [t for t in tasks if _val(getattr(t, "status", None)) != TaskStatus.COMPLETED.value]

    has_more = len(tasks) > limit
    tasks = tasks[:limit]

    phase_titles = {
        getattr(p, "id", None): _truncate(getattr(p, "title", None), 30)
        for p in (getattr(db_project, "phases", None) or [])
    }

    return TaskListResponse(
        project_id=db_project.id,
        project_name=_truncate(getattr(db_project, "name", None), 60) or "未命名项目",
        tasks=[
            TaskBrief(
                id=task.id,
                title=_truncate(getattr(task, "title", None), 60) or "未命名任务",
                status=_val(getattr(task, "status", None)) or "pending",
                phase_title=phase_titles.get(getattr(task, "phase_id", None)),
                estimated_hours=getattr(task, "estimated_hours", None),
            )
            for task in tasks
        ],
        total=len(tasks),
        has_more=has_more,
    )


@router.get(
    "/schedule/overview",
    response_model=ScheduleOverviewResponse,
    summary="日程负载概览（细粒度工具 4）",
)
def get_schedule_overview(
    start_date: Optional[date] = Query(None, description="起始日期，默认今天"),
    days: int = Query(7, ge=1, le=MAX_DAYS),
    db: Session = Depends(get_db),
    user_id: int = Depends(get_current_user_id),
) -> ScheduleOverviewResponse:
    """按天聚合的忙碌程度：哪几天已被占、哪几天还空着。不含事件明细。"""

    first_day = start_date or date.today()
    window_start = datetime.combine(first_day, time.min)
    window_end = datetime.combine(first_day + timedelta(days=days - 1), time.max)

    repo = EventRepository(db)
    rows = repo.get_by_user_and_date_range(
        user_id=user_id, start_time=window_start, end_time=window_end
    )

    buckets: dict = {first_day + timedelta(days=i): [] for i in range(days)}
    for event in rows or []:
        start = getattr(event, "start_time", None)
        if not isinstance(start, datetime):
            continue
        buckets.setdefault(start.date(), []).append(event)

    daily: List[DayLoad] = []
    total_events = 0
    busiest_date = None
    busiest_hours = -1.0
    for day in sorted(buckets):
        if day < first_day or day > first_day + timedelta(days=days - 1):
            continue
        events = buckets[day]
        busy = 0.0
        for event in events:
            start, end = getattr(event, "start_time", None), getattr(event, "end_time", None)
            if isinstance(start, datetime) and isinstance(end, datetime):
                busy += max((end - start).total_seconds() / 3600, 0)
        total_events += len(events)
        titles = [
            _truncate(getattr(e, "title", None), 24) or "未命名日程" for e in events[:2]
        ]
        daily.append(
            DayLoad(
                date=day,
                event_count=len(events),
                busy_hours=round(busy, 1),
                titles=titles,
            )
        )
        if busy > busiest_hours:
            busiest_hours, busiest_date = busy, day

    return ScheduleOverviewResponse(
        start_date=first_day,
        days=days,
        total_events=total_events,
        busiest_date=busiest_date,
        daily=daily,
    )


@router.get(
    "/schedule/day",
    response_model=DayScheduleResponse,
    summary="某一天的日程明细（细粒度工具 5）",
)
def get_day_schedule(
    day: Optional[date] = Query(None, alias="date", description="查看哪一天，默认今天"),
    db: Session = Depends(get_db),
    user_id: int = Depends(get_current_user_id),
) -> DayScheduleResponse:
    """只查一天的具体事件，用于确认某个日期到底有没有空。"""

    target = day or date.today()
    window_start = datetime.combine(target, time.min)
    window_end = datetime.combine(target, time.max)

    repo = EventRepository(db)
    rows = repo.get_by_user_and_date_range(
        user_id=user_id, start_time=window_start, end_time=window_end
    )

    events = sorted(
        rows or [],
        key=lambda e: (getattr(e, "start_time", None) or window_start, getattr(e, "id", 0) or 0),
    )
    has_more = len(events) > MAX_EVENTS_PER_DAY
    events = events[:MAX_EVENTS_PER_DAY]

    busy = 0.0
    briefs: List[EventBrief] = []
    for event in events:
        start, end = getattr(event, "start_time", None), getattr(event, "end_time", None)
        if isinstance(start, datetime) and isinstance(end, datetime):
            busy += max((end - start).total_seconds() / 3600, 0)
        briefs.append(
            EventBrief(
                title=_truncate(getattr(event, "title", None), 60) or "未命名日程",
                start_time=start,
                end_time=end,
                status=_event_status_label(getattr(event, "status", None)),
            )
        )

    return DayScheduleResponse(
        date=target,
        events=briefs,
        total=len(briefs) + (1 if has_more else 0),
        busy_hours=round(busy, 1),
    )
