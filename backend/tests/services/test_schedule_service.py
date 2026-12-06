import pytest
from datetime import date, datetime, time, timedelta
from types import SimpleNamespace
from unittest.mock import Mock

from pytest_mock import MockerFixture
from sqlalchemy.orm import Session

from app.db.models.projectdb import ProjectDB, TaskDB
from app.db.models.userdb import UserDB
from app.models.common import EventStatus, Priority, ProjectStatus, TaskStatus, ProjectType, SourceType
from app.models.schedule import ScheduleCandidate
from app.models.user_preferences_improved import DayPreferences, UserPreferencesV2
from app.services.schedule_service import ScheduleService


@pytest.fixture
def db_session(mocker: MockerFixture) -> Session:
    """Creates a mocked SQLAlchemy session."""
    return mocker.MagicMock(spec=Session)


@pytest.fixture
def schedule_service(db_session: Session, mocker: MockerFixture) -> ScheduleService:
    """Provides a ScheduleService instance with mocked repositories."""
    # Mock the repository classes themselves.
    mock_event_repo_class = mocker.patch('app.services.schedule_service.EventRepository')
    mock_habit_repo_class = mocker.patch('app.services.schedule_service.HabitRepository')
    mock_task_repo_class = mocker.patch('app.services.schedule_service.TaskRepository')
    mock_project_repo_class = mocker.patch('app.services.schedule_service.ProjectRepository')
    mock_subtask_repo_class = mocker.patch('app.services.schedule_service.SubtaskRepository')

    # Instantiate the service. This will use the mocked classes.
    service = ScheduleService(db_session=db_session)

    # Now, the attributes on the service are mock instances. We can configure them.
    service.event_repo = mock_event_repo_class.return_value
    service.habit_repo = mock_habit_repo_class.return_value
    service.task_repo = mock_task_repo_class.return_value
    service.project_repo = mock_project_repo_class.return_value
    service.subtask_repo = mock_subtask_repo_class.return_value
    service.user_preferences_service.get_user_preferences = mocker.Mock(return_value=None)
    service.generate_project_timeline = mocker.Mock(
        return_value=SimpleNamespace(timeline=[], backlog_summary=[], user_id=1, days=14, generated_at=datetime.now())
    )
    service.task_repo.get_uncompleted_task_ids.return_value = set()
    service.task_repo.get_scheduled_source_ids.return_value = (set(), set())
    service.task_repo.get_blocking_task_titles.return_value = {}
    service.project_repo.get.return_value = None
    service.subtask_repo.get.return_value = None

    return service


@pytest.fixture
def test_user(db_session: Session):
    """Creates a dummy user and commits to the mocked DB."""
    user = UserDB(
            id=1,
            username="testuser",
            email="test@example.com",
        )
    db_session.query.return_value.filter.return_value.first.return_value = user
    return user

@pytest.fixture
def test_project(db_session: Session, test_user: UserDB):
    project = ProjectDB(
        id=1,
        user_id=test_user.id,
        name="Test Project",
        description="A project for testing purposes",
        priority=Priority.HIGH,
        status=ProjectStatus.IN_PROGRESS,
        type=ProjectType.WORK,
        start_date=date(2024, 1, 1),
        end_date=date(2024, 12, 31),
    )
    db_session.add(project)
    db_session.commit()
    return project


@pytest.fixture
def test_task(db_session: Session, test_project: ProjectDB):
    """Creates a dummy task linked to the test project."""
    task = TaskDB(
        id=1,
        project_id=test_project.id,
        title="Test Task",
        description="A task for testing schedule creation",
        status=TaskStatus.PENDING,
        estimated_hours=2.0,
    )
    return task

