import sys as _sys
import uuid
from datetime import datetime, timezone
from typing import TYPE_CHECKING

from sqlalchemy import JSON, BigInteger, Boolean, DateTime, Index, String, Uuid, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

_sys.modules.setdefault("apps.backend.models.user", _sys.modules[__name__])
_sys.modules.setdefault("models.user", _sys.modules[__name__])

try:
    from apps.backend.db.base import Base
except ImportError:
    from db.base import Base

if TYPE_CHECKING:
    from .github_connection import GitHubConnection
    from .project import Project


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        Index(
            "ix_users_github_user_id",
            "github_user_id",
            unique=True,
            postgresql_where=text("github_user_id IS NOT NULL"),
        ),
        {"extend_existing": True},
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        primary_key=True,
        default=uuid.uuid4,
    )
    email: Mapped[str] = mapped_column(
        String(255),
        unique=True,
        index=True,
        nullable=False,
    )
    email_verified: Mapped[bool] = mapped_column(
        Boolean,
        default=False,
        nullable=False,
    )
    github_user_id: Mapped[int | None] = mapped_column(
        BigInteger,
        nullable=True,
    )
    username: Mapped[str] = mapped_column(
        String(100),
        unique=True,
        index=True,
        nullable=False,
    )
    hashed_password: Mapped[str | None] = mapped_column(
        String(255),
        nullable=True,
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean,
        default=True,
        nullable=False,
    )
    is_superuser: Mapped[bool] = mapped_column(
        Boolean,
        default=False,
        nullable=False,
    )
    preferences: Mapped[dict | None] = mapped_column(
        JSON,
        nullable=True,
        default=dict,
    )

    @property
    def role(self) -> str:
        return "admin" if self.is_superuser else "user"
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    # Relationships
    github_connections: Mapped[list["GitHubConnection"]] = relationship(
        "GitHubConnection",
        back_populates="user",
        cascade="all, delete-orphan",
    )
    projects: Mapped[list["Project"]] = relationship(
        "Project",
        back_populates="user",
        cascade="all, delete-orphan",
    )
