from types import SimpleNamespace

from pytest_mock import MockerFixture
from sqlalchemy.orm import Session

from app.db.repositories.task import TaskRepository
from app.models.common import ProjectStatus, TaskStatus


def test_filter_unscheduled_tasks_keeps_parent_when_only_some_subtasks_scheduled(mocker: MockerFixture):
    repository = TaskRepository(mocker.MagicMock(spec=Session))
    task = SimpleNamespace(
        id=10,
        status=TaskStatus.PENDING.value,
        subtasks=[
            SimpleNamespace(id=101, status=TaskStatus.PENDING.value),
            SimpleNamespace(id=102, status=TaskStatus.PENDING.value),
        ],
    )

    entries = repository._collect_unscheduled_task_entries(
        [task],
        scheduled_task_ids=set(),
        scheduled_subtask_ids={101},
    )

    assert len(entries) == 1
    filtered_task, visible_subtasks = entries[0]
    assert filtered_task.id == 10
    assert [subtask.id for subtask in visible_subtasks] == [102]
    assert not hasattr(filtered_task, "_visible_subtasks")


def test_filter_unscheduled_tasks_hides_parent_when_parent_task_already_scheduled(mocker: MockerFixture):
    repository = TaskRepository(mocker.MagicMock(spec=Session))
    task = SimpleNamespace(
        id=10,
        status=TaskStatus.PENDING.value,
        subtasks=[
            SimpleNamespace(id=101, status=TaskStatus.PENDING.value),
        ],
    )

    result = repository._filter_unscheduled_tasks(
        [task],
        scheduled_task_ids={10},
        scheduled_subtask_ids=set(),
    )

    assert result == []


def test_unscheduled_tasks_query_only_uses_in_progress_projects(mocker: MockerFixture):
    db = mocker.MagicMock(spec=Session)
    repository = TaskRepository(db)
    query = db.query.return_value
    query.options.return_value = query
    query.join.return_value = query
    query.filter.return_value = query
    query.all.return_value = []
    repository.get_scheduled_source_ids = mocker.Mock(return_value=(set(), set()))

    repository.get_unscheduled_tasks_with_subtasks(user_id=7)

    query.filter.assert_called_once()
    filter_args = query.filter.call_args.args
    assert any(getattr(getattr(arg, "left", None), "key", None) == "user_id" for arg in filter_args)
    assert any(
        getattr(getattr(arg, "left", None), "key", None) == "status"
        and getattr(getattr(arg, "right", None), "value", None) == ProjectStatus.IN_PROGRESS
        for arg in filter_args
    )


def test_uncompleted_tasks_query_only_uses_in_progress_projects(mocker: MockerFixture):
    db = mocker.MagicMock(spec=Session)
    repository = TaskRepository(db)
    query = db.query.return_value
    query.options.return_value = query
    query.join.return_value = query
    query.filter.return_value = query
    query.order_by.return_value = query
    query.all.return_value = []

    repository.get_uncompleted_tasks(user_id=3)

    query.filter.assert_called_once()
    filter_args = query.filter.call_args.args
    assert any(getattr(getattr(arg, "left", None), "key", None) == "user_id" for arg in filter_args)
    assert any(
        getattr(getattr(arg, "left", None), "key", None) == "status"
        and getattr(getattr(arg, "right", None), "value", None) == ProjectStatus.IN_PROGRESS
        for arg in filter_args
    )
    assert any(
        getattr(getattr(arg, "left", None), "table", None) is not None
        and getattr(getattr(arg.left.table, "name", None), "lower", lambda: "")() == "tasks"
        for arg in filter_args
    )