def test_create_daily_schedule_with_existing_task(
    mocker,
    schedule_service: ScheduleService,
    db_session: Session,
    test_user: UserDB,
    test_project: ProjectDB,
    test_task: TaskDB,
):
    """
    Tests that the schedule service can create a daily schedule using an existing task.
    """
    schedule_date = date(2024, 5, 20)

    # Mock the return value for getting uncompleted tasks
    schedule_service.task_repo.get_uncompleted_tasks.return_value = [test_task]
    schedule_service.task_repo.get_uncompleted_task_ids.return_value = {test_task.id}
    test_task.project = test_project
    schedule_service.project_repo.get.return_value = SimpleNamespace(
        id=test_project.id,
        name="Test Project",
        priority=Priority.HIGH,
        end_date=date(2024, 12, 31),
    )

    # Mock the return value for existing events (return empty list)
    schedule_service.event_repo.get_by_user_and_date_range.return_value = []
    
    # Mock the habit generation to return no habits
    schedule_service.habit_repo.get_habits_for_date.return_value = []

    # Because we merged the create_multi calls, we only need to mock the final get call.
    # The created events will be based on the input to the single create_multi call.
    created_event_mock = mocker.MagicMock()
    created_event_mock.id = 1
    created_event_mock.user_id = test_user.id
    created_event_mock.title = test_task.title
    created_event_mock.description = test_task.description
    created_event_mock.start_time = datetime.combine(schedule_date, time(8, 0))
    created_event_mock.end_time = created_event_mock.start_time + timedelta(hours=2)
    created_event_mock.status = 'PENDING'
    created_event_mock.source_type = 'TASK'
    created_event_mock.source_id = test_task.id

    # The first call gets existing events (none), the second call gets the final schedule.
    schedule_service.event_repo.get_by_user_and_date_range.side_effect = [
        [],  # No existing events
        [created_event_mock] # Final schedule includes the new task event
    ]

    # Call the method to be tested
    result = schedule_service._internal_generate_daily_schedule(user_id=test_user.id, schedule_date=schedule_date)

    # Assertions
    assert result.user_id == test_user.id
    assert len(result.events) == 1
    event = result.events[0]
    assert event.title == test_task.title
    assert event.source_type == 'TASK'
    assert event.source_id == test_task.id
    assert event.start_time.date() == schedule_date

    # Verify that create_multi was called once with the correct event
    schedule_service.event_repo.create_multi.assert_called_once()
    call_args = schedule_service.event_repo.create_multi.call_args
    assert 'events_in' in call_args.kwargs
    events_in_list = call_args.kwargs['events_in']
    assert len(events_in_list) == 1
    created_event = events_in_list[0]
    assert created_event.title == test_task.title
    assert created_event.source_type == SourceType.TASK
    assert created_event.source_id == test_task.id


def test_generate_habit_events_uses_habit_name(schedule_service: ScheduleService, test_user: UserDB):
    schedule_date = date(2026, 5, 3)
    habit = SimpleNamespace(
        id=31,
        user_id=test_user.id,
        name="晨间复盘",
        description="回顾昨天并安排今天",
        start_time=time(9, 0),
        end_time=time(9, 30),
    )
    schedule_service.habit_repo.get_habits_for_date.return_value = [habit]

    generated_events = schedule_service._generate_habit_events(
        user_id=test_user.id,
        target_date=schedule_date,
        existing_events=[],
    )

    schedule_service.habit_repo.get_habits_for_date.assert_called_once_with(
        user_id=test_user.id,
        target_date=schedule_date,
    )
    assert len(generated_events) == 1
    generated_event = generated_events[0]
    assert generated_event.title == "晨间复盘"
    assert generated_event.description == "回顾昨天并安排今天"
    assert generated_event.source_type == SourceType.HABIT
    assert generated_event.status == EventStatus.PENDING
    assert generated_event.source_id == 31
    assert generated_event.start_time == datetime.combine(schedule_date, time(9, 0))
    assert generated_event.end_time == datetime.combine(schedule_date, time(9, 30))


def test_find_free_time_slots_uses_user_template_and_breaks(schedule_service: ScheduleService):
    schedule_date = date(2026, 5, 5)
    day_pref = SimpleNamespace(
        is_workday=True,
        work_slots=[
            SimpleNamespace(start_time=time(9, 0), end_time=time(12, 0)),
            SimpleNamespace(start_time=time(14, 0), end_time=time(18, 0)),
        ],
        break_slots=[SimpleNamespace(start_time=time(10, 0), end_time=time(10, 30))],
        max_daily_hours=7.0,
    )
    existing_event = SimpleNamespace(
        start_time=datetime.combine(schedule_date, time(15, 0)),
        end_time=datetime.combine(schedule_date, time(16, 0)),
    )

    free_slots = schedule_service._find_free_time_slots([existing_event], schedule_date, day_pref)

    assert free_slots[0] == (
        datetime.combine(schedule_date, time(9, 0)),
        datetime.combine(schedule_date, time(10, 0)),
    )
    assert free_slots[1] == (
        datetime.combine(schedule_date, time(10, 30)),
        datetime.combine(schedule_date, time(12, 0)),
    )
    assert free_slots[2] == (
        datetime.combine(schedule_date, time(14, 0)),
        datetime.combine(schedule_date, time(14, 45)),
    )
    assert free_slots[3] == (
        datetime.combine(schedule_date, time(16, 15)),
        datetime.combine(schedule_date, time(18, 0)),
    )


