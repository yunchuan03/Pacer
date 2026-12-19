from sqlalchemy import Boolean, Column, Integer, String, Text, ForeignKey, Date, DECIMAL, DateTime, Index, JSON
from sqlalchemy.orm import relationship
from datetime import datetime
from .base import Base, portable_enum
from app.models.common import PhaseStatus, Priority, ProjectStatus, TaskStatus, ProjectType

class ProjectDB(Base):
    """
    项目数据库模型。

    Attributes:
        id (int): 项目的唯一标识符。
        user_id (int): 拥有该项目的用户ID，外键关联到users表。
        name (str): 项目名称。
        description (str): 项目描述。
        priority (Priority): 项目优先级（例如：高、中、低）。
        status (ProjectStatus): 项目状态（例如：进行中、已完成、未开始）。
        type (ProjectType): 项目类型（例如：学习、工作、其他）。
        start_date (date): 项目开始日期。
        end_date (date): 项目结束日期。
        total_estimated_hours (float): 项目总估算小时数。
        success_metrics (str): 项目成功指标。
        ai_plan_data (str): AI生成的项目计划数据（JSON字符串）。
        created_at (datetime): 项目创建时间。
        updated_at (datetime): 项目最后更新时间。

        user (UserDB): 关联的用户对象。
        tasks (List[TaskDB]): 关联的任务列表。
    """
    __tablename__ = "projects"
    
    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    name = Column(String(255), nullable=False)
    description = Column(Text)
    priority = Column(portable_enum(Priority), nullable=False, default=Priority.MEDIUM)
    status = Column(portable_enum(ProjectStatus), nullable=False, default=ProjectStatus.IN_PROGRESS)
    type = Column(portable_enum(ProjectType), nullable=False, default=ProjectType.OTHER)
    start_date = Column(Date)
    end_date = Column(Date)
    total_estimated_hours = Column(DECIMAL(6, 2))
    success_metrics = Column(Text)
    ai_plan_data = Column(Text)
    created_at = Column(DateTime, nullable=False, default=datetime.now)
    updated_at = Column(DateTime, nullable=False, default=datetime.now, onupdate=datetime.now)
    
    user = relationship("UserDB", back_populates="projects")
    phases = relationship(
        "ProjectPhaseDB",
        back_populates="project",
        cascade="all, delete-orphan",
        order_by="ProjectPhaseDB.order",
    )
    tasks = relationship("TaskDB", back_populates="project", cascade="all, delete-orphan")


class ProjectCreationDB(Base):
    """A confirmed planning draft can be submitted by more than one device."""

    __tablename__ = "project_creations"

    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    key_hash = Column(String(64), primary_key=True)
    project_id = Column(Integer, ForeignKey("projects.id", ondelete="CASCADE"), index=True)


class ProjectPhaseDB(Base):
    """项目阶段（Milestone/Phase）数据库模型。"""
    __tablename__ = "project_phases"

    id = Column(Integer, primary_key=True, autoincrement=True)
    project_id = Column(Integer, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(255), nullable=False)
    description = Column(Text)
    deliverable = Column(Text)
    order = Column(Integer, nullable=False, default=1)
    estimated_hours = Column(DECIMAL(6, 2), nullable=False, default=0)
    status = Column(
        portable_enum(PhaseStatus),
        nullable=False,
        default=PhaseStatus.OUTLINE.value,
    )
    is_expanded = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime, nullable=False, default=datetime.now)
    updated_at = Column(DateTime, nullable=False, default=datetime.now, onupdate=datetime.now)

    project = relationship("ProjectDB", back_populates="phases")
    tasks = relationship(
        "TaskDB",
        back_populates="phase",
        cascade="all, delete-orphan",
        order_by="TaskDB.order",
    )


class TaskDB(Base):
    """
    任务数据库模型。

    Attributes:
        id (int): 任务的唯一标识符。
        project_id (int): 任务所属的项目ID，外键关联到projects表。
        phase_id (int): 任务所属的项目阶段ID，外键关联到project_phases表。
        title (str): 任务标题。
        description (str): 任务描述。
        status (TaskStatus): 任务状态（例如：待处理、进行中、已完成）。
        estimated_hours (float): 任务估算小时数。
        order (int): 任务在项目中的顺序。
        learning_resources (JSON): 任务相关的学习资源（JSON格式）。
        created_at (datetime): 任务创建时间。
        updated_at (datetime): 任务最后更新时间。

        project (ProjectDB): 关联的项目对象。
    """
    __tablename__ = "tasks"
    
    id = Column(Integer, primary_key=True, autoincrement=True)
    project_id = Column(Integer, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False)
    phase_id = Column(Integer, ForeignKey("project_phases.id", ondelete="SET NULL"), nullable=True, index=True)
    title = Column(String(255), nullable=False)
    description = Column(Text)
    status = Column(portable_enum(TaskStatus), nullable=False, default=TaskStatus.PENDING.value)
    estimated_hours = Column(DECIMAL(6, 2))
    remaining_minutes = Column(Integer, nullable=True)
    defer_until = Column(DateTime, nullable=True)
    order = Column(Integer)
    learning_resources = Column(JSON)
    created_at = Column(DateTime, nullable=False, default=datetime.now)
    updated_at = Column(DateTime, nullable=False, default=datetime.now, onupdate=datetime.now)
    
    project = relationship("ProjectDB", back_populates="tasks")
    phase = relationship("ProjectPhaseDB", back_populates="tasks")
    subtasks = relationship("SubtaskDB", back_populates="task", cascade="all, delete-orphan")
    launch_link = relationship("TaskLaunchLinkDB", uselist=False, lazy="selectin", cascade="all, delete-orphan")


task_progress_index = Index("ix_tasks_project_phase_status", TaskDB.project_id, TaskDB.phase_id, TaskDB.status)


class TaskLaunchLinkDB(Base):
    __tablename__ = "task_launch_links"

    task_id = Column(Integer, ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True)
    url = Column(Text, nullable=False)
    fallback_url = Column(Text)


class SubtaskDB(Base):
    """
    子任务数据库模型。

    Attributes:
        id (int): 子任务的唯一标识符。
        task_id (int): 子任务所属的任务ID，外键关联到tasks表。
        title (str): 子任务标题。
        description (str): 子任务描述。
        status (TaskStatus): 子任务状态。
        estimated_hours (float): 估算小时数。
        order (int): 任务内的顺序。
        created_at (datetime): 创建时间。
        updated_at (datetime): 更新时间。

        task (TaskDB): 关联的任务对象。
    """
    __tablename__ = "subtasks"

    id = Column(Integer, primary_key=True, autoincrement=True)
    task_id = Column(Integer, ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False)
    title = Column(String(255), nullable=False)
    description = Column(Text)
    status = Column(portable_enum(TaskStatus), nullable=False, default=TaskStatus.PENDING.value)
    estimated_hours = Column(DECIMAL(6, 2))
    remaining_minutes = Column(Integer, nullable=True)
    defer_until = Column(DateTime, nullable=True)
    order = Column(Integer)
    created_at = Column(DateTime, nullable=False, default=datetime.now)
    updated_at = Column(DateTime, nullable=False, default=datetime.now, onupdate=datetime.now)

    task = relationship("TaskDB", back_populates="subtasks")

class TaskDependencyDB(Base):
    """
    任务依赖数据库模型。

    Attributes:
        id (int): 依赖任务的ID，外键关联到tasks表。
        depends_on_id (int): 被依赖任务的ID，外键关联到tasks表。
    """
    __tablename__ = "task_dependencies"
    
    id = Column(Integer, ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True)
    depends_on_id = Column(Integer, ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True)
