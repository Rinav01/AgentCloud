"""Phase 2 contract: drop legacy owner_key and installation_id columns from deployments.

Revision ID: 009_phase2_drop_owner_key
Revises: 008_phase2_project_model_expand
Create Date: 2026-12-07 11:55:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "009_phase2_drop_owner_key"
down_revision: Union[str, None] = "008_phase2_project_model_expand"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if "deployments" not in inspector.get_table_names():
        return
    idxs = {idx["name"] for idx in inspector.get_indexes("deployments")}
    if "ix_deployments_owner_key" in idxs:
        op.drop_index("ix_deployments_owner_key", table_name="deployments")
    cols = {c["name"] for c in inspector.get_columns("deployments")}
    if "owner_key" in cols:
        op.drop_column("deployments", "owner_key")
    if "installation_id" in cols:
        op.drop_column("deployments", "installation_id")


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if "deployments" not in inspector.get_table_names():
        return
    cols = {c["name"] for c in inspector.get_columns("deployments")}
    if "owner_key" not in cols:
        op.add_column("deployments", sa.Column("owner_key", sa.String(64), nullable=True))
        op.create_index("ix_deployments_owner_key", "deployments", ["owner_key"])
    if "installation_id" not in cols:
        op.add_column("deployments", sa.Column("installation_id", sa.BigInteger(), nullable=True))
    bind.execute(
        sa.text(
            "UPDATE deployments SET owner_key = 'installation:' || github_installation_id::text, "
            "installation_id = github_installation_id "
            "WHERE github_installation_id IS NOT NULL"
        )
    )
    bind.execute(
        sa.text(
            "UPDATE deployments SET owner_key = 'user:' || triggered_by_user_id::text "
            "WHERE owner_key IS NULL AND triggered_by_user_id IS NOT NULL"
        )
    )