def test_schedule_candidates_marks_overflow(schedule_service: ScheduleService, test_user: UserDB):
    schedule_date = date(2026, 5, 5)
    candidate = ScheduleCandidate(
        source_type=SourceType.TASK.value,
        source_id=99,
        title='超出容量任务',
        description='desc',
        estimated_hours=2,
        project_id=1,
        dependency_blocked=False,
        is_subtask=False,
    )
    summary = {
        "scheduled_count": 0,
        "blocked_count": 0,
        "needs_decomposition_count": 0,
        "overflow_count": 0,
        "decomposed_tasks_count": 0,
        "fallback_blocks_count": 0,
        "day_capacity_hours": 1.0,
        "focus_project_id": None,
        "focus_project_name": None,
        "unscheduled": [],
    }

    events, updated_summary = schedule_service._schedule_candidates_in_slots(
        user_id=test_user.id,
        schedule_date=schedule_date,
        candidates=[candidate],
        free_slots=[(datetime.combine(schedule_date, time(9, 0)), datetime.combine(schedule_date, time(10, 0)))],
        summary=summary,
    )

    assert events == []
    assert updated_summary["overflow_count"] == 1
    assert updated_summary["unscheduled"][0]["status"] == "overflow"


def test_decompose_task_uses_subtask_specific_description(schedule_service: ScheduleService, mocker: MockerFixture):
    parent_task = SimpleNamespace(
        id=9,
        title="父任务",
        description="父任务总描述",
        subtasks=[],
    )
    refreshed_task = SimpleNamespace(
        id=9,
        project_id=2,
        title="父任务",
        description="父任务总描述",
        status=TaskStatus.PENDING.value,
        estimated_hours=4.0,
        order=1,
        learning_resources=None,
        created_at=datetime.now(),
        updated_at=datetime.now(),
        subtasks=[
            SimpleNamespace(
                id=91,
                task_id=9,
                title="子任务A",
                description="先搭环境并验证工具链",
                status=TaskStatus.PENDING.value,
                estimated_hours=1.0,
                order=1,
                created_at=datetime.now(),
                updated_at=datetime.now(),
            )
        ],
    )

    schedule_service.task_repo.get_with_subtasks.side_effect = [parent_task, refreshed_task]
    schedule_service.decompose_task = mocker.Mock(
        return_value=[
            {
                "title": "子任务A",
                "description": "先搭环境并验证工具链",
                "estimated_duration_minutes": 60,
            }
        ]
    )
    schedule_service.subtask_repo.create.return_value = refreshed_task.subtasks[0]

    result = schedule_service.decompose_task_for_scheduling(9)

    assert result is not None
    create_call = schedule_service.subtask_repo.create.call_args.kwargs["obj_in"]
    assert create_call.description == "先搭环境并验证工具链"


def test_decompose_task_for_scheduling_limits_created_subtasks(
    schedule_service: ScheduleService,
    mocker: MockerFixture,
):
    parent_task = SimpleNamespace(
        id=15,
        title="超长父任务",
        description="需要拆很多步",
        subtasks=[],
    )
    refreshed_task = SimpleNamespace(
        id=15,
        project_id=2,
        title="超长父任务",
        description="需要拆很多步",
        status=TaskStatus.PENDING.value,
        estimated_hours=10.0,
        order=1,
        learning_resources=None,
        created_at=datetime.now(),
        updated_at=datetime.now(),
        subtasks=[
            SimpleNamespace(
                id=150 + index,
                task_id=15,
                title=f"子任务{index}",
                description=f"步骤{index}",
                status=TaskStatus.PENDING.value,
                estimated_hours=1.0,
                order=index,
                created_at=datetime.now(),
                updated_at=datetime.now(),
            )
            for index in range(1, 6)
        ],
    )

    schedule_service.task_repo.get_with_subtasks.side_effect = [parent_task, refreshed_task]
    schedule_service.decompose_task = mocker.Mock(
        return_value=[
            {
                "title": f"子任务{index}",
                "description": f"步骤{index}",
                "estimated_duration_minutes": 45,
            }
            for index in range(1, 8)
        ]
    )
    schedule_service.subtask_repo.create.side_effect = refreshed_task.subtasks

    result = schedule_service.decompose_task_for_scheduling(15)

    assert result is not None
    assert schedule_service.subtask_repo.create.call_count == 5
    assert len(result.created_subtasks) == 5


