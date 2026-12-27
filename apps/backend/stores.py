"""Session, remediation-job and app-secret stores.

Each store has an in-memory implementation (unit tests, single-process dev) and a SQL one
(Postgres in production). Deployment records live in ``deployment.py`` (in-memory) and
``deployment_store_sql.py`` (SQL).
"""

from __future__ import annotations

import base64
import hashlib
import os
import re
import secrets as pysecrets
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from threading import RLock
from typing import Any, Protocol

from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

LOGIN_CODE_TTL = timedelta(minutes=2)
ENV_KEY_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,127}$")


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def as_utc(value: datetime | None) -> datetime | None:
    """SQLite drops tzinfo; normalise everything we read back to aware UTC."""
    if value is None:
        return None
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


# ---------------------------------------------------------------------------
# Sessions
# ---------------------------------------------------------------------------

@dataclass
class SessionRecord:
    id: str
    installation_id: int
    github_user_id: int | None = None
    github_login: str | None = None
    created_at: datetime = field(default_factory=utcnow)
    expires_at: datetime = field(default_factory=utcnow)
    owner_key_override: str | None = None
    role: str = "user"
    status: str = "ACTIVE"
    closed_at: datetime | None = None

    @property
    def owner_key(self) -> str:
        """Who owns resources created in this session."""
        if self.owner_key_override:
            return self.owner_key_override
        if self.github_user_id is not None:
            return f"user:{self.github_user_id}"
        return f"installation:{self.installation_id}"

    @property
    def is_admin(self) -> bool:
        return self.role.lower() == "admin"

    @property
    def is_active(self) -> bool:
        return self.status == "ACTIVE"


class SessionStore(Protocol):
    def create(self, installation_id: int, github_user_id: int | None = None, github_login: str | None = None) -> tuple[str, SessionRecord]:
        """Create a pending session; returns a short-lived one-time login code (not the bearer token)."""

    def redeem_login_code(self, code: str) -> tuple[str, SessionRecord] | None:
        """Exchange the login code for a fresh bearer token (single use)."""

    def get(self, token: str) -> SessionRecord | None: ...

    def revoke(self, token: str) -> None: ...


class InMemorySessionStore:
    def __init__(self, ttl_hours: int = 24) -> None:
        self.ttl = timedelta(hours=ttl_hours)
        self._lock = RLock()
        self._rows: dict[str, dict[str, Any]] = {}

    def create(self, installation_id, github_user_id=None, github_login=None, owner_key_override=None):
        code = pysecrets.token_urlsafe(32)
        now = utcnow()
        record = SessionRecord(
            str(uuid.uuid4()),
            int(installation_id),
            github_user_id,
            github_login,
            now,
            now + self.ttl,
            owner_key_override=owner_key_override,
        )
        with self._lock:
            self._rows[record.id] = {
                "record": record,
                "token_hash": None,
                "code_hash": hash_token(code),
                "code_expires": now + LOGIN_CODE_TTL,
            }
        return code, record

    def redeem_login_code(self, code):
        code_hash = hash_token(code)
        with self._lock:
            for row in self._rows.values():
                if row["code_hash"] == code_hash:
                    row["code_hash"] = None
                    if row["code_expires"] < utcnow():
                        return None
                    token = pysecrets.token_urlsafe(32)
                    row["token_hash"] = hash_token(token)
                    return token, row["record"]
        return None

    def get(self, token):
        token_hash = hash_token(token)
        with self._lock:
            for row in self._rows.values():
                if row["token_hash"] == token_hash:
                    rec = row["record"]
                    return rec if rec.is_active and rec.expires_at > utcnow() else None
        return None

    def revoke(self, token):
        token_hash = hash_token(token)
        now = utcnow()
        with self._lock:
            for key, row in list(self._rows.items()):
                if row["token_hash"] == token_hash:
                    row["record"].status = "CLOSED"
                    row["record"].closed_at = now
                    del self._rows[key]

    def create_direct(
        self,
        *,
        owner_key: str,
        role: str = "user",
        installation_id: int = 0,
        github_user_id: int | None = None,
        github_login: str | None = None,
    ) -> tuple[str, SessionRecord]:
        token = pysecrets.token_urlsafe(32)
        now = utcnow()
        record = SessionRecord(
            str(uuid.uuid4()),
            int(installation_id),
            github_user_id,
            github_login,
            now,
            now + self.ttl,
            owner_key_override=owner_key,
            role=role,
        )
        with self._lock:
            self._rows[record.id] = {
                "record": record,
                "token_hash": hash_token(token),
                "code_hash": None,
                "code_expires": now,
            }
        return token, record

    def close_for_owner(self, owner_key: str, *, keep_sid: str | None = None) -> int:
        closed = 0
        now = utcnow()
        with self._lock:
            for row in self._rows.values():
                rec = row["record"]
                if rec.owner_key == owner_key and rec.id != keep_sid and rec.status == "ACTIVE":
                    rec.status = "CLOSED"
                    rec.closed_at = now
                    row["token_hash"] = None
                    closed += 1
        return closed

    def revoke_all_for_owner(self, owner_key: str) -> int:
        return self.close_for_owner(owner_key, keep_sid=None)


