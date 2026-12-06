from sqlalchemy import Enum as SQLEnum
from sqlalchemy.orm import declarative_base

# 所有数据库模型的基础类
Base = declarative_base()


def portable_enum(enum_cls, *, length: int = 32) -> SQLEnum:
    """
    跨 SQLite 与 PostgreSQL 兼容的枚举列定义。

    - `native_enum=False`：避免在 PostgreSQL（含 Supabase PgBouncer）中生成原生 ENUM 类型，
      统一编译为便携的 VARCHAR 列，防止枚举扩展和连接池状态冲突。
    - `values_callable`：统一持久化枚举的规范小写 `.value` 字符串，与 Pydantic API 契约一致。
    """
    return SQLEnum(
        enum_cls,
        native_enum=False,
        create_constraint=False,
        values_callable=lambda enum_type: [item.value for item in enum_type],
        length=length,
    )
