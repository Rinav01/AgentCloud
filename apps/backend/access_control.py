"""Unified Project-based access control, project find-or-create, and audit logging."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import and_, or_, select

from db_models import AuditLogRow


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _as_uuid(val: Any) -> uuid.UUID | None:
    if isinstance(val, uuid.UUID):
        return val
    if not val:
        return None
    s = str(val)
    if s.startswith("user:"):
        s = s.split(":", 1)[1]
    try:
        return uuid.UUID(s)
    except (ValueError, TypeError):
        return None


def _extract_user_uuid(user_or_id: Any) -> uuid.UUID | None:
    owner_key = getattr(user_or_id, "owner_key", None)
    if owner_key:
        return _as_uuid(owner_key)
    return _as_uuid(getattr(user_or_id, "id", None) or user_or_id)


def _active_installation_ids_sync(db_session: Any, user_uuid: uuid.UUID | None) -> set[int]:
    if user_uuid is None:
        return set()
    try:
        from apps.backend.models.github_connection import GitHubConnection
    except ImportError:
        from models.github_connection import GitHubConnection

    rows = db_session.execute(
        select(GitHubConnection.installation_id).where(
            GitHubConnection.user_id == user_uuid,
            GitHubConnection.is_active.is_(True),
        )
    ).scalars().all()
    return {int(r) for r in rows if r is not None}


def can_access_project(
    user_or_id: Any,
    project: Any,
    db_session: Any,
    *,
    is_superuser: bool = False,
) -> bool:
    """Authoritative access rule for a Project:

    - If ``project.github_installation_id`` is set: access comes ONLY from an active
      ``github_connections`` row for ``user_id`` (no creator bypass).
    - If ``project.github_installation_id`` is None: access comes from ``project.user_id == user.id``.
    """
    if is_superuser or getattr(user_or_id, "is_superuser", False) or getattr(user_or_id, "is_admin", False):
        return True

    uid = _extract_user_uuid(user_or_id)
    if uid is None or project is None:
        return False

    inst_id = getattr(project, "github_installation_id", None)
    if inst_id is not None:
        return int(inst_id) in _active_installation_ids_sync(db_session, uid)

    return getattr(project, "user_id", None) == uid


def accessible_projects(user_or_id: Any, db_session: Any, *, is_superuser: bool = False) -> list[Any]:
    """Return all Projects accessible to ``user_or_id`` under the authoritative access rule."""
    try:
        from apps.backend.models.project import Project
    except ImportError:
        from models.project import Project

    if is_superuser or getattr(user_or_id, "is_superuser", False) or getattr(user_or_id, "is_admin", False):
        return list(db_session.execute(select(Project).order_by(Project.created_at.desc())).scalars().all())

    uid = _extract_user_uuid(user_or_id)
    if uid is None:
        return []

    inst_ids = _active_installation_ids_sync(db_session, uid)
    if inst_ids:
        cond = or_(
            Project.github_installation_id.in_(inst_ids),
            and_(Project.github_installation_id.is_(None), Project.user_id == uid),
        )
    else:
        cond = and_(Project.github_installation_id.is_(None), Project.user_id == uid)

    return list(db_session.execute(select(Project).where(cond).order_by(Project.created_at.desc())).scalars().all())


async def accessible_projects_async(user: Any, db: Any) -> list[Any]:
    """AsyncSession variant of ``accessible_projects`` for FastAPI async routes."""
    try:
        from apps.backend.models.github_connection import GitHubConnection
        from apps.backend.models.project import Project
    except ImportError:
        from models.github_connection import GitHubConnection
        from models.project import Project

    if getattr(user, "is_superuser", False):
        res = await db.execute(select(Project).order_by(Project.created_at.desc()))
        return list(res.scalars().all())

    uid = _as_uuid(getattr(user, "id", user))
    if uid is None:
        return []

    inst_rows = (
        await db.execute(
            select(GitHubConnection.installation_id).where(
                GitHubConnection.user_id == uid,
                GitHubConnection.is_active.is_(True),
            )
        )
    ).scalars().all()
    inst_ids = {int(r) for r in inst_rows if r is not None}

    if inst_ids:
        cond = or_(
            Project.github_installation_id.in_(inst_ids),
            and_(Project.github_installation_id.is_(None), Project.user_id == uid),
        )
    else:
        cond = and_(Project.github_installation_id.is_(None), Project.user_id == uid)

    res = await db.execute(select(Project).where(cond).order_by(Project.created_at.desc()))
    return list(res.scalars().all())


async def project_owners_async(db: Any) -> dict[str, str]:
    """Project id -> id of the person it counts for, for administrators' lists and totals.

    Projects of a GitHub installation have no owner of their own, so they count for
    whoever started the latest deployment.
    """
    from sqlalchemy import select

    try:
        from apps.backend.models.project import Project
    except ImportError:
        from models.project import Project
    from db_models import DeploymentRow

    starters: dict[str, str | None] = {}
    deployments = await db.execute(
        select(DeploymentRow.project_id, DeploymentRow.triggered_by_user_id)
        .where(DeploymentRow.project_id.is_not(None))
        .order_by(DeploymentRow.updated_at.desc())
    )
    for project_id, starter in deployments.all():
        starters.setdefault(str(project_id), starter)
    projects = await db.execute(select(Project.id, Project.user_id))
    owners = {str(pid): user_id or starters.get(str(pid)) for pid, user_id in projects.all()}
    return {pid: str(owner) for pid, owner in owners.items() if owner}


async def can_access_project_async(user: Any, project: Any, db: Any) -> bool:
    """AsyncSession variant of ``can_access_project``."""
    if getattr(user, "is_superuser", False):
        return True
    uid = _as_uuid(getattr(user, "id", user))
    if uid is None or project is None:
        return False

    inst_id = getattr(project, "github_installation_id", None)
    if inst_id is not None:
        try:
            from apps.backend.models.github_connection import GitHubConnection
        except ImportError:
            from models.github_connection import GitHubConnection

        row = (
            await db.execute(
                select(GitHubConnection.id).where(
                    GitHubConnection.user_id == uid,
                    GitHubConnection.installation_id == int(inst_id),
                    GitHubConnection.is_active.is_(True),
                )
            )
        ).scalar_one_or_none()
        return row is not None

    return getattr(project, "user_id", None) == uid


def find_or_create_project_for_deployment(
    db_session: Any,
    *,
    user_id: uuid.UUID | None,
    github_installation_id: int | None,
    github_repo_id: int | None,
    name: str,
    slug: str,
) -> Any:
    """Find or create a Project keyed on (github_installation_id, github_repo_id) or (user_id, slug)."""
    try:
        from apps.backend.models.project import Project
    except ImportError:
        from models.project import Project

    if github_installation_id is not None and github_repo_id is not None:
        existing = db_session.execute(
            select(Project).where(
                Project.github_installation_id == int(github_installation_id),
                Project.github_repo_id == int(github_repo_id),
            )
        ).scalar_one_or_none()
        if existing is not None:
            return existing
        proj = Project(
            id=uuid.uuid4(),
            user_id=None,  # installation-owned projects do not grant creator bypass
            github_installation_id=int(github_installation_id),
            github_repo_id=int(github_repo_id),
            name=name[:120] or "app",
            slug=slug[:140],
            status="ACTIVE",
            configuration={},
        )
        db_session.add(proj)
        db_session.flush()
        return proj

    if user_id is not None:
        existing = db_session.execute(
            select(Project).where(
                Project.github_installation_id.is_(None),
                Project.user_id == user_id,
                Project.slug == slug[:140],
            )
        ).scalar_one_or_none()
        if existing is not None:
            return existing

    proj = Project(
        id=uuid.uuid4(),
        user_id=user_id,
        github_installation_id=int(github_installation_id) if github_installation_id is not None else None,
        github_repo_id=int(github_repo_id) if github_repo_id is not None else None,
        name=name[:120] or "app",
        slug=slug[:140],
        status="ACTIVE",
        configuration={},
    )
    db_session.add(proj)
    db_session.flush()
    return proj


def record_audit_event(
    db_session: Any,
    *,
    actor_user_id: uuid.UUID | str | None,
    event_type: str,
    target_type: str,
    target_id: str,
    meta: dict[str, Any] | None = None,
) -> None:
    """Write an audit log entry for connection created, removed, or linked."""
    uid = _as_uuid(actor_user_id)
    db_session.add(
        AuditLogRow(
            id=str(uuid.uuid4()),
            actor_user_id=str(uid) if uid else None,
            event_type=event_type,
            target_type=target_type,
            target_id=str(target_id),
            meta=meta or {},
            created_at=_utcnow(),
        )
    )