class SqlSessionStore:
    def __init__(self, database, ttl_hours: int = 24) -> None:
        self.db = database
        self.ttl = timedelta(hours=ttl_hours)

    @staticmethod
    def _record(row) -> SessionRecord:
        return SessionRecord(
            row.id,
            row.installation_id,
            row.github_user_id,
            row.github_login,
            as_utc(row.created_at),
            as_utc(row.expires_at),
            owner_key_override=getattr(row, "owner_key", None) or None,
            role=getattr(row, "role", None) or "user",
            status=getattr(row, "status", "ACTIVE") or "ACTIVE",
            closed_at=as_utc(getattr(row, "closed_at", None)),
        )

    def create(self, installation_id, github_user_id=None, github_login=None, owner_key_override=None):
        from db_models import SessionRow

        code = pysecrets.token_urlsafe(32)
        now = utcnow()
        owner_key = owner_key_override or (
            f"user:{github_user_id}" if github_user_id is not None else f"installation:{int(installation_id)}"
        )
        row = SessionRow(
            id=str(uuid.uuid4()),
            installation_id=int(installation_id),
            github_user_id=github_user_id,
            github_login=github_login,
            owner_key=owner_key,
            status="ACTIVE",
            login_code_hash=hash_token(code),
            login_code_expires_at=now + LOGIN_CODE_TTL,
            created_at=now,
            expires_at=now + self.ttl,
        )
        with self.db.session() as s:
            s.add(row)
            s.commit()
            return code, self._record(row)

    def redeem_login_code(self, code):
        from db_models import SessionRow

        with self.db.session() as s:
            row = s.query(SessionRow).filter(SessionRow.login_code_hash == hash_token(code)).with_for_update().one_or_none()
            if row is None or getattr(row, "status", "ACTIVE") != "ACTIVE":
                return None
            row.login_code_hash = None
            if as_utc(row.login_code_expires_at) < utcnow():
                s.commit()
                return None
            token = pysecrets.token_urlsafe(32)
            row.token_hash = hash_token(token)
            s.commit()
            return token, self._record(row)

    def get(self, token):
        from db_models import SessionRow

        with self.db.session() as s:
            row = s.query(SessionRow).filter(SessionRow.token_hash == hash_token(token)).one_or_none()
            if row is None or getattr(row, "status", "ACTIVE") != "ACTIVE" or as_utc(row.expires_at) <= utcnow():
                return None
            return self._record(row)

    def revoke(self, token):
        from db_models import SessionRow

        now = utcnow()
        with self.db.session() as s:
            rows = s.query(SessionRow).filter(SessionRow.token_hash == hash_token(token)).all()
            for row in rows:
                row.status = "CLOSED"
                row.closed_at = now
                row.token_hash = None
            s.commit()

    def create_direct(
        self,
        *,
        owner_key: str,
        role: str = "user",
        installation_id: int = 0,
        github_user_id: int | None = None,
        github_login: str | None = None,
    ) -> tuple[str, SessionRecord]:
        from db_models import SessionRow

        token = pysecrets.token_urlsafe(32)
        now = utcnow()
        row = SessionRow(
            id=str(uuid.uuid4()),
            installation_id=int(installation_id),
            github_user_id=github_user_id,
            github_login=github_login,
            owner_key=owner_key,
            status="ACTIVE",
            token_hash=hash_token(token),
            created_at=now,
            expires_at=now + self.ttl,
        )
        with self.db.session() as s:
            s.add(row)
            s.commit()
            rec = self._record(row)
            rec.role = role
            return token, rec

    def close_for_owner(self, owner_key: str, *, keep_sid: str | None = None) -> int:
        from db_models import SessionRow

        now = utcnow()
        with self.db.session() as s:
            q = s.query(SessionRow).filter(SessionRow.owner_key == owner_key, SessionRow.status == "ACTIVE")
            if keep_sid:
                q = q.filter(SessionRow.id != keep_sid)
            rows = q.all()
            for row in rows:
                row.status = "CLOSED"
                row.closed_at = now
                row.token_hash = None
            s.commit()
            return len(rows)

    def revoke_all_for_owner(self, owner_key: str) -> int:
        return self.close_for_owner(owner_key, keep_sid=None)

    def purge_expired(self) -> int:
        from db_models import SessionRow

        with self.db.session() as s:
            count = s.query(SessionRow).filter(SessionRow.expires_at <= utcnow()).delete()
            s.commit()
            return count