def test_get_daily_schedule_by_date_marks_subtask_events(schedule_service: ScheduleService, test_user: UserDB):
    schedule_date = date(2026, 5, 3)
    event = SimpleNamespace(
        id=501,
        user_id=test_user.id,
        title="子任务事件",
        description="desc",
        start_time=datetime.combine(schedule_date, time(9, 0)),
        end_time=datetime.combine(schedule_date, time(10, 0)),
        source_type=SourceType.SUBTASK,
        source_id=88,
        status=EventStatus.PENDING,
        created_at=datetime.now(),
        updated_at=datetime.now(),
    )
    schedule_service.event_repo.get_by_user_and_date_range.return_value = [event]
    schedule_service.subtask_repo.get.return_value = SimpleNamespace(id=88, task_id=12)

    result = schedule_service.get_daily_schedule_by_date(test_user.id, schedule_date)

    assert result[0].resolved_source_type == "subtask"
    assert result[0].parent_task_id == 12


def test_get_daily_schedule_by_date_keeps_task_events_as_task(schedule_service: ScheduleService, test_user: UserDB):
    schedule_date = date(2026, 5, 3)
    event = SimpleNamespace(
        id=502,
        user_id=test_user.id,
        title="普通任务事件",
        description="desc",
        start_time=datetime.combine(schedule_date, time(11, 0)),
        end_time=datetime.combine(schedule_date, time(12, 0)),
        source_type=SourceType.TASK,
        source_id=88,
        status=EventStatus.PENDING,
        created_at=datetime.now(),
        updated_at=datetime.now(),
    )
    schedule_service.event_repo.get_by_user_and_date_range.return_value = [event]
    schedule_service.subtask_repo.get.return_value = SimpleNamespace(id=88, task_id=12)

    result = schedule_service.get_daily_schedule_by_date(test_user.id, schedule_date)

    assert result[0].resolved_source_type == "task"
    assert result[0].parent_task_id is None


def test_schedule_candidates_create_subtask_events_with_subtask_source_type(
    schedule_service: ScheduleService,
    test_user: UserDB,
):
    schedule_date = date(2026, 5, 3)
    summary = {
        "scheduled_count": 0,
        "blocked_count": 0,
        "needs_decomposition_count": 0,
        "overflow_count": 0,
        "decomposed_tasks_count": 0,
        "fallback_blocks_count": 0,
        "day_capacity_hours": 8.0,
        "focus_project_id": None,
        "focus_project_name": None,
        "unscheduled": [],
    }
    subtask_candidate = ScheduleCandidate(
        source_type=SourceType.SUBTASK.value,
        source_id=71,
        title="子任务事件",
        description="拆分事项",
        estimated_hours=1,
        project_id=4,
        parent_task_id=11,
        order=1,
        is_subtask=True,
    )

    events, updated_summary = schedule_service._schedule_candidates_in_slots(
        user_id=test_user.id,
        schedule_date=schedule_date,
        candidates=[subtask_candidate],
        free_slots=[(datetime.combine(schedule_date, time(9, 0)), datetime.combine(schedule_date, time(11, 0)))],
        summary=summary,
    )

    assert len(events) == 1
    assert events[0].source_type == SourceType.SUBTASK
    assert events[0].source_id == 71
    assert updated_summary["scheduled_count"] == 1


def test_build_schedule_candidates_limits_auto_decomposition_attempts(
    schedule_service: ScheduleService,
    test_user: UserDB,
):
    schedule_date = date(2026, 5, 3)
    day_pref = SimpleNamespace(
        is_workday=True,
        work_slots=[],
        break_slots=[],
        max_daily_hours=8.0,
    )
    first_task = SimpleNamespace(
        id=21,
        project_id=1,
        title="长任务一",
        description="desc1",
        status=TaskStatus.PENDING.value,
        estimated_hours=4.0,
        order=1,
        subtasks=[],
        project=None,
    )
    second_task = SimpleNamespace(
        id=22,
        project_id=1,
        title="长任务二",
        description="desc2",
        status=TaskStatus.PENDING.value,
        estimated_hours=5.0,
        order=2,
        subtasks=[],
        project=None,
    )

    schedule_service.task_repo.get_uncompleted_tasks.return_value = [first_task, second_task]
    refreshed_task = SimpleNamespace(
        id=21,
        subtasks=[
            SimpleNamespace(
                id=211,
                task_id=21,
                title="子任务 1",
                description="desc-sub",
                status=TaskStatus.PENDING.value,
                estimated_hours=1.0,
                order=1,
            )
        ],
    )
    schedule_service.decompose_task_for_scheduling = Mock(
        side_effect=[
            SimpleNamespace(created_subtasks=[SimpleNamespace(id=211)]),
        ]
    )
    schedule_service.task_repo.get_with_subtasks.return_value = refreshed_task

    candidates, summary = schedule_service._build_schedule_candidates(
        user_id=test_user.id,
        schedule_date=schedule_date,
        day_pref=day_pref,
    )

    assert schedule_service.decompose_task_for_scheduling.call_count == 1
    assert any(candidate.is_subtask for candidate in candidates)
    fallback_candidate = next(candidate for candidate in candidates if candidate.source_id == 22)
    assert fallback_candidate.requires_decomposition is True
    assert fallback_candidate.scheduling_reason == "本次排程跳过额外 AI 拆分，回退为临时工作块"
    assert summary["fallback_blocks_count"] == 1


