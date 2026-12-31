"""Phase 2 schema consolidation: deployments JSON columns, users.preferences, security_audit_events, notifications, UUID FKs.

Revision ID: 011_phase2_schema_consolidation
Revises: 010_gh_conn_acct_perms
Create Date: 2026-12-17 18:45:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "011_phase2_schema_consolidation"
down_revision: Union[str, None] = "010_gh_conn_acct_perms"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TS = sa.DateTime(timezone=True)


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    # 1. Consolidate deployments columns & slug index
    if "deployments" in tables:
        dep_cols = {c["name"] for c in inspector.get_columns("deployments")}
        if "repository" not in dep_cols:
            op.add_column("deployments", sa.Column("repository", sa.JSON(), nullable=False, server_default="{}"))
            op.alter_column("deployments", "repository", server_default=None)
        for col_name, col_type in (
            ("analysis", sa.JSON()),
            ("primary_component", sa.JSON()),
            ("build_result", sa.JSON()),
            ("test_result", sa.JSON()),
            ("deployment_result", sa.JSON()),
            ("remediation_status", sa.String(32)),
            ("commit_sha", sa.String(64)),
        ):
            if col_name not in dep_cols:
                op.add_column("deployments", sa.Column(col_name, col_type, nullable=True))

        dep_idxs = {idx["name"] for idx in inspector.get_indexes("deployments")}
        if "ix_deployments_slug" not in dep_idxs:
            op.create_index("ix_deployments_slug", "deployments", ["slug"], unique=False)
        if "ix_deployments_triggered_by_user_id" not in dep_idxs:
            op.create_index("ix_deployments_triggered_by_user_id", "deployments", ["triggered_by_user_id"], unique=False)

    # 2. users.preferences
    if "users" in tables:
        user_cols = {c["name"] for c in inspector.get_columns("users")}
        if "preferences" not in user_cols:
            op.add_column("users", sa.Column("preferences", sa.JSON(), nullable=True))

    # 3. security_audit_events
    if "security_audit_events" not in tables:
        op.create_table(
            "security_audit_events",
            sa.Column("id", sa.Uuid(as_uuid=False), primary_key=True),
            sa.Column("correlation_id", sa.String(64), nullable=False),
            sa.Column("user_id", sa.String(64), nullable=True),
            sa.Column("project_id", sa.String(64), nullable=True),
            sa.Column("action", sa.String(128), nullable=False),
            sa.Column("policy_decision", sa.String(32), nullable=False),
            sa.Column("details", sa.JSON(), nullable=False, server_default="{}"),
            sa.Column("prev_hash", sa.String(64), nullable=False),
            sa.Column("entry_hash", sa.String(64), nullable=False),
            sa.Column("timestamp_utc", TS, nullable=False),
        )
        op.create_index("ix_security_audit_events_correlation_id", "security_audit_events", ["correlation_id"])
        op.create_index("ix_security_audit_events_user_id", "security_audit_events", ["user_id"])
        op.create_index("ix_security_audit_events_project_id", "security_audit_events", ["project_id"])
        op.create_index("ix_security_audit_events_action", "security_audit_events", ["action"])
        op.create_index("ix_security_audit_events_policy_decision", "security_audit_events", ["policy_decision"])
        op.create_index("ix_security_audit_events_entry_hash", "security_audit_events", ["entry_hash"], unique=True)
        op.create_index("ix_security_audit_events_timestamp_utc", "security_audit_events", ["timestamp_utc"])

    # 4. notifications
    if "notifications" not in tables:
        op.create_table(
            "notifications",
            sa.Column("id", sa.Uuid(as_uuid=False), primary_key=True),
            sa.Column("user_id", sa.String(64), nullable=False),
            sa.Column("kind", sa.String(24), nullable=False, server_default="info"),
            sa.Column("title", sa.String(200), nullable=False),
            sa.Column("body", sa.Text(), nullable=False, server_default=""),
            sa.Column("href", sa.String(255), nullable=True),
            sa.Column("read", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            sa.Column("created_at", TS, nullable=False),
        )
        op.create_index("ix_notifications_user_id", "notifications", ["user_id"])
        op.create_index("ix_notifications_read", "notifications", ["read"])
        op.create_index("ix_notifications_created_at", "notifications", ["created_at"])

    # 5. Align remediation_jobs.deployment_id and app_secrets.deployment_id to UUID + FK on PostgreSQL
    if bind.dialect.name == "postgresql":
        uuid_regex = "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
        for tbl_name, fk_name in (
            ("remediation_jobs", "fk_remediation_jobs_deployment_id"),
            ("app_secrets", "fk_app_secrets_deployment_id"),
        ):
            if tbl_name not in tables:
                continue
            cols = {c["name"]: c for c in inspector.get_columns(tbl_name)}
            dep_col = cols.get("deployment_id")
            if dep_col is not None and not isinstance(dep_col["type"], sa.Uuid):
                bind.execute(
                    sa.text(
                        f"DELETE FROM {tbl_name} "
                        f"WHERE deployment_id IS NULL "
                        f"OR deployment_id !~ :re "
                        f"OR deployment_id::uuid NOT IN (SELECT id FROM deployments)"
                    ),
                    {"re": uuid_regex},
                )
                bind.execute(
                    sa.text(
                        f"ALTER TABLE {tbl_name} "
                        f"ALTER COLUMN deployment_id TYPE uuid USING deployment_id::uuid"
                    )
                )
            fks = {fk["name"] for fk in inspector.get_foreign_keys(tbl_name)}
            if fk_name not in fks:
                op.create_foreign_key(
                    fk_name,
                    tbl_name,
                    "deployments",
                    ["deployment_id"],
                    ["id"],
                    ondelete="CASCADE",
                )


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    if bind.dialect.name == "postgresql":
        for tbl_name, fk_name in (
            ("app_secrets", "fk_app_secrets_deployment_id"),
            ("remediation_jobs", "fk_remediation_jobs_deployment_id"),
        ):
            if tbl_name in tables:
                fks = {fk["name"] for fk in inspector.get_foreign_keys(tbl_name)}
                if fk_name in fks:
                    op.drop_constraint(fk_name, tbl_name, type_="foreignkey")
                bind.execute(
                    sa.text(
                        f"ALTER TABLE {tbl_name} "
                        f"ALTER COLUMN deployment_id TYPE varchar(36) USING deployment_id::text"
                    )
                )

    if "notifications" in tables:
        op.drop_table("notifications")

    if "security_audit_events" in tables:
        op.drop_table("security_audit_events")

    if "users" in tables:
        user_cols = {c["name"] for c in inspector.get_columns("users")}
        if "preferences" in user_cols:
            op.drop_column("users", "preferences")

    if "deployments" in tables:
        dep_idxs = {idx["name"] for idx in inspector.get_indexes("deployments")}
        if "ix_deployments_triggered_by_user_id" in dep_idxs:
            op.drop_index("ix_deployments_triggered_by_user_id", table_name="deployments")
        if "ix_deployments_slug" in dep_idxs:
            op.drop_index("ix_deployments_slug", table_name="deployments")
        dep_cols = {c["name"] for c in inspector.get_columns("deployments")}
        for col_name in (
            "commit_sha",
            "remediation_status",
            "deployment_result",
            "test_result",
            "build_result",
            "primary_component",
            "analysis",
            "repository",
        ):
            if col_name in dep_cols:
                op.drop_column("deployments", col_name)
