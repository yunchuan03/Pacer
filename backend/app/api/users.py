from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.db.repositories.user import UserRepository
from app.db.session import get_db
from app.models.user import CreateUserRequest, UpdateUserRequest, User
from app.services.user_service import UserService

router = APIRouter()


def get_user_service(db: Session = Depends(get_db)) -> UserService:
    return UserService(db=db, user_repo=UserRepository(db))


@router.post("/", response_model=User, tags=["Users"])
async def create_user(
    request: CreateUserRequest,
    service: UserService = Depends(get_user_service),
):
    """
    创建新用户
    """
    try:
        return service.create_user(request)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))


@router.put("/{user_id}", response_model=User, tags=["Users"])
async def update_user(
    user_id: int,
    request: UpdateUserRequest,
    service: UserService = Depends(get_user_service),
):
    """
    更新用户信息
    """
    try:
        user = service.update_user(user_id=user_id, request=request)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))

    if not user:
        raise HTTPException(status_code=404, detail="用户未找到")
    return user


@router.delete("/{user_id}", tags=["Users"])
async def delete_user(
    user_id: int,
    service: UserService = Depends(get_user_service),
):
    """
    删除用户
    """
    if not service.delete_user(user_id=user_id):
        raise HTTPException(status_code=404, detail="用户未找到")
    return {"message": "用户已删除"}


@router.get("/{user_id}", response_model=User, tags=["Users"])
async def get_user(
    user_id: int,
    service: UserService = Depends(get_user_service),
):
    """
    获取用户信息
    """
    user = service.get_user(user_id=user_id)
    if not user:
        raise HTTPException(status_code=404, detail="用户未找到")
    return user