def test_schedule_candidates_mark_non_workday_when_no_free_slots(
    schedule_service: ScheduleService,
    test_user: UserDB,
):
    schedule_date = date(2026, 5, 3)
    summary = {
        "scheduled_count": 0,
        "blocked_count": 0,
        "needs_decomposition_count": 0,
        "overflow_count": 0,
        "non_workday_count": 0,
        "decomposed_tasks_count": 0,
        "fallback_blocks_count": 0,
        "day_capacity_hours": 0.0,
        "focus_project_id": None,
        "focus_project_name": None,
        "unscheduled": [],
    }
    candidate = ScheduleCandidate(
        source_type=SourceType.SUBTASK.value,
        source_id=501,
        title="无时段任务",
        description="desc",
        estimated_hours=1,
        project_id=9,
        is_subtask=True,
    )

    events, updated_summary = schedule_service._schedule_candidates_in_slots(
        user_id=test_user.id,
        schedule_date=schedule_date,
        candidates=[candidate],
        free_slots=[],
        summary=summary,
        has_work_windows=False,
    )

    assert events == []
    assert updated_summary["overflow_count"] == 0
    assert updated_summary["non_workday_count"] == 1
    assert updated_summary["unscheduled"][0]["status"] == "non_workday"
    assert updated_summary["unscheduled"][0]["reason"] == "当天未配置可用工作时段"


def test_force_workday_uses_default_capacity_on_rest_day(schedule_service: ScheduleService):
    rest_day_pref = SimpleNamespace(
        day_of_week=7,
        is_workday=False,
        work_slots=[],
        break_slots=[],
        max_daily_hours=0.0,
        notes=None,
    )

    effective_pref = schedule_service._get_effective_day_preference(rest_day_pref, force_workday=True)

    assert effective_pref.is_workday is True
    assert float(effective_pref.max_daily_hours) == 8.0


def test_manage_task_timer_start_and_stop(schedule_service: ScheduleService, test_user: UserDB):
    schedule_date = date(2026, 5, 3)
    event = SimpleNamespace(
        id=910,
        user_id=test_user.id,
        source_id=12,
        source_type=SourceType.TASK,
        status=EventStatus.PENDING,
        actual_start_time=None,
        actual_end_time=None,
        start_time=datetime.combine(schedule_date, time(9, 0)),
        end_time=datetime.combine(schedule_date, time(10, 0)),
    )
    updated_start_event = SimpleNamespace(
        **{
            **event.__dict__,
            "status": EventStatus.IN_PROGRESS,
            "actual_start_time": datetime.combine(schedule_date, time(9, 5)),
            "actual_end_time": None,
        }
    )
    updated_stop_event = SimpleNamespace(
        **{
            **updated_start_event.__dict__,
            "status": EventStatus.COMPLETED,
            "actual_end_time": datetime.combine(schedule_date, time(9, 50)),
        }
    )
    schedule_service.event_repo.get_latest_by_source.return_value = event
    schedule_service.event_repo.update.side_effect = [updated_start_event, updated_stop_event]
    task = SimpleNamespace(id=12, status=TaskStatus.PENDING, project=SimpleNamespace(user_id=test_user.id), subtasks=[])
    schedule_service.task_repo.get.return_value = task

    start_result = schedule_service.manage_task_timer(task_id=12, user_id=test_user.id, action="start")
    assert task.status == TaskStatus.IN_PROGRESS
    stop_result = schedule_service.manage_task_timer(task_id=12, user_id=test_user.id, action="stop")

    assert start_result["event_status"] == EventStatus.IN_PROGRESS.value
    assert stop_result["event_status"] == EventStatus.COMPLETED.value
    assert stop_result["total_elapsed_minutes"] == 45
    assert task.status == TaskStatus.COMPLETED


