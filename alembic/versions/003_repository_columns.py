"""Add missing repository columns.

Revision ID: 003_repository_columns
Revises: 002_sessions_and_secrets
Create Date: 2026-11-07 16:15:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = '003_repository_columns'
down_revision: Union[str, None] = '002_sessions_and_secrets'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    conn = op.get_bind()
    # Safely add columns if they don't exist
    conn.execute(sa.text("ALTER TABLE repositories ADD COLUMN IF NOT EXISTS html_url VARCHAR(512);"))
    conn.execute(sa.text("ALTER TABLE repositories ADD COLUMN IF NOT EXISTS repository_type VARCHAR(50);"))
    conn.execute(sa.text("ALTER TABLE repositories ADD COLUMN IF NOT EXISTS application_type VARCHAR(50);"))
    conn.execute(sa.text("ALTER TABLE repositories ADD COLUMN IF NOT EXISTS detected_languages JSON DEFAULT '[]'::json;"))
    conn.execute(sa.text("ALTER TABLE repositories ADD COLUMN IF NOT EXISTS last_scanned_at TIMESTAMP WITH TIME ZONE;"))


def downgrade() -> None:
    conn = op.get_bind()
    conn.execute(sa.text("ALTER TABLE repositories DROP COLUMN IF EXISTS last_scanned_at;"))
    conn.execute(sa.text("ALTER TABLE repositories DROP COLUMN IF EXISTS detected_languages;"))
    conn.execute(sa.text("ALTER TABLE repositories DROP COLUMN IF EXISTS application_type;"))
    conn.execute(sa.text("ALTER TABLE repositories DROP COLUMN IF EXISTS repository_type;"))
    conn.execute(sa.text("ALTER TABLE repositories DROP COLUMN IF EXISTS html_url;"))

