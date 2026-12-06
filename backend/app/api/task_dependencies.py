from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db.repositories.project import ProjectRepository
from app.db.repositories.subtask import SubtaskRepository
from app.db.repositories.task import TaskRepository
from app.db.session import get_db
from app.models.task import TaskDependency
from app.services.task_service import TaskService

router = APIRouter()


def get_task_service(db: Session = Depends(get_db)) -> TaskService:
    return TaskService(
        db=db,
        task_repo=TaskRepository(db),
        project_repo=ProjectRepository(db),
        subtask_repo=SubtaskRepository(db),
    )


@router.post("/", response_model=TaskDependency, tags=["Task Dependencies"])
async def create_dependency(
    task_id: int,
    dependency_id: int,
    service: TaskService = Depends(get_task_service),
):
    """
    为任务添加依赖
    """
    try:
        return service.create_dependency(task_id=task_id, dependency_id=dependency_id)
    except LookupError as error:
        raise HTTPException(status_code=404, detail=str(error))
    except (ValueError, IntegrityError) as error:
        raise HTTPException(status_code=400, detail=str(error))


@router.delete("/", tags=["Task Dependencies"])
async def remove_dependency(
    task_id: int,
    dependency_id: int,
    service: TaskService = Depends(get_task_service),
):
    """
    移除任务依赖
    """
    try:
        service.remove_dependency(task_id=task_id, dependency_id=dependency_id)
    except LookupError as error:
        raise HTTPException(status_code=404, detail=str(error))
    return {"message": "依赖已移除"}


@router.get("/{task_id}", response_model=List[TaskDependency], tags=["Task Dependencies"])
async def get_dependencies(
    task_id: int,
    service: TaskService = Depends(get_task_service),
):
    """
    获取任务的所有依赖
    """
    try:
        return service.get_dependencies(task_id=task_id)
    except LookupError as error:
        raise HTTPException(status_code=404, detail=str(error))