def test_manage_habit_timer_start_and_stop(schedule_service: ScheduleService, test_user: UserDB):
    schedule_date = date(2026, 5, 3)
    event = SimpleNamespace(
        id=911,
        user_id=test_user.id,
        source_id=21,
        source_type=SourceType.HABIT,
        status=EventStatus.PENDING,
        actual_start_time=None,
        actual_end_time=None,
        start_time=datetime.combine(schedule_date, time(7, 0)),
        end_time=datetime.combine(schedule_date, time(8, 0)),
    )
    updated_start_event = SimpleNamespace(
        **{
            **event.__dict__,
            "status": EventStatus.IN_PROGRESS,
            "actual_start_time": datetime.combine(schedule_date, time(7, 5)),
            "actual_end_time": None,
        }
    )
    updated_stop_event = SimpleNamespace(
        **{
            **updated_start_event.__dict__,
            "status": EventStatus.COMPLETED,
            "actual_end_time": datetime.combine(schedule_date, time(7, 45)),
        }
    )

    schedule_service.event_repo.get_latest_by_source.side_effect = [event, event]
    schedule_service.event_repo.update.side_effect = [updated_start_event, updated_stop_event]

    start_result = schedule_service.manage_task_timer(
        task_id=21,
        user_id=test_user.id,
        action="start",
        source_type="habit",
    )
    stop_result = schedule_service.manage_task_timer(
        task_id=21,
        user_id=test_user.id,
        action="stop",
        source_type="habit",
    )

    assert start_result["event_status"] == EventStatus.IN_PROGRESS.value
    assert stop_result["event_status"] == EventStatus.COMPLETED.value
    assert stop_result["total_elapsed_minutes"] == 40
    schedule_service.task_repo.update_task_status.assert_not_called()


def test_tiered_daily_schedule_consumes_focus_project_quota_first(
    schedule_service: ScheduleService,
    test_user: UserDB,
):
    schedule_date = date(2026, 5, 6)
    focus_project_id = 10
    other_project_id = 20

    # 其他项目得分更高（URGENT + 到期当天），但当天主推项目是 project 10，配额 3.0 小时
    focus_candidates = [
        ScheduleCandidate(
            source_type=SourceType.TASK.value,
            source_id=101,
            title="主推任务A",
            estimated_hours=2.0,
            project_id=focus_project_id,
            project_name="主推项目",
            project_priority=Priority.LOW.value,
            order=1,
        ),
        ScheduleCandidate(
            source_type=SourceType.TASK.value,
            source_id=102,
            title="主推任务B",
            estimated_hours=2.0,
            project_id=focus_project_id,
            project_name="主推项目",
            project_priority=Priority.LOW.value,
            order=2,
        ),
    ]
    other_candidate = ScheduleCandidate(
        source_type=SourceType.TASK.value,
        source_id=201,
        title="紧急他项任务",
        estimated_hours=2.0,
        project_id=other_project_id,
        project_name="其他项目",
        project_priority=Priority.URGENT.value,
        project_end_date=schedule_date,
        order=1,
    )

    summary = {
        "scheduled_count": 0,
        "blocked_count": 0,
        "needs_decomposition_count": 0,
        "overflow_count": 0,
        "non_workday_count": 0,
        "decomposed_tasks_count": 0,
        "fallback_blocks_count": 0,
        "day_capacity_hours": 5.0,
        "focus_project_id": focus_project_id,
        "focus_project_name": "主推项目",
        "focus_project_target_hours": 3.0,
        "focus_project_scheduled_hours": 0.0,
        "unscheduled": [],
    }
    free_slots = [
        (datetime.combine(schedule_date, time(9, 0)), datetime.combine(schedule_date, time(13, 30))),
    ]

    events, updated_summary = schedule_service._schedule_candidates_in_slots(
        user_id=test_user.id,
        schedule_date=schedule_date,
        candidates=[other_candidate, *focus_candidates],
        free_slots=free_slots,
        summary=summary,
    )

    assert [event.source_id for event in events] == [101, 201]
    assert updated_summary["focus_project_id"] == focus_project_id
    assert updated_summary["focus_project_target_hours"] == 3.0
    assert updated_summary["focus_project_scheduled_hours"] == 2.0
    assert updated_summary["overflow_count"] == 1


