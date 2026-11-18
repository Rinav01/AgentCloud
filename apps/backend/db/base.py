# pyrefly: ignore [missing-import]
import sys as _sys
from sqlalchemy.orm import DeclarativeBase

_sys.modules.setdefault("apps.backend.db.base", _sys.modules[__name__])
_sys.modules.setdefault("db.base", _sys.modules[__name__])


class Base(DeclarativeBase):
    """Base class for all SQLAlchemy declarative models."""
    pass
