"""Add owner_key, status, and closed_at columns to sessions table.

Revision ID: 006_session_status_and_metadata
Revises: 005_telemetry_and_llm_usage
Create Date: 2026-12-04 19:55:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "006_session_status_and_metadata"
down_revision: Union[str, None] = "005_telemetry_and_llm_usage"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TS = sa.DateTime(timezone=True)


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if "sessions" in inspector.get_table_names():
        cols = {c["name"] for c in inspector.get_columns("sessions")}
        if "owner_key" not in cols:
            op.add_column("sessions", sa.Column("owner_key", sa.String(64), nullable=True))
            op.create_index("ix_sessions_owner_key", "sessions", ["owner_key"])
        if "status" not in cols:
            op.add_column(
                "sessions",
                sa.Column("status", sa.String(16), nullable=False, server_default="ACTIVE"),
            )
            op.create_index("ix_sessions_status", "sessions", ["status"])
        if "closed_at" not in cols:
            op.add_column("sessions", sa.Column("closed_at", TS, nullable=True))


def downgrade() -> None:
    op.drop_index("ix_sessions_status", table_name="sessions")
    op.drop_index("ix_sessions_owner_key", table_name="sessions")
    op.drop_column("sessions", "closed_at")
    op.drop_column("sessions", "status")
    op.drop_column("sessions", "owner_key")

