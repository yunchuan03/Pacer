from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.db.repositories.project import ProjectRepository
from app.db.repositories.subtask import SubtaskRepository
from app.db.repositories.task import TaskRepository
from app.db.session import get_db
from app.models.task import CreateSubtaskRequest, Subtask, UpdateSubtaskRequest
from app.services.task_service import TaskService

router = APIRouter()


def get_task_service(db: Session = Depends(get_db)) -> TaskService:
    return TaskService(
        db=db,
        task_repo=TaskRepository(db),
        project_repo=ProjectRepository(db),
        subtask_repo=SubtaskRepository(db),
    )


@router.post("/", response_model=Subtask, tags=["Subtasks"])
async def create_subtask(
    request: CreateSubtaskRequest,
    service: TaskService = Depends(get_task_service),
):
    """
    为指定任务创建新子任务。
    """
    try:
        return service.create_subtask(request)
    except LookupError as error:
        raise HTTPException(status_code=404, detail=str(error))


@router.get("/{subtask_id}", response_model=Subtask, tags=["Subtasks"])
async def get_subtask(
    subtask_id: int,
    service: TaskService = Depends(get_task_service),
):
    """
    获取指定子任务的详情。
    """
    subtask = service.get_subtask(subtask_id=subtask_id)
    if not subtask:
        raise HTTPException(status_code=404, detail="子任务未找到")
    return subtask


@router.get("/task/{task_id}", response_model=List[Subtask], tags=["Subtasks"])
async def get_subtasks_for_task(
    task_id: int,
    service: TaskService = Depends(get_task_service),
):
    """
    获取指定任务下的所有子任务。
    """
    try:
        return service.get_subtasks_for_task(task_id=task_id)
    except LookupError as error:
        raise HTTPException(status_code=404, detail=str(error))


@router.put("/{subtask_id}", response_model=Subtask, tags=["Subtasks"])
async def update_subtask(
    subtask_id: int,
    request: UpdateSubtaskRequest,
    service: TaskService = Depends(get_task_service),
):
    """
    更新子任务信息。
    """
    subtask = service.update_subtask(subtask_id=subtask_id, request=request)
    if not subtask:
        raise HTTPException(status_code=404, detail="子任务未找到")
    return subtask


@router.patch("/{subtask_id}/status", response_model=Subtask, tags=["Subtasks"])
async def update_subtask_status(
    subtask_id: int,
    request: UpdateSubtaskRequest,
    service: TaskService = Depends(get_task_service),
):
    """
    更新子任务状态。
    """
    if request.status is None:
        raise HTTPException(status_code=400, detail="未提供状态")

    subtask = service.update_subtask_status(subtask_id=subtask_id, status=request.status)
    if not subtask:
        raise HTTPException(status_code=404, detail="子任务未找到")
    return subtask


@router.delete("/{subtask_id}", status_code=204, tags=["Subtasks"])
async def delete_subtask(
    subtask_id: int,
    service: TaskService = Depends(get_task_service),
):
    """
    删除一个子任务。
    """
    if not service.delete_subtask(subtask_id=subtask_id):
        raise HTTPException(status_code=404, detail="子任务未找到")
    return
