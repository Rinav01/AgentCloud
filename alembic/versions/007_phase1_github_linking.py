"""Phase 1 GitHub account linking, multi-user installation uniqueness, and OAuth state table.

Revision ID: 007_phase1_github_linking
Revises: 006_session_status_and_metadata
Create Date: 2026-12-07 11:35:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "007_phase1_github_linking"
down_revision: Union[str, None] = "006_session_status_and_metadata"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TS = sa.DateTime(timezone=True)


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    if "users" in tables:
        user_cols = {c["name"] for c in inspector.get_columns("users")}
        if "email_verified" not in user_cols:
            op.add_column(
                "users",
                sa.Column("email_verified", sa.Boolean(), nullable=False, server_default=sa.false()),
            )
        if "github_user_id" not in user_cols:
            op.add_column("users", sa.Column("github_user_id", sa.BigInteger(), nullable=True))
        user_indexes = {idx["name"] for idx in inspector.get_indexes("users")}
        if "ix_users_github_user_id" not in user_indexes:
            op.create_index(
                "ix_users_github_user_id",
                "users",
                ["github_user_id"],
                unique=True,
                postgresql_where=sa.text("github_user_id IS NOT NULL"),
            )

    if "github_connections" in tables:
        gh_cols = {c["name"] for c in inspector.get_columns("github_connections")}
        if "verified_at" not in gh_cols:
            op.add_column("github_connections", sa.Column("verified_at", TS, nullable=True))

        uqs = {uq["name"] for uq in inspector.get_unique_constraints("github_connections")}
        if "uq_github_installation" in uqs:
            op.drop_constraint("uq_github_installation", "github_connections", type_="unique")
        if "uq_github_connections_user_installation" not in uqs:
            op.create_unique_constraint(
                "uq_github_connections_user_installation",
                "github_connections",
                ["user_id", "installation_id"],
            )

    if "oauth_states" not in tables:
        op.create_table(
            "oauth_states",
            sa.Column("nonce", sa.String(64), primary_key=True),
            sa.Column("user_id", sa.String(36), nullable=True),
            sa.Column("expires_at", TS, nullable=False),
            sa.Column("created_at", TS, nullable=False),
        )


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    if "oauth_states" in tables:
        op.drop_table("oauth_states")

    if "github_connections" in tables:
        uqs = {uq["name"] for uq in inspector.get_unique_constraints("github_connections")}
        if "uq_github_connections_user_installation" in uqs:
            op.drop_constraint("uq_github_connections_user_installation", "github_connections", type_="unique")
        if "uq_github_installation" not in uqs:
            op.create_unique_constraint("uq_github_installation", "github_connections", ["installation_id"])
        gh_cols = {c["name"] for c in inspector.get_columns("github_connections")}
        if "verified_at" in gh_cols:
            op.drop_column("github_connections", "verified_at")

    if "users" in tables:
        user_indexes = {idx["name"] for idx in inspector.get_indexes("users")}
        if "ix_users_github_user_id" in user_indexes:
            op.drop_index("ix_users_github_user_id", table_name="users")
        user_cols = {c["name"] for c in inspector.get_columns("users")}
        if "github_user_id" in user_cols:
            op.drop_column("users", "github_user_id")
        if "email_verified" in user_cols:
            op.drop_column("users", "email_verified")
