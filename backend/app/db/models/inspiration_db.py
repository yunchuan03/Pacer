from datetime import datetime

from sqlalchemy import Column, DateTime, ForeignKey, Integer, JSON, String, Text

from .base import Base


class InspirationFragmentDB(Base):
    __tablename__ = "inspiration_fragments"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    content = Column(Text, nullable=False)
    summary = Column(Text)
    tags = Column(JSON, default=list, nullable=False)
    created_at = Column(DateTime, default=datetime.now, nullable=False)
    updated_at = Column(DateTime, default=datetime.now, onupdate=datetime.now, nullable=False)


class InspirationCreationDB(Base):
    __tablename__ = "inspiration_creations"

    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    request_key = Column(String(128), primary_key=True)
    fragment_id = Column(Integer, ForeignKey("inspiration_fragments.id", ondelete="CASCADE"), index=True)