# ---------------------------------------------------------------------------
# Remediation jobs
# ---------------------------------------------------------------------------

@dataclass
class RemediationJob:
    id: str
    deployment_id: str
    sandbox_id: str | None
    status: str
    result: dict[str, Any] | None = None
    error: str | None = None
    created_at: datetime = field(default_factory=utcnow)
    updated_at: datetime = field(default_factory=utcnow)


class RemediationJobStore(Protocol):
    def save(self, deployment_id: str, sandbox_id: str | None, status: str, result: dict | None = None, error: str | None = None) -> RemediationJob: ...

    def latest(self, deployment_id: str) -> RemediationJob | None: ...


class InMemoryRemediationJobStore:
    def __init__(self) -> None:
        self._lock = RLock()
        self._jobs: dict[str, list[RemediationJob]] = {}

    def save(self, deployment_id, sandbox_id, status, result=None, error=None):
        job = RemediationJob(str(uuid.uuid4()), deployment_id, sandbox_id, str(status), result, error)
        with self._lock:
            self._jobs.setdefault(deployment_id, []).append(job)
        return job

    def latest(self, deployment_id):
        with self._lock:
            jobs = self._jobs.get(deployment_id) or []
            return jobs[-1] if jobs else None

    def list_for(self, deployment_id: str) -> list[RemediationJob]:
        with self._lock:
            return list(self._jobs.get(deployment_id) or [])

    def delete_for(self, deployment_id: str) -> None:
        with self._lock:
            self._jobs.pop(deployment_id, None)


class SqlRemediationJobStore:
    def __init__(self, database) -> None:
        self.db = database

    @staticmethod
    def _job(row) -> RemediationJob:
        return RemediationJob(row.id, row.deployment_id, row.sandbox_id, row.status, row.result, row.error, as_utc(row.created_at), as_utc(row.updated_at))

    def save(self, deployment_id, sandbox_id, status, result=None, error=None):
        from db_models import RemediationJobRow

        now = utcnow()
        row = RemediationJobRow(
            id=str(uuid.uuid4()), deployment_id=deployment_id, sandbox_id=sandbox_id, status=str(status),
            result=result, error=error, created_at=now, updated_at=now,
        )
        with self.db.session() as s:
            s.add(row)
            s.commit()
            return self._job(row)

    def latest(self, deployment_id):
        from db_models import RemediationJobRow

        with self.db.session() as s:
            row = (
                s.query(RemediationJobRow)
                .filter(RemediationJobRow.deployment_id == deployment_id)
                .order_by(RemediationJobRow.created_at.desc())
                .first()
            )
            return self._job(row) if row else None

    def list_for(self, deployment_id: str) -> list[RemediationJob]:
        from db_models import RemediationJobRow

        with self.db.session() as s:
            rows = (
                s.query(RemediationJobRow)
                .filter(RemediationJobRow.deployment_id == deployment_id)
                .order_by(RemediationJobRow.created_at.asc())
                .all()
            )
            return [self._job(r) for r in rows]

    def delete_for(self, deployment_id: str) -> None:
        from db_models import RemediationJobRow

        with self.db.session() as s:
            s.query(RemediationJobRow).filter(RemediationJobRow.deployment_id == deployment_id).delete()
            s.commit()


# ---------------------------------------------------------------------------
# App secrets (AES-256-GCM encrypted at rest, never returned in plaintext)
# ---------------------------------------------------------------------------

class SecretsUnavailableError(RuntimeError):
    """SECRETS_ENCRYPTION_KEY is missing or invalid."""


UNREADABLE_SECRET_MASK = "Can't be read"


