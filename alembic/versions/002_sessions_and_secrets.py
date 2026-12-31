"""Add sessions, app_secrets, and remediation_jobs tables.

Revision ID: 002_sessions_and_secrets
Revises: 001_initial_schema
Create Date: 2026-11-07 16:05:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = '002_sessions_and_secrets'
down_revision: Union[str, None] = '001_initial_schema'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TS = sa.DateTime(timezone=True)


def upgrade() -> None:
    # 1. sessions
    op.create_table(
        "sessions",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("token_hash", sa.String(64), nullable=True),
        sa.Column("login_code_hash", sa.String(64), nullable=True),
        sa.Column("login_code_expires_at", TS, nullable=True),
        sa.Column("installation_id", sa.BigInteger(), nullable=False),
        sa.Column("github_user_id", sa.BigInteger(), nullable=True),
        sa.Column("github_login", sa.String(100), nullable=True),
        sa.Column("created_at", TS, nullable=False),
        sa.Column("expires_at", TS, nullable=False),
    )
    op.create_index("ix_sessions_token_hash", "sessions", ["token_hash"], unique=True)
    op.create_index("ix_sessions_login_code_hash", "sessions", ["login_code_hash"], unique=True)
    op.create_index("ix_sessions_expires_at", "sessions", ["expires_at"])

    # 2. app_secrets
    op.create_table(
        "app_secrets",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("deployment_id", sa.String(36), nullable=False),
        sa.Column("key", sa.String(128), nullable=False),
        sa.Column("value_encrypted", sa.Text(), nullable=False),
        sa.Column("created_at", TS, nullable=False),
        sa.Column("updated_at", TS, nullable=False),
        sa.UniqueConstraint("deployment_id", "key", name="uq_app_secrets_deployment_key"),
    )
    op.create_index("ix_app_secrets_deployment_id", "app_secrets", ["deployment_id"])

    # 3. remediation_jobs
    op.create_table(
        "remediation_jobs",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("deployment_id", sa.String(36), nullable=False),
        sa.Column("sandbox_id", sa.String(64), nullable=True),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("result", sa.JSON(), nullable=True),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column("created_at", TS, nullable=False),
        sa.Column("updated_at", TS, nullable=False),
    )
    op.create_index("ix_remediation_jobs_deployment_id", "remediation_jobs", ["deployment_id"])


def downgrade() -> None:
    op.drop_table("remediation_jobs")
    op.drop_table("app_secrets")
    op.drop_table("sessions")

