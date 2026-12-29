"""In-app notifications persistence and query helpers."""

from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import desc, func, select, update

try:
    from db_models import NotificationRow
except ImportError:
    from apps.backend.db_models import NotificationRow

logger = logging.getLogger("agentcloud.backend.notifications")


def _serialize(row: NotificationRow) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "user_id": str(row.user_id),
        "kind": row.kind,
        "title": row.title,
        "body": row.body,
        "href": row.href,
        "read": bool(row.read),
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


def create_notification(
    database: Any,
    *,
    user_id: str,
    kind: str = "info",
    title: str,
    body: str = "",
    href: str | None = None,
) -> dict[str, Any] | None:
    """Persist an in-app notification safely (never raises to callers)."""
    try:
        NotificationRow.__table__.create(bind=database.engine, checkfirst=True)
        now = datetime.now(timezone.utc)
        row = NotificationRow(
            id=str(uuid.uuid4()),
            user_id=str(user_id),
            kind=str(kind or "info")[:24],
            title=str(title)[:200],
            body=str(body or ""),
            href=str(href)[:255] if href else None,
            read=False,
            created_at=now,
        )
        with database.session() as s:
            s.add(row)
            s.commit()
            s.refresh(row)
        return _serialize(row)
    except Exception:
        logger.debug("create_notification failed", exc_info=True)
        return None


# The user did these themselves, so there is nothing to tell them.
_OWN_ACTIONS = ("Deployment cancelled by user", "Remediation rejected by user")


def notify_state_change(database: Any, deployment: Any, previous: Any, target: Any, error: str | None = None) -> None:
    """Tell the person who started a deployment that it is live, failed, or waits for them.

    Called by the deployment store after each saved state change, so once per change. Never raises.
    """
    try:
        owner = str(getattr(deployment, "owner_key", "") or "")
        if not owner.startswith("user:"):
            return
        before, now = str(getattr(previous, "value", previous)), str(getattr(target, "value", target))
        repository = getattr(deployment, "repository", None) or {}
        name = str(repository.get("name") or getattr(deployment, "slug", "") or "Your app")
        page = f"/projects/{deployment.id}"
        if now in {"LIVE", "RUNNING"}:
            if before in {"LIVE", "RUNNING", "STOPPED"}:
                return  # started again by hand, not a new deployment
            message = ("success", f"{name} is live", "The deployment finished and the app is running.", f"{page}/live")
        elif now in {"FAILED", "ERROR"}:
            if error in _OWN_ACTIONS:
                return
            lines = (error or "").strip().splitlines()
            reason = lines[0][:300] if lines else "Open the deployment to see what went wrong."
            message = ("error", f"{name} failed to deploy", reason, page)
        elif now == "AWAITING_APPROVAL":
            message = (
                "warning", f"{name} needs your approval",
                "The AI prepared a fix. Review it to continue; it expires after 24 hours.", f"{page}/fixes",
            )
        elif now == "AWAITING_SECRETS":
            message = (
                "warning", f"{name} needs settings",
                "Add the missing secret values to continue; it expires after 24 hours.", page,
            )
        else:
            return
        kind, title, body, href = message
        create_notification(
            database, user_id=owner.removeprefix("user:"), kind=kind, title=title, body=body, href=href
        )
    except Exception:
        logger.warning("could not notify about a state change", exc_info=True)


def list_notifications(database: Any, user_id: str, limit: int = 50) -> dict[str, Any]:
    """Return recent notifications and unread count scoped strictly to ``user_id``."""
    try:
        NotificationRow.__table__.create(bind=database.engine, checkfirst=True)
        uid = str(user_id)
        with database.session() as s:
            rows = (
                s.execute(
                    select(NotificationRow)
                    .where(NotificationRow.user_id == uid)
                    .order_by(desc(NotificationRow.created_at), desc(NotificationRow.id))
                    .limit(limit)
                )
                .scalars()
                .all()
            )
            unread = int(
                s.execute(
                    select(func.count())
                    .select_from(NotificationRow)
                    .where(NotificationRow.user_id == uid, NotificationRow.read.is_(False))
                ).scalar()
                or 0
            )
        return {
            "notifications": [_serialize(r) for r in rows],
            "unread_count": unread,
        }
    except Exception:
        logger.debug("list_notifications failed", exc_info=True)
        return {"notifications": [], "unread_count": 0}


def mark_notification_read(
    database: Any,
    user_id: str,
    notification_id: str | None = None,
) -> int:
    """Mark one notification (or all unread notifications when ``notification_id`` is None) read."""
    NotificationRow.__table__.create(bind=database.engine, checkfirst=True)
    uid = str(user_id)
    with database.session() as s:
        stmt = (
            update(NotificationRow)
            .where(NotificationRow.user_id == uid, NotificationRow.read.is_(False))
            .values(read=True)
        )
        if notification_id is not None:
            stmt = stmt.where(NotificationRow.id == str(notification_id))
        res = s.execute(stmt)
        s.commit()
        return int(res.rowcount or 0)