def mask_secret_value(value: str) -> str:
    """Return a masked display placeholder showing at most the trailing 4 characters."""
    if not value or len(value) < 6:
        return "••••••"
    return f"••••{value[-4:]}"


class _Cipher:
    def __init__(self, key: str | None) -> None:
        self._aes_key: bytes | None = None
        self._fernet: Fernet | None = None
        if key:
            key_str = key.decode() if isinstance(key, bytes) else str(key)
            key_bytes = key_str.encode("utf-8")
            try:
                decoded = base64.urlsafe_b64decode(key_bytes)
                if len(decoded) == 32:
                    self._aes_key = decoded
                    try:
                        self._fernet = Fernet(key_bytes)
                    except Exception:
                        self._fernet = None
                    return
            except Exception:
                pass
            # Derive a fixed 32-byte AES-256 key from arbitrary passphrase keys
            if len(key_bytes) >= 16:
                self._aes_key = hashlib.sha256(key_bytes).digest()
                try:
                    self._fernet = Fernet(base64.urlsafe_b64encode(self._aes_key))
                except Exception:
                    self._fernet = None
            else:
                raise SecretsUnavailableError("SECRETS_ENCRYPTION_KEY must be a 32-byte base64 key or >=16 chars")

    def _require_aes(self) -> bytes:
        if self._aes_key is None:
            raise SecretsUnavailableError("SECRETS_ENCRYPTION_KEY is not configured")
        return self._aes_key

    def encrypt(self, value: str, *, aad: str | bytes | None = None) -> str:
        key_bytes = self._require_aes()
        nonce = os.urandom(12)
        aad_bytes = aad.encode("utf-8") if isinstance(aad, str) else aad
        ct = AESGCM(key_bytes).encrypt(nonce, value.encode("utf-8"), aad_bytes)
        prefix = "gcm2:" if aad_bytes is not None else "gcm1:"
        return (
            prefix
            + base64.urlsafe_b64encode(nonce).decode("ascii")
            + ":"
            + base64.urlsafe_b64encode(ct).decode("ascii")
        )

    def decrypt(self, token: str, *, aad: str | bytes | None = None) -> str:
        key_bytes = self._require_aes()
        if token.startswith(("gcm2:", "gcm1:")):
            parts = token.split(":", 2)
            if len(parts) != 3:
                raise SecretsUnavailableError("Stored secret envelope is malformed")
            aad_bytes = (aad.encode("utf-8") if isinstance(aad, str) else aad) if parts[0] == "gcm2" else None
            if parts[0] == "gcm2" and aad_bytes is None:
                raise SecretsUnavailableError("Stored secret requires matching AAD context")
            try:
                nonce = base64.urlsafe_b64decode(parts[1].encode("ascii"))
                ct = base64.urlsafe_b64decode(parts[2].encode("ascii"))
                return AESGCM(key_bytes).decrypt(nonce, ct, aad_bytes).decode("utf-8")
            except Exception as exc:
                raise SecretsUnavailableError("Stored secret cannot be decrypted with the current key") from exc
        if self._fernet is not None:
            try:
                return self._fernet.decrypt(token.encode("utf-8")).decode("utf-8")
            except InvalidToken as exc:
                raise SecretsUnavailableError("Stored secret cannot be decrypted with the current key") from exc
        raise SecretsUnavailableError("Stored secret format cannot be decrypted")


def validate_secret_values(values: dict[str, str]) -> dict[str, str]:
    for key, value in values.items():
        if not ENV_KEY_RE.match(key):
            raise ValueError(f"Invalid environment variable name: {key!r}")
        if not isinstance(value, str) or len(value) > 16_384:
            raise ValueError(f"Invalid value for {key}")
    return values


def _masked_fields(cipher: _Cipher, token: str, *, aad: str | None = None) -> dict[str, Any]:
    """Masked value for display. One unreadable secret is flagged instead of failing the whole list."""
    try:
        return {"masked_value": mask_secret_value(cipher.decrypt(token, aad=aad)), "unreadable": False}
    except SecretsUnavailableError:
        return {"masked_value": UNREADABLE_SECRET_MASK, "unreadable": True}


class SecretStore(Protocol):
    def set_many(self, deployment_id: str, values: dict[str, str]) -> list[str]: ...

    def keys(self, deployment_id: str) -> list[str]: ...

    def get_all(self, deployment_id: str) -> dict[str, str]: ...

    def delete_all(self, deployment_id: str) -> None: ...


