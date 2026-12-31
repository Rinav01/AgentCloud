import sys as _sys
import uuid
from datetime import datetime, timezone
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    DateTime,
    ForeignKey,
    JSON,
    String,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

_sys.modules.setdefault("apps.backend.models.repository", _sys.modules[__name__])
_sys.modules.setdefault("models.repository", _sys.modules[__name__])

try:
    from apps.backend.db.base import Base
except ImportError:
    from db.base import Base

if TYPE_CHECKING:
    from .deployment import Deployment
    from .github_connection import GitHubConnection
    from .project import Project


class Repository(Base):
    __tablename__ = "repositories"
    __table_args__ = (
        UniqueConstraint(
            "project_id",
            "github_repo_id",
            name="uq_project_repository",
        ),
        {"extend_existing": True},
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        primary_key=True,
        default=uuid.uuid4,
    )
    project_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("projects.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    github_connection_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("github_connections.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    github_repo_id: Mapped[int] = mapped_column(
        BigInteger,
        index=True,
        nullable=False,
    )
    name: Mapped[str] = mapped_column(
        String(255),
        nullable=False,
    )
    full_name: Mapped[str] = mapped_column(
        String(512),
        index=True,
        nullable=False,
    )
    clone_url: Mapped[str] = mapped_column(
        String(1024),
        nullable=False,
    )
    html_url: Mapped[str | None] = mapped_column(
        String(512),
        nullable=True,
    )
    default_branch: Mapped[str] = mapped_column(
        String(100),
        default="main",
        nullable=False,
    )
    is_private: Mapped[bool] = mapped_column(
        Boolean,
        default=False,
        nullable=False,
    )
    repository_type: Mapped[str | None] = mapped_column(
        String(50),
        nullable=True,
    )
    application_type: Mapped[str | None] = mapped_column(
        String(50),
        nullable=True,
    )
    detected_languages: Mapped[list[Any] | None] = mapped_column(
        JSON,
        nullable=True,
        default=list,
    )
    last_scanned_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    metadata_json: Mapped[dict[str, Any] | None] = mapped_column(
        JSON,
        nullable=True,
    )
    last_synced_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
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
    project: Mapped["Project"] = relationship(
        "Project",
        back_populates="repositories",
    )
    github_connection: Mapped["GitHubConnection"] = relationship(
        "GitHubConnection",
        back_populates="repositories",
    )
    deployments: Mapped[list["Deployment"]] = relationship(
        "Deployment",
        back_populates="repository_rel",
        cascade="all, delete-orphan",
    )
