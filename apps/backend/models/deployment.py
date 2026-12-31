import sys as _sys
import uuid
from datetime import datetime, timezone
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

_sys.modules.setdefault("apps.backend.models.deployment", _sys.modules[__name__])
_sys.modules.setdefault("models.deployment", _sys.modules[__name__])

try:
    from apps.backend.db.base import Base, FlexibleUUID
except ImportError:
    from db.base import Base, FlexibleUUID

if TYPE_CHECKING:
    from .project import Project
    from .repository import Repository


class Deployment(Base):
    __tablename__ = "deployments"
    __table_args__ = {"extend_existing": True}

    id: Mapped[uuid.UUID] = mapped_column(
        FlexibleUUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    project_id: Mapped[uuid.UUID | None] = mapped_column(
        FlexibleUUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    repository_id: Mapped[uuid.UUID | None] = mapped_column(
        FlexibleUUID(as_uuid=True),
        ForeignKey("repositories.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    triggered_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        FlexibleUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    github_installation_id: Mapped[int | None] = mapped_column(
        BigInteger,
        nullable=True,
    )
    slug: Mapped[str | None] = mapped_column(
        String(64),
        nullable=True,
        index=True,
    )
    url: Mapped[str | None] = mapped_column(
        String(255),
        nullable=True,
    )
    repository: Mapped[dict[str, Any]] = mapped_column(
        JSON,
        nullable=False,
        default=dict,
    )
    repository_info: Mapped[dict[str, Any]] = mapped_column(
        JSON,
        nullable=False,
        default=dict,
    )
    analysis: Mapped[dict[str, Any] | None] = mapped_column(
        JSON,
        nullable=True,
    )
    primary_component: Mapped[dict[str, Any] | None] = mapped_column(
        JSON,
        nullable=True,
    )
    build_result: Mapped[dict[str, Any] | None] = mapped_column(
        JSON,
        nullable=True,
    )
    test_result: Mapped[dict[str, Any] | None] = mapped_column(
        JSON,
        nullable=True,
    )
    deployment_result: Mapped[dict[str, Any] | None] = mapped_column(
        JSON,
        nullable=True,
    )
    remediation_status: Mapped[str | None] = mapped_column(
        String(32),
        nullable=True,
    )
    commit_sha: Mapped[str | None] = mapped_column(
        String(64),
        nullable=True,
    )
    state: Mapped[str] = mapped_column(
        String(50),
        nullable=False,
        default="QUEUED",
        index=True,
    )
    version: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=1,
    )
    initial_commit_sha: Mapped[str | None] = mapped_column(
        String(100),
        nullable=True,
    )
    approved_artifact_hash: Mapped[str | None] = mapped_column(
        String(100),
        nullable=True,
    )
    workspace_snapshot_uri: Mapped[str | None] = mapped_column(
        String(500),
        nullable=True,
    )
    scan_report: Mapped[dict[str, Any] | None] = mapped_column(
        JSON,
        nullable=True,
    )
    last_test_result: Mapped[dict[str, Any] | None] = mapped_column(
        JSON,
        nullable=True,
    )
    deployment_handle: Mapped[dict[str, Any] | None] = mapped_column(
        JSON,
        nullable=True,
    )
    sandbox_id: Mapped[str | None] = mapped_column(
        String(100),
        nullable=True,
    )
    error: Mapped[str | None] = mapped_column(
        Text,
        nullable=True,
    )
    requires_manual_approval: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
    )
    approved_by: Mapped[str | None] = mapped_column(
        String(100),
        nullable=True,
    )
    approval_expires_at: Mapped[datetime | None] = mapped_column(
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
    project: Mapped["Project | None"] = relationship(
        "Project",
        back_populates="deployments",
        lazy="selectin",
    )
    repository_rel: Mapped["Repository | None"] = relationship(
        "Repository",
        back_populates="deployments",
        lazy="selectin",
    )
    remediation_history: Mapped[list["RemediationAttempt"]] = relationship(
        "RemediationAttempt",
        back_populates="deployment",
        cascade="all, delete-orphan",
        order_by="RemediationAttempt.attempt_number",
        lazy="selectin",
    )
    events: Mapped[list["DeploymentEvent"]] = relationship(
        "DeploymentEvent",
        back_populates="deployment",
        cascade="all, delete-orphan",
        order_by="DeploymentEvent.created_at",
        lazy="selectin",
    )


class RemediationAttempt(Base):
    __tablename__ = "remediation_attempts"
    __table_args__ = {"extend_existing": True}

    id: Mapped[uuid.UUID] = mapped_column(
        FlexibleUUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    deployment_id: Mapped[uuid.UUID] = mapped_column(
        FlexibleUUID(as_uuid=True),
        ForeignKey("deployments.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    attempt_number: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
    )
    git_diff: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        default="",
    )
    files_modified: Mapped[list[str]] = mapped_column(
        JSON,
        nullable=False,
        default=list,
    )
    status: Mapped[str | None] = mapped_column(
        String(50),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    deployment: Mapped["Deployment"] = relationship(
        "Deployment",
        back_populates="remediation_history",
    )


class DeploymentEvent(Base):
    __tablename__ = "deployment_events"
    __table_args__ = {"extend_existing": True}

    id: Mapped[uuid.UUID] = mapped_column(
        FlexibleUUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    deployment_id: Mapped[uuid.UUID] = mapped_column(
        FlexibleUUID(as_uuid=True),
        ForeignKey("deployments.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    state: Mapped[str] = mapped_column(
        String(50),
        nullable=False,
        index=True,
    )
    version: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=1,
    )
    event_type: Mapped[str | None] = mapped_column(
        String(50),
        nullable=True,
    )
    payload: Mapped[dict[str, Any] | None] = mapped_column(
        JSON,
        nullable=True,
    )
    error: Mapped[str | None] = mapped_column(
        Text,
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    deployment: Mapped["Deployment"] = relationship(
        "Deployment",
        back_populates="events",
    )
