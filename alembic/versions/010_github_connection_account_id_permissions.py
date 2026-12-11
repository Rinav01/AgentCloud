"""Add missing account_id and permissions columns to github_connections.

Revision ID: 010_gh_conn_acct_perms
Revises: 009_phase2_drop_owner_key
Create Date: 2026-12-07 12:30:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "010_gh_conn_acct_perms"
down_revision: Union[str, None] = "009_phase2_drop_owner_key"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if "github_connections" not in inspector.get_table_names():
        return
    cols = {c["name"] for c in inspector.get_columns("github_connections")}
    idxs = {idx["name"] for idx in inspector.get_indexes("github_connections")}

    if "account_id" not in cols:
        op.add_column(
            "github_connections",
            sa.Column("account_id", sa.BigInteger(), nullable=False, server_default="0"),
        )
        op.alter_column("github_connections", "account_id", server_default=None)
    if "ix_github_connections_account_id" not in idxs:
        op.create_index("ix_github_connections_account_id", "github_connections", ["account_id"])

    if "permissions" not in cols:
        op.add_column(
            "github_connections",
            sa.Column("permissions", sa.JSON(), nullable=True),
        )


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if "github_connections" not in inspector.get_table_names():
        return
    cols = {c["name"] for c in inspector.get_columns("github_connections")}
    idxs = {idx["name"] for idx in inspector.get_indexes("github_connections")}

    if "permissions" in cols:
        op.drop_column("github_connections", "permissions")
    if "ix_github_connections_account_id" in idxs:
        op.drop_index("ix_github_connections_account_id", table_name="github_connections")
    if "account_id" in cols:
        op.drop_column("github_connections", "account_id")
