"""What AgentCloud stores about one person: finding it, exporting it and removing it."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import delete, func, or_, select, update

try:
    from apps.backend.models.github_connection import GitHubConnection
    from apps.backend.models.project import Project
    from apps.backend.models.repository import Repository
    from apps.backend.models.user import User
except ImportError:
    from models.github_connection import GitHubConnection
    from models.project import Project
    from models.repository import Repository
    from models.user import User

from db_models import AppSecretRow, AuditLogRow, DeploymentRow, NotificationRow, OAuthStateRow, SessionRow


@dataclass
class AccountApps:
    own: list[Any] = field(default_factory=list)  # removed together with the account
    shared: list[Any] = field(default_factory=list)  # teammates still use these


def account_apps(database: Any, user_id: uuid.UUID) -> AccountApps:
    """The apps this person started or is the only one to reach.

    Apps of a GitHub installation are shared by everyone connected to it, so they stay while
    another person has it connected, or if another person started them.
    """
    with database.session() as s:
        mine_connected = set(
            s.scalars(select(GitHubConnection.installation_id).where(GitHubConnection.user_id == user_id))
        )
        others_connected = set(
            s.scalars(
                select(GitHubConnection.installation_id).where(
                    GitHubConnection.user_id != user_id, GitHubConnection.is_active.is_(True)
                )
            )
        )
        rows = s.execute(
            select(DeploymentRow, Project)
            .outerjoin(Project, DeploymentRow.project_id == Project.id)
            .where(
                or_(
                    DeploymentRow.triggered_by_user_id == user_id,
                    Project.user_id == user_id,
                    DeploymentRow.github_installation_id.in_(mine_connected),
                    Project.github_installation_id.in_(mine_connected),
                )
            )
            .order_by(DeploymentRow.created_at)
        ).all()

        apps = AccountApps()
        for row, project in rows:
            starter = row.triggered_by_user_id
            installation = (project.github_installation_id if project else None) or row.github_installation_id
            if starter is not None and uuid.UUID(str(starter)) != user_id:
                if project is not None and project.user_id == user_id:
                    apps.shared.append(row)
            elif installation is not None and installation in others_connected:
                if starter is not None:
                    apps.shared.append(row)
            else:
                apps.own.append(row)
        return apps


def app_summary(row: Any) -> dict[str, Any]:
    repository = row.repository or row.repository_info or {}
    database = ((row.deployment_result or {}).get("_db") or {}).get("mode") or (row.analysis or {}).get("_db_mode")
    return {
        "id": str(row.id),
        "name": repository.get("name") or row.slug or "app",
        "state": row.state,
        "url": row.url,
        "has_database": database == "provisioned",
    }


def is_last_admin(database: Any, user: Any) -> bool:
    if not user.is_superuser:
        return False
    with database.session() as s:
        others = s.scalar(
            select(func.count())
            .select_from(User)
            .where(User.is_superuser.is_(True), User.is_active.is_(True), User.id != user.id)
        )
    return not others


def _iso(value: Any) -> str | None:
    return value.isoformat() if value else None


def export_account(database: Any, user: Any) -> dict[str, Any]:
    """Everything stored about this person, without passwords, tokens or secret values."""
    apps = account_apps(database, user.id)
    rows = apps.own + apps.shared
    with database.session() as s:
        secret_names: dict[str, list[str]] = {}
        for deployment_id, key in s.execute(
            select(AppSecretRow.deployment_id, AppSecretRow.key)
            .where(AppSecretRow.deployment_id.in_([str(r.id) for r in apps.own]))
            .order_by(AppSecretRow.key)
        ):
            secret_names.setdefault(str(deployment_id), []).append(key)
        connections = s.scalars(select(GitHubConnection).where(GitHubConnection.user_id == user.id)).all()
        projects = s.scalars(select(Project).where(Project.user_id == user.id)).all()
        notifications = s.scalars(
            select(NotificationRow).where(NotificationRow.user_id == str(user.id)).order_by(NotificationRow.created_at)
        ).all()
        sessions = s.scalars(
            select(SessionRow).where(SessionRow.owner_key == f"user:{user.id}").order_by(SessionRow.created_at)
        ).all()
        activity = s.scalars(
            select(AuditLogRow).where(AuditLogRow.actor_user_id == str(user.id)).order_by(AuditLogRow.created_at)
        ).all()

    return {
        "note": (
            "Secret values, passwords and access tokens are left out. "
            "The contents of your apps' own databases are not included either."
        ),
        "profile": {
            "id": str(user.id),
            "username": user.username,
            "email": user.email,
            "email_verified": bool(user.email_verified),
            "github_user_id": user.github_user_id,
            "role": user.role,
            "created_at": _iso(user.created_at),
            "preferences": user.preferences or {},
        },
        "github_connections": [
            {
                "account": c.account_login,
                "account_type": c.account_type,
                "installation_id": c.installation_id,
                "active": bool(c.is_active),
                "created_at": _iso(c.created_at),
            }
            for c in connections
        ],
        "projects": [
            {"id": str(p.id), "name": p.name, "description": p.description, "created_at": _iso(p.created_at)}
            for p in projects
        ],
        "apps": [
            {
                **app_summary(r),
                "repository": (r.repository or r.repository_info or {}).get("full_name"),
                "commit": r.commit_sha,
                "error": r.error,
                "secret_names": secret_names.get(str(r.id), []),
                "created_at": _iso(r.created_at),
                "updated_at": _iso(r.updated_at),
            }
            for r in rows
        ],
        "notifications": [
            {"title": n.title, "body": n.body, "read": bool(n.read), "created_at": _iso(n.created_at)}
            for n in notifications
        ],
        "sign_ins": [{"created_at": _iso(x.created_at), "expires_at": _iso(x.expires_at)} for x in sessions],
        "activity": [
            {"event": a.event_type, "target_type": a.target_type, "created_at": _iso(a.created_at)} for a in activity
        ],
    }


def delete_account_records(database: Any, user_id: uuid.UUID, removed_project_ids: set[str]) -> None:
    """Delete the account and its records in one transaction, once its apps are gone.

    Sessions go too: a session without its account would create an empty account again.
    """
    with database.session() as s:
        s.execute(delete(SessionRow).where(SessionRow.owner_key == f"user:{user_id}"))
        s.execute(delete(NotificationRow).where(NotificationRow.user_id == str(user_id)))
        s.execute(delete(OAuthStateRow).where(OAuthStateRow.user_id == str(user_id)))
        s.execute(update(AuditLogRow).where(AuditLogRow.actor_user_id == str(user_id)).values(actor_user_id=None))
        s.execute(
            update(DeploymentRow).where(DeploymentRow.triggered_by_user_id == user_id).values(triggered_by_user_id=None)
        )

        used = {str(p) for p in s.scalars(select(DeploymentRow.project_id).where(DeploymentRow.project_id.is_not(None)))}
        own = {str(p) for p in s.scalars(select(Project.id).where(Project.user_id == user_id))}
        for project_id in (own | removed_project_ids) - used:
            s.execute(delete(Repository).where(Repository.project_id == uuid.UUID(project_id)))
            s.execute(delete(Project).where(Project.id == uuid.UUID(project_id)))
        # Shared apps still use the rest; without this they would be deleted along with the account.
        s.execute(update(Project).where(Project.user_id == user_id).values(user_id=None))

        connections = select(GitHubConnection.id).where(GitHubConnection.user_id == user_id)
        s.execute(delete(Repository).where(Repository.github_connection_id.in_(connections)))
        s.execute(delete(GitHubConnection).where(GitHubConnection.user_id == user_id))
        s.execute(delete(User).where(User.id == user_id))
        s.commit()
