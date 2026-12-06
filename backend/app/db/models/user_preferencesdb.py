from sqlalchemy import Column, Integer, String, Boolean, Time, Float, ForeignKey
from sqlalchemy.orm import relationship
from .base import Base

class UserPreferencesDB(Base):
    __tablename__ = 'user_preferences'

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey('users.id'), nullable=False, unique=True) 
    day_of_week = Column(Integer, nullable=False)
    is_workday = Column(Boolean, default=True, nullable=False)
    preferred_start_time = Column(Time, nullable=False)
    preferred_end_time = Column(Time, nullable=False)
    expected_work_hours = Column(Float, nullable=False)

    user = relationship("UserDB", back_populates="preferences")