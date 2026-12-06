from typing import Optional

from fastapi import APIRouter
from pydantic import BaseModel

from app.config import settings

router = APIRouter(prefix="/app", tags=["应用信息"])


class AppVersionInfo(BaseModel):
    latest_version: str
    latest_version_code: int
    min_supported_version_code: int
    download_url: Optional[str]
    release_notes: str


@router.get("/version")
async def get_app_version() -> AppVersionInfo:
    return AppVersionInfo(
        latest_version=settings.app_latest_version,
        latest_version_code=settings.app_latest_version_code,
        min_supported_version_code=settings.app_min_supported_version_code,
        download_url=settings.app_download_url,
        release_notes=settings.app_release_notes,
    )
