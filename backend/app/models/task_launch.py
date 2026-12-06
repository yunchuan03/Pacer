import re
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


BLOCKED_SCHEMES = {
    "about", "blob", "chrome", "chrome-extension", "content", "data", "devtools",
    "file", "ftp", "intent", "jar", "javascript", "ms-appinstaller", "resource", "view-source", "vbscript",
}
LAUNCH_SCHEME = re.compile(r"^[a-z][a-z0-9+.-]*://", re.IGNORECASE)


class TaskLaunchLink(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    url: str | None = Field(max_length=2048)
    fallback_url: str | None = Field(default=None, max_length=2048)

    @field_validator("url", "fallback_url", mode="before")
    @classmethod
    def validate_link(cls, value, info):
        if not isinstance(value, str):
            return value
        value = value.strip()
        if not value:
            return None
        if (
            not LAUNCH_SCHEME.match(value)
            or any(char.isspace() or ord(char) < 32 or ord(char) == 127 for char in value)
            or "\\" in value
        ):
            raise ValueError("请输入完整的 App 深链接或 http(s) 网页地址")
        parsed = urlsplit(value)
        if parsed.scheme in BLOCKED_SCHEMES or parsed.username is not None or parsed.password is not None:
            raise ValueError("不支持此链接格式")
        if parsed.scheme in {"https", "http"}:
            if not parsed.hostname or not parsed.netloc:
                raise ValueError("网页地址缺少域名")
        elif info.field_name == "fallback_url":
            raise ValueError("备用入口须是 http(s) 网页地址")
        return value

    @model_validator(mode="after")
    def validate_fallback(self):
        if self.fallback_url and not self.url:
            raise ValueError("请先填写启动链接")
        return self