def test_generate_project_timeline_preloads_and_deducts_occupied_events(
    db_session: Session,
    mocker: MockerFixture,
):
    mocker.patch("app.services.schedule_service.EventRepository")
    mocker.patch("app.services.schedule_service.HabitRepository")
    mocker.patch("app.services.schedule_service.TaskRepository")
    mocker.patch("app.services.schedule_service.ProjectRepository")
    mocker.patch("app.services.schedule_service.SubtaskRepository")

    service = ScheduleService(db_session=db_session)
    # 显式提供全周 8 小时工作日偏好，避免测试在周末运行时受默认休息日影响
    service.user_preferences_service.get_user_preferences = mocker.Mock(
        return_value=UserPreferencesV2(
            user_id=7,
            daily_preferences=[
                DayPreferences(day_of_week=day, is_workday=True, max_daily_hours=8.0)
                for day in range(1, 8)
            ],
        )
    )

    today = date.today()
    project_a = SimpleNamespace(
        id=1,
        name="核心项目",
        priority=Priority.HIGH,
        end_date=today + timedelta(days=5),
        tasks=[
            SimpleNamespace(
                id=11,
                status=TaskStatus.PENDING,
                estimated_hours=6.0,
                subtasks=[
                    SimpleNamespace(id=111, status=TaskStatus.PENDING, estimated_hours=3.0),
                    SimpleNamespace(id=112, status=TaskStatus.PENDING, estimated_hours=3.0),
                ],
            )
        ],
    )
    service.project_repo.get_user_projects_with_tasks.return_value = [project_a]
    service.event_repo.get_by_user_and_date_range.return_value = [
        SimpleNamespace(
            status=EventStatus.COMPLETED,
            start_time=datetime.combine(today, time(9, 0)),
            end_time=datetime.combine(today, time(12, 0)),
        ),
        SimpleNamespace(
            status=EventStatus.CANCELED,
            start_time=datetime.combine(today, time(14, 0)),
            end_time=datetime.combine(today, time(16, 0)),
        ),
    ]

    result = service.generate_project_timeline(user_id=7, days=2)

    service.project_repo.get_user_projects_with_tasks.assert_called_once_with(7, status="in_progress")
    service.task_repo.get_by_project.assert_not_called()
    service.task_repo.get_with_subtasks.assert_not_called()
    assert result.timeline[0].primary_project_id == 1
    assert result.timeline[0].allocated_hours == 5.0
    assert result.timeline[0].primary_project_allocated_hours == 5.0
    assert result.timeline[0].remaining_capacity_hours == 0.0
    assert result.timeline[1].allocated_hours == 1.0
    assert result.timeline[1].remaining_capacity_hours == 7.0


def test_timer_and_update_event_share_state_machine_and_preserve_start_time(
    schedule_service: ScheduleService,
    test_user: UserDB,
):
    schedule_date = date(2026, 5, 3)
    first_start = datetime.combine(schedule_date, time(9, 5))
    event = SimpleNamespace(
        id=920,
        user_id=test_user.id,
        source_id=12,
        source_type=SourceType.TASK,
        status=EventStatus.PENDING,
        actual_start_time=first_start,
        actual_end_time=datetime.combine(schedule_date, time(9, 30)),
        start_time=datetime.combine(schedule_date, time(9, 0)),
        end_time=datetime.combine(schedule_date, time(10, 0)),
    )

    def apply_update(db_obj, obj_in):
        for k, v in obj_in.items():
            setattr(db_obj, k, v)
        return db_obj

    schedule_service.event_repo.get.return_value = event
    schedule_service.event_repo.update.side_effect = apply_update
    task = SimpleNamespace(id=12, status=TaskStatus.PENDING, project=SimpleNamespace(user_id=test_user.id), subtasks=[])
    schedule_service.task_repo.get.return_value = task

    # 1. 指定 event_id 开始计时：不覆盖已有 actual_start_time，且清理过期 actual_end_time
    start_res = schedule_service.manage_task_timer(
        task_id=12,
        user_id=test_user.id,
        action="start",
        event_id=920,
    )
    assert start_res["actual_start_time"] == first_start
    assert start_res["actual_end_time"] is None
    assert start_res["event_status"] == EventStatus.IN_PROGRESS.value

    # 2. 通过 update_schedule_event 完成事件：自动补齐 actual_end_time 并同步 Task 状态
    from app.models.schedule import EventUpdate

    completed = schedule_service.update_schedule_event(
        event_id=920,
        event_update=EventUpdate(status=EventStatus.COMPLETED),
        user_id=test_user.id,
    )
    assert completed.actual_start_time == first_start
    assert completed.actual_end_time is not None
    assert task.status == TaskStatus.COMPLETED

    # 3. 已完成事项调 pause 应抛 ValueError
    with pytest.raises(ValueError, match="不支持暂停"):
        schedule_service.manage_task_timer(
            task_id=12,
            user_id=test_user.id,
            action="pause",
            event_id=920,
        )

    # 4. 通过 update_schedule_event 重开为 pending：清理 actual_end_time 并同步 Task 状态
    reopened = schedule_service.update_schedule_event(
        event_id=920,
        event_update=EventUpdate(status=EventStatus.PENDING),
        user_id=test_user.id,
    )
    assert reopened.actual_end_time is None
    assert task.status == TaskStatus.PENDING


