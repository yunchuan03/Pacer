from typing import List, Optional
from datetime import datetime

from sqlalchemy import func, update
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError

from app.db.models import EventCreationDB, EventDB
from app.db.models.userdb import UserDB
from app.db.repositories.base import BaseRepository
from app.models.common import EventStatus, SourceType
from app.models.schedule import EventCreate, EventUpdate


class EventRepository(BaseRepository[EventDB, EventCreate, EventUpdate]):
    """
    事件数据仓库，提供事件相关的数据库操作。
    继承自 BaseRepository，并指定 EventDB 作为模型，EventCreate 和 EventUpdate 作为创建和更新的 Schema。
    """
    def __init__(self, db: Session):
        """
        初始化 EventRepository 实例。

        Args:
            db (Session): 数据库会话。
        """
        super().__init__(EventDB, db)

    def lock_calendar(self, user_id: int) -> None:
        # Serialize the placement check and write in both PostgreSQL and SQLite.
        self.db.execute(update(UserDB).where(UserDB.id == user_id).values(id=UserDB.id))

    def get_created_event(self, user_id: int, request_key: str) -> Optional[EventDB]:
        creation = self.db.get(EventCreationDB, (user_id, request_key))
        return self.get(id=creation.event_id) if creation and creation.event_id else None

    def get_open_placements(self, *, user_id: int, source_type: SourceType, source_ids: list[int], since: datetime) -> List[EventDB]:
        return (
            self.db.query(EventDB)
            .filter(
                EventDB.user_id == user_id,
                EventDB.source_type == source_type,
                EventDB.source_id.in_(source_ids),
                EventDB.status.in_((EventStatus.PENDING, EventStatus.IN_PROGRESS)),
                EventDB.end_time > since,
            )
            .order_by(EventDB.start_time, EventDB.id)
            .all()
        )

    def create_once(self, event: EventCreate, request_key: str) -> EventDB:
        key = (event.user_id, request_key)
        creation = EventCreationDB(user_id=event.user_id, request_key=request_key)
        self.db.add(creation)
        try:
            self.db.flush()
        except IntegrityError:
            self.db.rollback()
            previous = self.db.get(EventCreationDB, key)
            if previous is not None and previous.event_id is not None:
                existing = self.get(id=previous.event_id)
                if existing is not None:
                    return existing
            raise

        db_event = EventDB(**event.model_dump())
        self.db.add(db_event)
        self.db.flush()
        creation.event_id = db_event.id
        self.db.commit()
        self.db.refresh(db_event)
        return db_event


    def get_by_user(self, *, user_id: int) -> List[EventDB]:
        """
        根据用户 ID 获取所有事件。

        Args:
            user_id (int): 用户 ID。

        Returns:
            List[EventDB]: 事件列表。
        """
        return self.db.query(self.model).filter(self.model.user_id == user_id).all()

    def segment_seconds_before(self, user_id: int, before: datetime) -> dict[tuple, int]:
        """Return work completed in earlier segments without sending event history to the client."""
        rows = self.db.query(
            EventDB.source_type, EventDB.source_id,
            func.sum(EventDB.work_log["elapsed_seconds"].as_integer()),
        ).filter(
            EventDB.user_id == user_id, EventDB.end_time <= before,
            EventDB.status == EventStatus.COMPLETED,
            EventDB.source_type.in_([SourceType.TASK, SourceType.SUBTASK]),
            EventDB.work_log["completion"].as_string() == "segment",
        ).group_by(EventDB.source_type, EventDB.source_id)
        return {(kind, source_id): int(seconds or 0) for kind, source_id, seconds in rows}

    def get_by_user_and_date_range(
        self, *, user_id: int, start_time: datetime, end_time: datetime
    ) -> List[EventDB]:
        """
        根据用户 ID 和日期范围获取事件。

        Args:
            user_id (int): 用户 ID。
            start_time (datetime): 开始时间。
            end_time (datetime): 结束时间。

        Returns:
            List[EventDB]: 事件列表。
        """
        return (
            self.db.query(self.model)
            .filter(
                self.model.user_id == user_id,
                self.model.start_time < end_time,
                self.model.end_time > start_time,
            )
            .all()
        )

    def get_by_project(self, *, user_id: int, project_id: int, since: Optional[datetime] = None) -> List[EventDB]:
        """
        根据用户与项目获取关联事件。
        支持 task / subtask 两类来源事件。
        """
        from sqlalchemy import and_, or_
        from app.db.models.projectdb import TaskDB, SubtaskDB
        query = (
            self.db.query(self.model)
            .outerjoin(
                TaskDB,
                and_(
                    self.model.source_type == SourceType.TASK,
                    self.model.source_id == TaskDB.id,
                ),
            )
            .outerjoin(
                SubtaskDB,
                and_(
                    self.model.source_type == SourceType.SUBTASK,
                    self.model.source_id == SubtaskDB.id,
                ),
            )
            .filter(
                self.model.user_id == user_id,
                or_(
                    TaskDB.project_id == project_id,
                    SubtaskDB.task.has(TaskDB.project_id == project_id),
                ),
            )
        )
        if since is not None:
            query = query.filter(EventDB.end_time > since, EventDB.status != EventStatus.CANCELED)
        return query.order_by(EventDB.start_time, EventDB.id).all()

    def get_latest_by_source(self, *, user_id: int, source_type, source_id: int) -> Optional[EventDB]:
        return (
            self.db.query(self.model)
            .filter(
                self.model.user_id == user_id,
                self.model.source_type == source_type,
                self.model.source_id == source_id,
            )
            .order_by(self.model.start_time.desc(), self.model.id.desc())
            .first()
        )

    def get_count_by_status_and_date(
        self,
        *,
        user_id: int,
        status,
        start_date: datetime,
        end_date: datetime,
    ) -> int:
        return (
            self.db.query(self.model)
            .filter(
                self.model.user_id == user_id,
                self.model.status == status,
                self.model.start_time >= start_date,
                self.model.start_time <= end_date,
            )
            .count()
        )

    def get_events_by_date_range(
        self,
        *,
        user_id: int,
        start_date: datetime,
        end_date: datetime,
    ) -> List[EventDB]:
        return self.get_by_user_and_date_range(
            user_id=user_id,
            start_time=start_date,
            end_time=end_date,
        )

    def create_multi(self, *, events_in: List[EventCreate]) -> List[EventDB]:
        """
        批量创建事件。

        Args:
            events_in (List[EventCreate]): 要创建的事件数据列表。

        Returns:
            List[EventDB]: 创建的事件对象列表。
        """
        db_events = [EventDB(**event.model_dump()) for event in events_in]
        self.db.add_all(db_events)
        self.db.commit()
        for db_event in db_events:
            self.db.refresh(db_event)
        return db_events
