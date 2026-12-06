from enum import Enum
class DayOfWeek(str, Enum):
    MON = "Mon"
    TUE = "Tue"
    WED = "Wed"
    THU = "Thu"
    FRI = "Fri"
    SAT = "Sat"
    SUN = "Sun"
class Priority(str, Enum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"
    URGENT = "urgent"

class ProjectStatus(str, Enum):
    PENDING = "pending" 
    IN_PROGRESS = "in_progress" 
    COMPLETED = "completed"
    ARCHIVED = "archived"

class PhaseStatus(str, Enum):
    OUTLINE = "outline"
    ACTIVE = "active"
    COMPLETED = "completed"

class TaskStatus(str, Enum):
    PENDING = "pending"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"

class ProjectType(str, Enum):
    LEARNING = "learning"
    WORK = "work"
    PERSONAL = "personal"
    RESEARCH = "research"
    OTHER = "other"

# 【新增】事件状态枚举，用于统一管理事件的整个生命周期
# PENDING: 计划中，尚未开始
# IN_PROGRESS: 正在进行中
# COMPLETED: 已完成
# CANCELED: 已取消
class EventStatus(str, Enum):
    PENDING = "pending"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    CANCELED = "canceled"

# 【新增】事件类型枚举，用于区分不同来源或性质的事件
# TASK: 来源于一个具体的任务
# HABIT: 来源于一个习惯
# MEETING: 会议或预约
# CUSTOM: 用户自定义的独立事件
class SourceType(str, Enum):
    TASK = "task"
    SUBTASK = "subtask"
    HABIT = "habit"
    MEETING = "meeting"
    CUSTOM = "custom"


def normalize_source_type(source_type: object, default: str = SourceType.TASK.value) -> str:
    """将来源类型枚举或大小写字符串归一化为小写字符串。"""
    if source_type is None:
        return default
    raw = source_type.value if hasattr(source_type, "value") else source_type
    normalized = str(raw).strip().lower()
    if normalized.startswith("sourcetype."):
        normalized = normalized.split(".", 1)[1]
    return normalized or default