def _strip_surrounding_quotes(value: str) -> str:
    v = value.strip()
    if len(v) >= 2 and v[0] == v[-1] and v[0] in {'"', "'"}:
        return v[1:-1]
    return v


class InMemorySecretStore:
    def __init__(self, encryption_key: str | None = None) -> None:
        self._cipher = _Cipher(encryption_key)
        self._lock = RLock()
        self._data: dict[str, dict[str, str]] = {}

    def set_many(self, deployment_id, values):
        cleaned = {k: _strip_surrounding_quotes(v) if isinstance(v, str) else v for k, v in values.items()}
        validate_secret_values(cleaned)
        encrypted = {k: self._cipher.encrypt(v) for k, v in cleaned.items()}
        with self._lock:
            self._data.setdefault(deployment_id, {}).update(encrypted)
            return sorted(self._data[deployment_id])

    def keys(self, deployment_id):
        with self._lock:
            return sorted(self._data.get(deployment_id, {}))

    def get_all(self, deployment_id):
        with self._lock:
            items = dict(self._data.get(deployment_id, {}))
        return {k: self._cipher.decrypt(v) for k, v in items.items()}

    def masked_entries(self, deployment_id: str) -> list[dict[str, Any]]:
        with self._lock:
            items = dict(self._data.get(deployment_id, {}))
        return [{"key": k, **_masked_fields(self._cipher, items[k])} for k in sorted(items)]

    def delete_key(self, deployment_id: str, key: str) -> bool:
        with self._lock:
            bucket = self._data.get(deployment_id)
            if bucket and key in bucket:
                del bucket[key]
                return True
            return False

    def delete_all(self, deployment_id):
        with self._lock:
            self._data.pop(deployment_id, None)


class SqlSecretStore:
    def __init__(self, database, encryption_key: str | None = None) -> None:
        self.db = database
        self._cipher = _Cipher(encryption_key)

    def set_many(self, deployment_id, values):
        from db_models import AppSecretRow

        cleaned = {k: _strip_surrounding_quotes(v) if isinstance(v, str) else v for k, v in values.items()}
        validate_secret_values(cleaned)
        self._cipher._require_aes()
        now = utcnow()
        with self.db.session() as s:
            existing = {r.key: r for r in s.query(AppSecretRow).filter(AppSecretRow.deployment_id == deployment_id)}
            for key, value in cleaned.items():
                token = self._cipher.encrypt(value, aad=f"{deployment_id}:{key}")
                if key in existing:
                    existing[key].value_encrypted = token
                    existing[key].updated_at = now
                else:
                    s.add(AppSecretRow(deployment_id=deployment_id, key=key, value_encrypted=token, created_at=now, updated_at=now))
            s.commit()
        return self.keys(deployment_id)

    def keys(self, deployment_id):
        from db_models import AppSecretRow

        with self.db.session() as s:
            return sorted(r.key for r in s.query(AppSecretRow.key).filter(AppSecretRow.deployment_id == deployment_id))

    def get_all(self, deployment_id):
        from db_models import AppSecretRow

        with self.db.session() as s:
            rows = s.query(AppSecretRow).filter(AppSecretRow.deployment_id == deployment_id).all()
            return {r.key: self._cipher.decrypt(r.value_encrypted, aad=f"{deployment_id}:{r.key}") for r in rows}

    def masked_entries(self, deployment_id: str) -> list[dict[str, Any]]:
        from db_models import AppSecretRow

        with self.db.session() as s:
            rows = (
                s.query(AppSecretRow)
                .filter(AppSecretRow.deployment_id == deployment_id)
                .order_by(AppSecretRow.key.asc())
                .all()
            )
            return [
                {
                    "key": r.key,
                    **_masked_fields(self._cipher, r.value_encrypted, aad=f"{deployment_id}:{r.key}"),
                    "updated_at": as_utc(r.updated_at).isoformat() if r.updated_at else None,
                }
                for r in rows
            ]

    def delete_key(self, deployment_id: str, key: str) -> bool:
        from db_models import AppSecretRow

        with self.db.session() as s:
            deleted = (
                s.query(AppSecretRow)
                .filter(AppSecretRow.deployment_id == deployment_id, AppSecretRow.key == key)
                .delete()
            )
            s.commit()
            return bool(deleted)

    def delete_all(self, deployment_id):
        from db_models import AppSecretRow

        with self.db.session() as s:
            s.query(AppSecretRow).filter(AppSecretRow.deployment_id == deployment_id).delete()
            s.commit()
