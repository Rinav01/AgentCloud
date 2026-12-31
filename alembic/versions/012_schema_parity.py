"""Schema parity alignment for deployments.project_id nullability and missing indexes.

Revision ID: 012_schema_parity
Revises: 011_phase2_schema_consolidation
Create Date: 2026-12-18 11:30:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "012_schema_parity"
down_revision: Union[str, None] = "011_phase2_schema_consolidation"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    if "deployments" in tables:
        dep_cols = {c["name"]: c for c in inspector.get_columns("deployments")}
        proj_col = dep_cols.get("project_id")
        if proj_col is not None and not proj_col.get("nullable", True):
            op.alter_column(
                "deployments",
                "project_id",
                existing_type=sa.Uuid(),
                nullable=True,
            )

    if "github_connections" in tables:
        gh_idxs = {idx["name"] for idx in inspector.get_indexes("github_connections")}
        if "ix_github_connections_account_login" not in gh_idxs:
            op.create_index(
                "ix_github_connections_account_login",
                "github_connections",
                ["account_login"],
                unique=False,
            )

    if "repositories" in tables:
        repo_idxs = {idx["name"] for idx in inspector.get_indexes("repositories")}
        if "ix_repositories_full_name" not in repo_idxs:
            op.create_index(
                "ix_repositories_full_name",
                "repositories",
                ["full_name"],
                unique=False,
            )


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    if "repositories" in tables:
        repo_idxs = {idx["name"] for idx in inspector.get_indexes("repositories")}
        if "ix_repositories_full_name" in repo_idxs:
            op.drop_index("ix_repositories_full_name", table_name="repositories")

    if "github_connections" in tables:
        gh_idxs = {idx["name"] for idx in inspector.get_indexes("github_connections")}
        if "ix_github_connections_account_login" in gh_idxs:
            op.drop_index("ix_github_connections_account_login", table_name="github_connections")
