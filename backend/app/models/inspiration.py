from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator
from typing_extensions import Annotated


Tag = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
FragmentText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]
SummaryText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


class FragmentCreate(BaseModel):
    content: FragmentText


class FragmentOrganization(BaseModel):
    summary: SummaryText
    tags: list[Tag] = Field(default_factory=list, max_length=8)


class FragmentUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    content: FragmentText | None = None
    summary: SummaryText | None = None
    tags: list[Tag] | None = Field(default=None, max_length=8)

    @model_validator(mode="after")
    def validate_changes(self):
        if not self.model_fields_set or any(getattr(self, key) is None for key in self.model_fields_set):
            raise ValueError("请填写要修改的灵感内容、摘要或标签")
        return self


class FragmentQuery(BaseModel):
    query: str = Field(default="", max_length=120)
    status: Literal["all", "inbox", "organized"] = "inbox"
    offset: int = Field(default=0, ge=0)
    limit: int = Field(default=10, ge=1, le=20)


class InspirationFragment(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    content: str
    summary: Optional[str]
    tags: list[str]
    created_at: datetime
    updated_at: datetime


class FragmentPage(BaseModel):
    items: list[InspirationFragment]
    next_offset: Optional[int] = None


class OrganizeInboxRequest(BaseModel):
    limit: int = Field(default=5, ge=1, le=5)


class OrganizeInboxResponse(BaseModel):
    organized_count: int
    message: str
    items: list[InspirationFragment]
