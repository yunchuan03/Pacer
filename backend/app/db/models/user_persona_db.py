from datetime import datetime

from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, JSON, Text

from .base import Base


class UserPersonaDB(Base):
    """用户长期画像（Codex 式无感记忆）数据库模型。

    独立于 user_preferences_v2：本表只沉淀跨项目稳定的长期用户特征，
    不存储每日排程偏好，二者无外键或代码层耦合（MIT 独立公理）。
    所有列均为 SQLite / PostgreSQL 通用类型，禁止 PG 原生 ENUM。
    """

    __tablename__ = "user_personas"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(
        Integer,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )

    # 总开关：关闭后既不注入提示词，也不做任何静默写入
    memory_enabled = Column(Boolean, nullable=False, default=True)

    # 六个结构化画像维度（字符串维度 + 列表维度）
    identity_and_skills = Column(Text, nullable=False, default="")
    execution_style = Column(Text, nullable=False, default="")
    rhythm_and_energy = Column(Text, nullable=False, default="")
    long_term_constraints = Column(JSON, nullable=False, default=list)
    decision_preferences = Column(JSON, nullable=False, default=list)
    custom_notes = Column(Text, nullable=False, default="")

    # 无感沉淀的事实条目：{ id, fact, category, source, updated_at }
    memory_entries = Column(JSON, nullable=False, default=list)

    created_at = Column(DateTime, default=datetime.now, nullable=False)
    updated_at = Column(DateTime, default=datetime.now, onupdate=datetime.now, nullable=False)

    def __repr__(self):
        return (
            f"<UserPersonaDB(id={self.id}, user_id={self.user_id}, "
            f"memory_enabled={self.memory_enabled})>"
        )