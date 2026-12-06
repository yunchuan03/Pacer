from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import delete, select, update
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from app.api.deps import get_current_user_id
from app.db.models.projectdb import ProjectDB, TaskDB, TaskLaunchLinkDB
from app.db.repositories.project import ProjectRepository
from app.db.repositories.subtask import SubtaskRepository
from app.db.repositories.task import TaskRepository
from app.db.session import get_db
from app.models.task import CreateTaskRequest, Task, TaskWithSubtasks, UpdateTaskRequest
from app.models.task_launch import TaskLaunchLink
from app.services.task_service import TaskService

router = APIRouter()


@router.put("/{task_id}/launch-link", response_model=TaskLaunchLink)
def update_task_launch_link(
    task_id: int, request: TaskLaunchLink, user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db),
):
    result = db.execute(
        update(TaskDB)
        .where(
            TaskDB.id == task_id,
            TaskDB.project_id.in_(select(ProjectDB.id).where(ProjectDB.user_id == user_id)),
        )
        .values(updated_at=datetime.now())
    )
    if not result.rowcount:
        raise HTTPException(status_code=404, detail="任务未找到")
    table = TaskLaunchLinkDB.__table__
    if request.url is None:
        db.execute(delete(table).where(table.c.task_id == task_id))
    else:
        insert = postgres_insert if db.get_bind().dialect.name == "postgresql" else sqlite_insert
        values = {"url": request.url, "fallback_url": request.fallback_url}
        db.execute(insert(table).values(task_id=task_id, **values).on_conflict_do_update(
            index_elements=[table.c.task_id],
            set_=values,
        ))
    db.commit()
    return request


def get_task_service(db: Session = Depends(get_db)) -> TaskService:
    return TaskService(
        db=db,
        task_repo=TaskRepository(db),
        project_repo=ProjectRepository(db),
        subtask_repo=SubtaskRepository(db),
    )


@router.post("/", response_model=Task, tags=["Tasks"])
async def create_task(
    request: CreateTaskRequest,
    service: TaskService = Depends(get_task_service),
):
    """
    为指定项目创建新任务
    """
    try:
        return service.create_task(request)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))


@router.get("/unscheduled", response_model=list[TaskWithSubtasks], tags=["Tasks"])
async def get_unscheduled_tasks(
    project_status: Optional[str] = None,
    service: TaskService = Depends(get_task_service),
):
    """
    获取所有未安排的任务，可以按项目状态筛选
    """
    return service.get_unscheduled_tasks(project_status=project_status)


@router.get("/{id}", response_model=Task, tags=["Tasks"])
async def get_task(
    id: int,
    service: TaskService = Depends(get_task_service),
):
    """
    获取特定任务的详情
    """
    task = service.get_task(task_id=id)
    if not task:
        raise HTTPException(status_code=404, detail="任务未找到")
    return task


@router.put("/{id}", response_model=Task, tags=["Tasks"])
async def update_task(
    id: int,
    request: UpdateTaskRequest,
    service: TaskService = Depends(get_task_service),
):
    """
    更新任务信息
    """
    try:
        task = service.update_task(task_id=id, request=request)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))

    if not task:
        raise HTTPException(status_code=404, detail="任务未找到")
    return task


@router.patch("/{id}/status", response_model=Task, tags=["Tasks"])
async def update_task_status(
    id: int,
    request: UpdateTaskRequest,
    service: TaskService = Depends(get_task_service),
):
    """
    更新任务状态
    """
    if request.status is None:
        raise HTTPException(status_code=400, detail="未提供状态")

    task = service.update_task_status(task_id=id, status=request.status)
    if not task:
        raise HTTPException(status_code=404, detail="任务未找到")
    return task


@router.delete("/{task_id}", tags=["Tasks"])
async def delete_task(
    task_id: int,
    service: TaskService = Depends(get_task_service),
):
    """
    删除任务
    """
    if not service.delete_task(task_id=task_id):
        raise HTTPException(status_code=404, detail="任务未找到")
    return {"message": "任务已删除"}