def test_annotate_schedule_events_normalizes_strings_and_falls_back_to_subtask(
    schedule_service: ScheduleService,
    test_user: UserDB,
):
    schedule_date = date(2026, 5, 3)
    legacy_event = SimpleNamespace(
        id=601,
        user_id=test_user.id,
        title="历史误标子任务",
        description="desc",
        start_time=datetime.combine(schedule_date, time(10, 0)),
        end_time=datetime.combine(schedule_date, time(11, 0)),
        source_type="TASK",
        source_id=301,
        status=EventStatus.PENDING,
    )
    schedule_service.event_repo.get_by_user_and_date_range.return_value = [legacy_event]
    schedule_service.task_repo.get.return_value = None
    schedule_service.subtask_repo.get.return_value = SimpleNamespace(id=301, task_id=55)

    annotated = schedule_service._annotate_schedule_events([legacy_event], [legacy_event], {})

    assert annotated[0].scheduling_status == "scheduled"
    assert annotated[0].resolved_source_type == "subtask"
    assert annotated[0].parent_task_id == 55


def test_readonly_schedule_service_does_not_instantiate_openai_client(
    db_session: Session,
    mocker: MockerFixture,
):
    mocker.patch("app.services.schedule_service.settings.openai_api_key", "sk-test-lazy")
    mock_factory = mocker.patch("app.services.schedule_service.get_shared_openai_client")

    service = ScheduleService(db_session=db_session)
    service.event_repo.get_by_user_and_date_range = mocker.Mock(return_value=[])
    service.task_repo.get_unscheduled_task_entries = mocker.Mock(return_value=[])

    daily_events = service.get_daily_schedule_by_date(user_id=1, schedule_date=date(2026, 11, 25))
    unscheduled = service.get_unscheduled_tasks_with_subtasks(user_id=1)

    assert daily_events == []
    assert unscheduled == []
    mock_factory.assert_not_called()

    # 仅在真正访问 llm_client 时按需初始化
    _ = service.llm_client
    mock_factory.assert_called_once()


def test_annotate_schedule_events_uses_batch_lookup_without_n_plus_1(
    schedule_service: ScheduleService,
    test_user: UserDB,
):
    schedule_date = date(2026, 11, 25)
    task_event = SimpleNamespace(
        id=701,
        user_id=test_user.id,
        title="正常任务",
        start_time=datetime.combine(schedule_date, time(9, 0)),
        end_time=datetime.combine(schedule_date, time(10, 0)),
        source_type=SourceType.TASK,
        source_id=11,
        status=EventStatus.PENDING,
    )
    subtask_event = SimpleNamespace(
        id=702,
        user_id=test_user.id,
        title="子任务",
        start_time=datetime.combine(schedule_date, time(10, 15)),
        end_time=datetime.combine(schedule_date, time(11, 15)),
        source_type=SourceType.SUBTASK,
        source_id=22,
        status=EventStatus.PENDING,
    )
    legacy_subtask_event = SimpleNamespace(
        id=703,
        user_id=test_user.id,
        title="历史子任务",
        start_time=datetime.combine(schedule_date, time(14, 0)),
        end_time=datetime.combine(schedule_date, time(15, 0)),
        source_type="TASK",
        source_id=33,
        status=EventStatus.PENDING,
    )

    schedule_service.task_repo.get_by_ids.return_value = {
        11: SimpleNamespace(id=11),
    }
    schedule_service.subtask_repo.get_by_ids.return_value = {
        22: SimpleNamespace(id=22, task_id=11),
        33: SimpleNamespace(id=33, task_id=12),
    }

    annotated = schedule_service._annotate_schedule_events(
        [task_event, subtask_event, legacy_subtask_event],
        [],
        {},
    )

    schedule_service.task_repo.get_by_ids.assert_called_once()
    schedule_service.subtask_repo.get_by_ids.assert_called_once()
    schedule_service.task_repo.get.assert_not_called()
    schedule_service.subtask_repo.get.assert_not_called()

    assert annotated[0].resolved_source_type == "task"
    assert annotated[0].parent_task_id is None
    assert annotated[1].resolved_source_type == "subtask"
    assert annotated[1].parent_task_id == 11
    assert annotated[2].resolved_source_type == "subtask"
    assert annotated[2].parent_task_id == 12
