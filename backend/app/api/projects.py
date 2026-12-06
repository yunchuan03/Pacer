from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.db.repositories.phase import PhaseRepository
from app.db.repositories.project import ProjectRepository
from app.db.repositories.task import TaskRepository
from app.db.repositories.user import UserRepository
from app.db.session import get_db
from app.models.ai_prompt_config import PromptScene
from app.models.project import (
    CreatePhaseRequest,
    CreatePhaseResponse,
    CreateProjectRequest,
    ExpandPhaseRequest,
    ExpandPhaseResponse,
    GenerateNextPhaseRequest,
    Project,
    ProjectListResponse,
    ProjectPhase,
    ProjectStatus,
    UpdateProjectRequest,
)
from app.models.task import TaskListResponse
from app.services.llm_config_resolver import build_ai_project_service as _build_ai_project_service
from app.services.project_service import ProjectService

router = APIRouter()


def get_project_service(db: Session = Depends(get_db)) -> ProjectService:
    return ProjectService(
        db=db,
        project_repo=ProjectRepository(db),
        user_repo=UserRepository(db),
        task_repo=TaskRepository(db),
        phase_repo=PhaseRepository(db),
    )


@router.post("/", response_model=Project, tags=["Projects"])
async def create_project(
    request: CreateProjectRequest,
    service: ProjectService = Depends(get_project_service),
):
    """
    创建新项目
    """
    try:
        return service.create_project(request)
    except LookupError as error:
        raise HTTPException(status_code=404, detail=str(error))


class StatusUpdateRequest(BaseModel):
    status: ProjectStatus


@router.patch("/{project_id}/status", response_model=Project, tags=["Projects"])
async def update_project_status(
    project_id: int,
    request: StatusUpdateRequest,
    service: ProjectService = Depends(get_project_service),
):
    """
    更新项目状态
    """
    if request.status is None:
        raise HTTPException(status_code=400, detail="未提供项目状态")

    project = service.update_project_status(project_id=project_id, status=request.status)
    if not project:
        raise HTTPException(status_code=404, detail="项目未找到")
    return project


@router.get("/", response_model=ProjectListResponse, tags=["Projects"])
async def get_projects(
    user_id: Optional[int] = None,
    status: Optional[str] = None,
    service: ProjectService = Depends(get_project_service),
):
    """
    获取项目列表
    """
    try:
        return service.list_projects(user_id=user_id, status=status)
    except LookupError as error:
        raise HTTPException(status_code=404, detail=str(error))


@router.get("/{project_id}", response_model=Project, tags=["Projects"])
async def get_project(
    project_id: int,
    service: ProjectService = Depends(get_project_service),
):
    """
    获取特定项目详情
    """
    project = service.get_project(project_id=project_id)
    if not project:
        raise HTTPException(status_code=404, detail="项目未找到")
    return project


@router.put("/{project_id}", response_model=Project, tags=["Projects"])
async def update_project(
    project_id: int,
    request: UpdateProjectRequest,
    service: ProjectService = Depends(get_project_service),
):
    """
    部分更新项目信息
    """
    try:
        project = service.update_project(project_id=project_id, request=request)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))

    if not project:
        raise HTTPException(status_code=404, detail="项目未找到")
    return project


@router.delete("/{project_id}", tags=["Projects"])
async def delete_project(
    project_id: int,
    service: ProjectService = Depends(get_project_service),
):
    """
    删除项目
    """
    if not service.delete_project(project_id=project_id):
        raise HTTPException(status_code=404, detail="项目未找到")
    return {"message": "项目已删除"}


@router.get("/{project_id}/tasks", response_model=TaskListResponse, tags=["Projects"])
async def get_tasks_for_project(
    project_id: int,
    status: Optional[str] = None,
    service: ProjectService = Depends(get_project_service),
):
    """
    获取指定项目的任务列表
    """
    try:
        return service.get_project_tasks(project_id=project_id, status=status)
    except LookupError as error:
        raise HTTPException(status_code=404, detail=str(error))


@router.get("/{project_id}/phases", response_model=List[ProjectPhase], tags=["Projects"])
async def get_phases_for_project(
    project_id: int,
    service: ProjectService = Depends(get_project_service),
):
    """获取指定项目的阶段路标列表"""
    try:
        return service.get_project_phases(project_id=project_id)
    except LookupError as error:
        raise HTTPException(status_code=404, detail=str(error))


@router.post("/{project_id}/phases", response_model=CreatePhaseResponse, tags=["Projects"])
async def create_project_phase(
    project_id: int,
    request: CreatePhaseRequest,
    service: ProjectService = Depends(get_project_service),
):
    """手动为项目新增一个阶段路标"""
    try:
        return service.create_phase(project_id=project_id, request=request)
    except LookupError as error:
        raise HTTPException(status_code=404, detail=str(error))
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))


@router.post("/{project_id}/phases/generate-next", response_model=ExpandPhaseResponse, tags=["Projects"])
async def generate_next_project_phase(
    project_id: int,
    request: Optional[GenerateNextPhaseRequest] = None,
    db: Session = Depends(get_db),
    service: ProjectService = Depends(get_project_service),
):
    """使用 AI 基于项目目标与前序进展规划并追加下一阶段"""
    db_project = service.project_repo.get(project_id)
    if not db_project:
        raise HTTPException(status_code=404, detail="项目未找到")

    ai_service = _build_ai_project_service(
        db=db,
        user_id=db_project.user_id,
        scene=PromptScene.PLAN_GENERATE,
    )
    try:
        return await service.generate_next_phase(
            project_id=project_id,
            ai_service=ai_service,
            request=request,
        )
    except LookupError as error:
        raise HTTPException(status_code=404, detail=str(error))
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=500, detail=f"生成下一阶段失败: {str(error)}")


@router.post("/{project_id}/phases/{phase_id}/expand", response_model=ExpandPhaseResponse, tags=["Projects"])
async def expand_project_phase(
    project_id: int,
    phase_id: int,
    request: Optional[ExpandPhaseRequest] = None,
    db: Session = Depends(get_db),
    service: ProjectService = Depends(get_project_service),
):
    """使用 AI 按需细化展开指定阶段的可执行任务"""
    db_project = service.project_repo.get(project_id)
    if not db_project:
        raise HTTPException(status_code=404, detail="项目未找到")

    ai_service = _build_ai_project_service(
        db=db,
        user_id=db_project.user_id,
        scene=PromptScene.PLAN_GENERATE,
    )
    try:
        return await service.expand_phase(
            project_id=project_id,
            phase_id=phase_id,
            ai_service=ai_service,
            request=request,
        )
    except LookupError as error:
        raise HTTPException(status_code=404, detail=str(error))
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=500, detail=f"展开阶段任务失败: {str(error)}")
