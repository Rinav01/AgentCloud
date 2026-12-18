# pyrefly: ignore [missing-import]
import sys as _sys
import uuid as _uuid

from sqlalchemy import Uuid
from sqlalchemy.orm import DeclarativeBase
from sqlalchemy.types import TypeDecorator

_sys.modules.setdefault("apps.backend.db.base", _sys.modules[__name__])
_sys.modules.setdefault("db.base", _sys.modules[__name__])


class FlexibleUUID(TypeDecorator):
    """UUID column type accepting both uuid.UUID and str UUID inputs transparently."""

    impl = Uuid
    cache_ok = True

    def __init__(self, as_uuid: bool = True) -> None:
        self._as_uuid = as_uuid
        super().__init__(as_uuid=as_uuid)

    def process_bind_param(self, value, dialect):
        if value is None:
            return None
        if isinstance(value, str):
            parsed = _uuid.UUID(value)
            return parsed if self._as_uuid else str(parsed)
        if isinstance(value, _uuid.UUID):
            return value if self._as_uuid else str(value)
        return value


class Base(DeclarativeBase):
    """Single canonical Base class for all SQLAlchemy declarative models."""
    pass
