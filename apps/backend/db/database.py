"""SQLAlchemy engine/session wiring. Postgres in compose; SQLite works for tests and quick local runs."""

from __future__ import annotations

from contextlib import contextmanager
from typing import Iterator

from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

try:
    from apps.backend.db.base import Base as DbBase
except ImportError:
    from db.base import Base as DbBase


class Database:
    def __init__(self, url: str) -> None:
        self.url = url
        kwargs: dict = {"pool_pre_ping": True}
        if url.startswith("sqlite"):
            kwargs["connect_args"] = {"check_same_thread": False}
            if ":memory:" in url or url in {"sqlite://", "sqlite+pysqlite://"}:
                kwargs["poolclass"] = StaticPool
        else:
            kwargs.update({"pool_size": 5, "max_overflow": 5, "pool_recycle": 300})
        self.engine = create_engine(url, **kwargs)
        self._sessionmaker = sessionmaker(self.engine, expire_on_commit=False)

    @contextmanager
    def session(self) -> Iterator[Session]:
        s = self._sessionmaker()
        try:
            yield s
        except Exception:
            s.rollback()
            raise
        finally:
            s.close()

    def create_all(self) -> None:
        try:
            import db_models  # noqa: F401
            from models.deployment import Deployment, DeploymentEvent, RemediationAttempt  # noqa: F401
            from models.github_connection import GitHubConnection  # noqa: F401
            from models.observability import AlertEvent, LlmUsageLog, MetricSample  # noqa: F401
            from models.project import Project  # noqa: F401
            from models.repository import Repository  # noqa: F401
            from models.user import User  # noqa: F401
        except ImportError:
            from apps.backend import db_models  # noqa: F401
            from apps.backend.models.deployment import Deployment, DeploymentEvent, RemediationAttempt  # noqa: F401
            from apps.backend.models.github_connection import GitHubConnection  # noqa: F401
            from apps.backend.models.observability import AlertEvent, LlmUsageLog, MetricSample  # noqa: F401
            from apps.backend.models.project import Project  # noqa: F401
            from apps.backend.models.repository import Repository  # noqa: F401
            from apps.backend.models.user import User  # noqa: F401

        DbBase.metadata.create_all(self.engine)

        if self.url.startswith("sqlite"):
            self._sync_sqlite_columns()
        else:
            self._sync_postgres_columns()

    def _sync_sqlite_columns(self) -> None:
        migrations = {
            "sessions": {
                "owner_key": "VARCHAR(64)",
                "status": "VARCHAR(16) NOT NULL DEFAULT 'ACTIVE'",
                "closed_at": "DATETIME",
            },
            "deployments": {
                "project_id": "VARCHAR(36)",
                "triggered_by_user_id": "VARCHAR(36)",
                "github_installation_id": "BIGINT",
                "repository": "JSON NOT NULL DEFAULT '{}'",
                "repository_info": "JSON NOT NULL DEFAULT '{}'",
                "analysis": "JSON",
                "primary_component": "JSON",
                "build_result": "JSON",
                "test_result": "JSON",
                "deployment_result": "JSON",
                "remediation_status": "VARCHAR(32)",
                "commit_sha": "VARCHAR(64)",
                "version": "INTEGER NOT NULL DEFAULT 1",
            },
            "deployment_events": {
                "version": "INTEGER NOT NULL DEFAULT 1",
                "created_at": "DATETIME",
            },
            "projects": {
                "github_installation_id": "BIGINT",
                "github_repo_id": "BIGINT",
            },
            "github_connections": {
                "account_id": "BIGINT",
                "permissions": "JSON",
                "verified_at": "DATETIME",
            },
            "users": {
                "github_user_id": "BIGINT",
                "email_verified": "BOOLEAN NOT NULL DEFAULT 0",
                "preferences": "JSON",
            },
        }
        with self.engine.begin() as conn:
            for table, cols in migrations.items():
                existing = {
                    row[1] for row in conn.execute(text(f"PRAGMA table_info({table})"))
                }
                for col, ddl in cols.items():
                    if col not in existing:
                        conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {col} {ddl}"))
            dep_cols = {row[1] for row in conn.execute(text("PRAGMA table_info(deployments)"))}
            if "owner_key" in dep_cols:
                try:
                    conn.execute(text("DROP INDEX IF EXISTS ix_deployments_owner_key"))
                    conn.execute(text("ALTER TABLE deployments DROP COLUMN owner_key"))
                except Exception:
                    pass

    def _sync_postgres_columns(self) -> None:
        stmts = [
            "ALTER TABLE sessions ADD COLUMN IF NOT EXISTS owner_key VARCHAR(64)",
            "ALTER TABLE sessions ADD COLUMN IF NOT EXISTS status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE'",
            "ALTER TABLE sessions ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS preferences JSONB DEFAULT '{}'::jsonb",
        ]
        try:
            with self.engine.begin() as conn:
                for sql in stmts:
                    conn.execute(text(sql))
        except Exception:
            pass

    def ping(self) -> None:
        with self.engine.connect() as conn:
            conn.execute(text("SELECT 1"))
