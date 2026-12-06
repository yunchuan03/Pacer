from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from .base import Base


class AIPromptConfigDB(Base):
    __tablename__ = "ai_prompt_configs"
    __table_args__ = (
        Index("ix_ai_prompt_configs_user_scene", "user_id", "scene"),
    )

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    scene = Column(String(50), nullable=False, index=True, comment="Prompt 场景")
    name = Column(String(100), nullable=False, comment="配置名称")
    prompt_text = Column(Text, nullable=False, comment="Prompt 内容")
    description = Column(Text, nullable=True, comment="配置说明")
    is_active = Column(Boolean, default=False, nullable=False, comment="是否为当前场景激活配置")
    created_at = Column(DateTime, server_default=func.now(), comment="创建时间")
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now(), comment="更新时间")

    user = relationship("UserDB", back_populates="ai_prompt_configs")

    def __repr__(self):
        return (
            f"<AIPromptConfigDB(id={self.id}, user_id={self.user_id}, "
            f"scene={self.scene}, is_active={self.is_active})>"
        )
