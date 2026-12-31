"""Phase 2 expand: Project installation/repo scoping, backfill deployments.project_id, audit_logs.

Revision ID: 008_phase2_project_model_expand
Revises: 007_phase1_github_linking
Create Date: 2026-12-07 11:45:00.000000

"""
from typing import Sequence, Union
import json
import uuid

from alembic import op
import sqlalchemy as sa

revision: str = "008_phase2_project_model_expand"
down_revision: Union[str, None] = "007_phase1_github_linking"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TS = sa.DateTime(timezone=True)


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    # 1. Expand projects table
    if "projects" in tables:
        proj_cols = {c["name"] for c in inspector.get_columns("projects")}
        op.alter_column("projects", "user_id", existing_type=sa.Uuid(), nullable=True)
        if "github_installation_id" not in proj_cols:
            op.add_column("projects", sa.Column("github_installation_id", sa.BigInteger(), nullable=True))
        if "github_repo_id" not in proj_cols:
            op.add_column("projects", sa.Column("github_repo_id", sa.BigInteger(), nullable=True))

        uqs = {uq["name"] for uq in inspector.get_unique_constraints("projects")}
        if "uq_projects_user_slug" in uqs:
            op.drop_constraint("uq_projects_user_slug", "projects", type_="unique")

        idxs = {idx["name"] for idx in inspector.get_indexes("projects")}
        if "ix_projects_github_installation_id" not in idxs:
            op.create_index("ix_projects_github_installation_id", "projects", ["github_installation_id"])
        if "ix_projects_gh_inst_repo" not in idxs:
            op.create_index(
                "ix_projects_gh_inst_repo",
                "projects",
                ["github_installation_id", "github_repo_id"],
                unique=True,
                postgresql_where=sa.text("github_installation_id IS NOT NULL AND github_repo_id IS NOT NULL"),
            )
        if "ix_projects_user_slug" not in idxs:
            op.create_index(
                "ix_projects_user_slug",
                "projects",
                ["user_id", "slug"],
                unique=True,
                postgresql_where=sa.text("github_installation_id IS NULL"),
            )

    # 2. Expand deployments table (preserve owner_key untouched during expand)
    if "deployments" in tables:
        dep_cols = {c["name"] for c in inspector.get_columns("deployments")}
        if "triggered_by_user_id" not in dep_cols:
            op.add_column(
                "deployments",
                sa.Column("triggered_by_user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            )
        if "github_installation_id" not in dep_cols:
            op.add_column("deployments", sa.Column("github_installation_id", sa.BigInteger(), nullable=True))

        # Backfill triggered_by_user_id and github_installation_id from owner_key
        if "owner_key" in dep_cols:
            bind.execute(
                sa.text(
                    "UPDATE deployments "
                    "SET triggered_by_user_id = SUBSTRING(owner_key FROM 6)::uuid "
                    "WHERE owner_key LIKE 'user:%' AND triggered_by_user_id IS NULL"
                )
            )
            inst_expr = (
                "COALESCE(installation_id, SUBSTRING(owner_key FROM 14)::bigint)"
                if "installation_id" in dep_cols
                else "SUBSTRING(owner_key FROM 14)::bigint"
            )
            bind.execute(
                sa.text(
                    f"UPDATE deployments "
                    f"SET github_installation_id = {inst_expr} "
                    f"WHERE owner_key LIKE 'installation:%' AND github_installation_id IS NULL"
                )
            )

        # Backfill one Project per distinct (installation, repo) or (user, slug) and set deployments.project_id
        owner_col = "owner_key" if "owner_key" in dep_cols else "NULL"
        repo_col = "repository" if "repository" in dep_cols else "repository_info"
        rows = bind.execute(
            sa.text(
                f"SELECT id, project_id, {owner_col}, triggered_by_user_id, github_installation_id, slug, {repo_col}, created_at, updated_at "
                f"FROM deployments WHERE project_id IS NULL"
            )
        ).fetchall()

        for row in rows:
            dep_id, _, owner_key, trig_uid, gh_inst_id, dep_slug, repo_raw, c_at, u_at = row
            repo = repo_raw if isinstance(repo_raw, dict) else (json.loads(repo_raw) if isinstance(repo_raw, str) else {})
            gh_repo_id = repo.get("id")
            repo_name = (repo.get("name") or dep_slug or "app")[:120]
            proj_slug = (dep_slug or f"app-{str(dep_id)[:8]}")[:140]

            proj_id = None
            if gh_inst_id is not None and gh_repo_id is not None:
                found = bind.execute(
                    sa.text(
                        "SELECT id FROM projects WHERE github_installation_id = :inst AND github_repo_id = :repo"
                    ),
                    {"inst": int(gh_inst_id), "repo": int(gh_repo_id)},
                ).first()
                if found:
                    proj_id = found[0]
            elif trig_uid is not None:
                found = bind.execute(
                    sa.text(
                        "SELECT id FROM projects WHERE github_installation_id IS NULL AND user_id = :uid AND slug = :slug"
                    ),
                    {"uid": trig_uid, "slug": proj_slug},
                ).first()
                if found:
                    proj_id = found[0]

            if proj_id is None:
                proj_id = uuid.uuid4()
                bind.execute(
                    sa.text(
                        "INSERT INTO projects (id, user_id, github_installation_id, github_repo_id, name, slug, status, configuration, created_at, updated_at) "
                        "VALUES (:id, :uid, :inst, :repo, :name, :slug, 'ACTIVE', '{}'::json, :cat, :uat)"
                    ),
                    {
                        "id": proj_id,
                        "uid": None if gh_inst_id is not None else trig_uid,
                        "inst": int(gh_inst_id) if gh_inst_id is not None else None,
                        "repo": int(gh_repo_id) if gh_repo_id is not None else None,
                        "name": repo_name,
                        "slug": proj_slug,
                        "cat": c_at,
                        "uat": u_at,
                    },
                )

            bind.execute(
                sa.text("UPDATE deployments SET project_id = :pid WHERE id = :did"),
                {"pid": proj_id, "did": dep_id},
            )

        op.alter_column("deployments", "project_id", existing_type=sa.Uuid(), nullable=False)

    # 3. Audit logs table
    if "audit_logs" not in tables:
        op.create_table(
            "audit_logs",
            sa.Column("id", sa.Uuid(as_uuid=False), primary_key=True),
            sa.Column("actor_user_id", sa.Uuid(as_uuid=False), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("event_type", sa.String(64), nullable=False),
            sa.Column("target_type", sa.String(64), nullable=False),
            sa.Column("target_id", sa.String(128), nullable=False),
            sa.Column("metadata", sa.JSON(), nullable=False, server_default="{}"),
            sa.Column("created_at", TS, nullable=False, server_default=sa.text("NOW()")),
        )
        op.create_index("ix_audit_logs_event_type", "audit_logs", ["event_type"])


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    if "audit_logs" in tables:
        op.drop_index("ix_audit_logs_event_type", table_name="audit_logs")
        op.drop_table("audit_logs")

    if "deployments" in tables:
        op.alter_column("deployments", "project_id", existing_type=sa.Uuid(), nullable=True)
        dep_cols = {c["name"] for c in inspector.get_columns("deployments")}
        if "github_installation_id" in dep_cols:
            op.drop_column("deployments", "github_installation_id")
        if "triggered_by_user_id" in dep_cols:
            op.drop_column("deployments", "triggered_by_user_id")

    if "projects" in tables:
        idxs = {idx["name"] for idx in inspector.get_indexes("projects")}
        for idx_name in ("ix_projects_user_slug", "ix_projects_gh_inst_repo", "ix_projects_github_installation_id"):
            if idx_name in idxs:
                op.drop_index(idx_name, table_name="projects")
        proj_cols = {c["name"] for c in inspector.get_columns("projects")}
        if "github_repo_id" in proj_cols:
            op.drop_column("projects", "github_repo_id")
        if "github_installation_id" in proj_cols:
            op.drop_column("projects", "github_installation_id")
        # Only restore NOT NULL if no installation-owned rows exist with NULL user_id
        null_users = bind.execute(sa.text("SELECT count(*) FROM projects WHERE user_id IS NULL")).scalar() or 0
        if null_users == 0:
            op.alter_column("projects", "user_id", existing_type=sa.Uuid(), nullable=False)
            op.create_unique_constraint("uq_projects_user_slug", "projects", ["user_id", "slug"])
