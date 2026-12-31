import sys as _sys
import uuid
from datetime import datetime, timezone
from typing import TYPE_CHECKING, Any

from sqlalchemy import BigInteger, Boolean, DateTime, ForeignKey, JSON, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

_sys.modules.setdefault("apps.backend.models.github_connection", _sys.modules[__name__])
_sys.modules.setdefault("models.github_connection", _sys.modules[__name__])

try:
    from apps.backend.db.base import Base
except ImportError:
    from db.base import Base

if TYPE_CHECKING:
    from .repository import Repository
    from .user import User


class GitHubConnection(Base):
    __tablename__ = "github_connections"
    __table_args__ = (
        UniqueConstraint("user_id", "installation_id", name="uq_github_connections_user_installation"),
        {"extend_existing": True},
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        primary_key=True,
        default=uuid.uuid4,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    github_user_id: Mapped[int] = mapped_column(
        BigInteger,
        nullable=False,
    )
    installation_id: Mapped[int] = mapped_column(
        BigInteger,
        index=True,
        nullable=False,
    )
    account_login: Mapped[str] = mapped_column(
        String(255),
        index=True,
        nullable=False,
    )
    account_id: Mapped[int] = mapped_column(
        BigInteger,
        index=True,
        nullable=False,
    )
    account_type: Mapped[str] = mapped_column(
        String(50),
        default="User",
        nullable=False,
    )
    permissions: Mapped[dict[str, Any] | None] = mapped_column(
        JSON,
        nullable=True,
        default=dict,
    )
    access_token: Mapped[str | None] = mapped_column(Text, nullable=True)
    refresh_token: Mapped[str | None] = mapped_column(Text, nullable=True)
    token_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    scope: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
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
    user: Mapped["User"] = relationship(
        "User",
        back_populates="github_connections",
    )
    repositories: Mapped[list["Repository"]] = relationship(
        "Repository",
        back_populates="github_connection",
        cascade="all, delete-orphan",
    )
