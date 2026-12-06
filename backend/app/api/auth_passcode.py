from typing import Optional

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel

from app.config import settings
from app.middleware.passcode_auth import PASSCODE_HEADER, verify_access_passcode

router = APIRouter(prefix="/auth/passcode", tags=["Passcode Auth"])


class PasscodeVerifyRequest(BaseModel):
    passcode: Optional[str] = None


@router.get("/status")
async def get_passcode_status():
    enabled = bool((settings.access_passcode or "").strip())
    return {"enabled": enabled}


@router.post("/verify")
async def verify_passcode(
    payload: Optional[PasscodeVerifyRequest] = None,
    x_access_passcode: Optional[str] = Header(default=None, alias=PASSCODE_HEADER),
):
    expected = (settings.access_passcode or "").strip()
    if not expected:
        return {"enabled": False, "valid": True}

    provided = (payload.passcode if payload and payload.passcode is not None else x_access_passcode) or ""
    if not verify_access_passcode(provided, expected):
        raise HTTPException(status_code=401, detail="访问口令错误")

    return {"enabled": True, "valid": True}
