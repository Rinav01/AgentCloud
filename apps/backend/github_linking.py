"""Signed single-use OAuth state (Postgres-backed) and secure GitHub account linking."""

from __future__ import annotations

import hashlib
import hmac
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import delete, func, select

from config import settings
from db_models import OAuthStateRow
from stores import _Cipher


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _sign_nonce(nonce: str) -> str:
    return hmac.new(
        settings.SESSION_SECRET.encode("utf-8"),
        nonce.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def create_oauth_state(db: Any, user_id: str | None = None, ttl_seconds: int = 600) -> str:
    """Create a signed, single-use OAuth state token persisted in Postgres."""
    nonce = secrets.token_urlsafe(24)
    now = _utcnow()
    expires = now + timedelta(seconds=ttl_seconds)
    with db.session() as s:
        s.add(OAuthStateRow(nonce=nonce, user_id=user_id, expires_at=expires, created_at=now))
        s.commit()
    return f"{nonce}.{_sign_nonce(nonce)}"


def consume_oauth_state(
    db: Any,
    state: str | None,
    expected_cookie_state: str | None,
) -> tuple[bool, str | None]:
    """Validate HMAC signature, cookie match, and atomically consume the single-use nonce in Postgres."""
    if not state or not expected_cookie_state:
        return False, None
    if not hmac.compare_digest(state, expected_cookie_state):
        return False, None
    if "." not in state:
        return False, None
    nonce, _, sig = state.partition(".")
    if not nonce or not hmac.compare_digest(sig, _sign_nonce(nonce)):
        return False, None

    now = _utcnow()
    with db.session() as s:
        stmt = (
            delete(OAuthStateRow)
            .where(OAuthStateRow.nonce == nonce, OAuthStateRow.expires_at > now)
            .returning(OAuthStateRow.user_id)
        )
        row = s.execute(stmt).first()
        s.commit()
        if row is None:
            return False, None
        return True, row[0]


def resolve_or_link_github_user(
    db: Any,
    *,
    github_user_id: int,
    github_login: str,
    github_verified_email: str | None,
    bound_user_id: str | None,
) -> tuple[Any | None, bool]:
    """Resolve or safely link a local User for a GitHub identity keyed by numeric github_user_id.

    Returns ``(user, needs_password_link)``.
    - Never auto-links by email unless BOTH GitHub email is verified AND ``users.email_verified`` is True.
    - GitHub-only sign-in finds/creates by ``github_user_id`` without creating duplicates.
    """
    try:
        from apps.backend.models.user import User
    except ImportError:
        from models.user import User

    with db.session() as s:
        if bound_user_id:
            try:
                uid = uuid.UUID(str(bound_user_id))
            except (ValueError, TypeError):
                return None, False
            user = s.execute(select(User).where(User.id == uid)).scalar_one_or_none()
            if user is None or not user.is_active:
                return None, False
            existing_owner = s.execute(
                select(User).where(User.github_user_id == github_user_id)
            ).scalar_one_or_none()
            if existing_owner is not None and existing_owner.id != user.id:
                raise ValueError("GitHub account is already linked to another user")
            user.github_user_id = github_user_id
            s.add(user)
            try:
                from access_control import record_audit_event
                record_audit_event(
                    s,
                    actor_user_id=user.id,
                    event_type="connection.linked",
                    target_type="user",
                    target_id=str(user.id),
                    meta={"github_user_id": github_user_id, "github_login": github_login},
                )
            except Exception:
                pass
            s.commit()
            s.refresh(user)
            s.expunge(user)
            return user, False

        # 1. Lookup by numeric github_user_id
        user = s.execute(select(User).where(User.github_user_id == github_user_id)).scalar_one_or_none()
        if user is not None:
            if not user.is_active:
                return None, False
            s.expunge(user)
            return user, False

        # 2. Check existing local user by email ONLY if GitHub email is verified
        if github_verified_email:
            local = s.execute(
                select(User).where(func.lower(User.email) == github_verified_email.lower())
            ).scalar_one_or_none()
            if local is not None:
                if getattr(local, "email_verified", False) is True:
                    local.github_user_id = github_user_id
                    s.add(local)
                    s.commit()
                    s.refresh(local)
                    s.expunge(local)
                    return local, False
                # Unverified local email: require password login + explicit link confirmation
                return None, True

        # 3. GitHub-only sign-in: create new User keyed on github_user_id
        base_username = (github_login or f"gh-{github_user_id}").strip()[:80]
        username = base_username
        if s.execute(select(User).where(User.username == username)).scalar_one_or_none() is not None:
            username = f"{base_username}-{github_user_id}"[:100]
        email = github_verified_email or f"gh-{github_user_id}@users.noreply.github.com"
        new_user = User(
            id=uuid.uuid4(),
            email=email,
            email_verified=bool(github_verified_email),
            github_user_id=github_user_id,
            username=username,
            hashed_password=None,
            is_active=True,
            is_superuser=False,
        )
        s.add(new_user)
        s.commit()
        s.refresh(new_user)
        s.expunge(new_user)
        return new_user, False


def upsert_github_connections(
    db: Any,
    *,
    user_id: uuid.UUID,
    github_user_id: int,
    installations: list[dict[str, Any]],
    user_token: str,
) -> list[int]:
    """Idempotently upsert ``github_connections`` on ``UNIQUE(user_id, installation_id)``."""
    try:
        from apps.backend.models.github_connection import GitHubConnection
    except ImportError:
        from models.github_connection import GitHubConnection

    cipher = _Cipher(settings.SECRETS_ENCRYPTION_KEY)
    encrypted_token = cipher.encrypt(user_token) if user_token else None
    now = _utcnow()
    inst_ids: list[int] = []

    with db.session() as s:
        for inst in installations:
            inst_id = int(inst["id"])
            inst_ids.append(inst_id)
            acct = inst.get("account") or {}
            acct_login = str(acct.get("login") or f"inst-{inst_id}")
            acct_id = int(acct.get("id") or inst_id)
            acct_type = str(acct.get("type") or "User")
            perms = inst.get("permissions") if isinstance(inst.get("permissions"), dict) else {}

            existing = s.execute(
                select(GitHubConnection).where(
                    GitHubConnection.user_id == user_id,
                    GitHubConnection.installation_id == inst_id,
                )
            ).scalar_one_or_none()

            if existing is not None:
                existing.github_user_id = github_user_id
                existing.account_login = acct_login
                existing.account_id = acct_id
                existing.account_type = acct_type
                existing.permissions = perms
                if encrypted_token:
                    existing.access_token = encrypted_token
                existing.is_active = True
                existing.verified_at = now
                s.add(existing)
            else:
                s.add(
                    GitHubConnection(
                        id=uuid.uuid4(),
                        user_id=user_id,
                        github_user_id=github_user_id,
                        installation_id=inst_id,
                        account_login=acct_login,
                        account_id=acct_id,
                        account_type=acct_type,
                        permissions=perms,
                        access_token=encrypted_token,
                        is_active=True,
                        verified_at=now,
                    )
                )
                try:
                    from access_control import record_audit_event
                    record_audit_event(
                        s,
                        actor_user_id=user_id,
                        event_type="connection.created",
                        target_type="github_connection",
                        target_id=str(inst_id),
                        meta={"account_login": acct_login, "github_user_id": github_user_id},
                    )
                except Exception:
                    pass
        s.commit()

    return inst_ids
