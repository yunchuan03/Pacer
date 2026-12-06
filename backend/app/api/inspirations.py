from fastapi import APIRouter, Depends, Header, HTTPException
from sqlalchemy.orm import Session

from app.api.deps import get_current_user_id
from app.db.session import get_db
from app.models.inspiration import (
    FragmentCreate,
    FragmentOrganization,
    FragmentPage,
    FragmentQuery,
    InspirationFragment,
    OrganizeInboxRequest,
    OrganizeInboxResponse,
)
from app.services.inspiration_service import (
    create_inspiration_fragment,
    list_fragments,
    organize_fragment,
    organize_inbox_fragments,
)


router = APIRouter(prefix="/inspirations", tags=["Inspirations"])


@router.get("", response_model=FragmentPage)
def get_fragments(
    request: FragmentQuery = Depends(), user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db),
):
    return list_fragments(db, user_id, request)


@router.post("", response_model=InspirationFragment, status_code=201)
def create_fragment(
    request: FragmentCreate, user_id: int = Depends(get_current_user_id), db: Session = Depends(get_db),
    idempotency_key: str | None = Header(default=None, min_length=1, max_length=128),
):
    try:
        return create_inspiration_fragment(db, user_id, request.content, idempotency_key)
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error


@router.post("/organize-inbox", response_model=OrganizeInboxResponse)
def organize_inbox(
    request: OrganizeInboxRequest | None = None,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db),
):
    try:
        return organize_inbox_fragments(db, user_id, request.limit if request else 5)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error


@router.patch("/{fragment_id}", response_model=InspirationFragment)
def update_organization(
    fragment_id: int, request: FragmentOrganization, user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db),
):
    fragment = organize_fragment(db, user_id, fragment_id, request)
    if fragment is None:
        raise HTTPException(status_code=404, detail="未找到这条灵感碎片")
    return fragment
