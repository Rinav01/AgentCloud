"""Unify deployment store columns on PostgreSQL deployments table.

Revision ID: 004_unify_deployment_store
Revises: 003_repository_columns
Create Date: 2026-11-12 00:12:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "004_unify_deployment_store"
down_revision: Union[str, None] = "003_repository_columns"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    conn = op.get_bind()
    conn.execute(sa.text("ALTER TABLE deployments ADD COLUMN IF NOT EXISTS owner_key VARCHAR(100) NOT NULL DEFAULT '';"))
    conn.execute(sa.text("ALTER TABLE deployments ADD COLUMN IF NOT EXISTS slug VARCHAR(64);"))
    conn.execute(sa.text("ALTER TABLE deployments ADD COLUMN IF NOT EXISTS url VARCHAR(255);"))
    conn.execute(sa.text("ALTER TABLE deployments ADD COLUMN IF NOT EXISTS approval_expires_at TIMESTAMP WITH TIME ZONE;"))
    conn.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_deployments_owner_key ON deployments (owner_key);"))


def downgrade() -> None:
    conn = op.get_bind()
    conn.execute(sa.text("DROP INDEX IF EXISTS ix_deployments_owner_key;"))
    conn.execute(sa.text("ALTER TABLE deployments DROP COLUMN IF EXISTS approval_expires_at;"))
    conn.execute(sa.text("ALTER TABLE deployments DROP COLUMN IF EXISTS url;"))
    conn.execute(sa.text("ALTER TABLE deployments DROP COLUMN IF EXISTS slug;"))
    conn.execute(sa.text("ALTER TABLE deployments DROP COLUMN IF EXISTS owner_key;"))

