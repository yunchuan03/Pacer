from fastapi import Header, HTTPException

DEFAULT_LOCAL_USER_ID = 1


def get_current_user_id(
    x_user_id: int = Header(default=DEFAULT_LOCAL_USER_ID, alias="X-User-Id"),
) -> int:
    """单用户本地模式默认回落到 ID=1，同时保留显式 X-User-Id 兼容与非法值校验。"""
    if x_user_id <= 0:
        raise HTTPException(status_code=401, detail="Invalid X-User-Id")
    return x_user_id
