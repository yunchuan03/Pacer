import hmac
from typing import Callable, Iterable, Optional

from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request

PASSCODE_HEADER = "X-Access-Passcode"
DEFAULT_EXEMPT_PATHS = (
    "/",
    "/health",
    "/app/version",
    "/auth/passcode/status",
    "/auth/passcode/verify",
)


def _extract_request_passcode(request: Request) -> str:
    header_passcode = request.headers.get(PASSCODE_HEADER)
    if header_passcode is not None and header_passcode.strip():
        return header_passcode.strip()

    authorization = request.headers.get("Authorization") or ""
    if authorization.lower().startswith("bearer "):
        return authorization[7:].strip()

    return ""


def verify_access_passcode(provided: Optional[str], expected: Optional[str]) -> bool:
    expected_clean = (expected or "").strip()
    if not expected_clean:
        return True
    provided_clean = (provided or "").strip()
    if not provided_clean:
        return False
    return hmac.compare_digest(
        provided_clean.encode("utf-8"),
        expected_clean.encode("utf-8"),
    )


class PasscodeAuthMiddleware(BaseHTTPMiddleware):
    """
    可选单人口令门禁中间件。

    - 当 `passcode_getter()` 返回空值（本地默认状态）时完全放行，保持零摩擦本地体验；
    - 当公网部署配置了 `AITASK_ACCESS_PASSCODE` 时，校验除白名单与 CORS 预检外的所有请求。
    """

    def __init__(
        self,
        app,
        passcode_getter: Callable[[], Optional[str]],
        exempt_paths: Iterable[str] = DEFAULT_EXEMPT_PATHS,
    ):
        super().__init__(app)
        self._passcode_getter = passcode_getter
        self._exempt_paths = set(exempt_paths)

    async def dispatch(self, request: Request, call_next):
        expected_passcode = (self._passcode_getter() or "").strip()
        if not expected_passcode:
            return await call_next(request)

        if request.method.upper() == "OPTIONS":
            return await call_next(request)

        normalized_path = request.url.path.rstrip("/") or "/"
        if normalized_path in self._exempt_paths:
            return await call_next(request)

        provided_passcode = _extract_request_passcode(request)
        if verify_access_passcode(provided_passcode, expected_passcode):
            return await call_next(request)

        return JSONResponse(
            status_code=401,
            content={
                "detail": "访问口令无效或未提供",
                "code": "PASSCODE_REQUIRED",
            },
        )
