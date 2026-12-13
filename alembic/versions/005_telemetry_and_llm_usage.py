"""Add metric_samples, llm_usage_logs, and alert_events tables.

Revision ID: 005_telemetry_and_llm_usage
Revises: 004_unify_deployment_store
Create Date: 2026-11-12 00:25:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "005_telemetry_and_llm_usage"
down_revision: Union[str, None] = "004_unify_deployment_store"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TS = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.create_table(
        "metric_samples",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("target_id", sa.String(100), nullable=False),
        sa.Column("cpu_percent", sa.Float(), nullable=False, server_default="0"),
        sa.Column("memory_mb", sa.Float(), nullable=False, server_default="0"),
        sa.Column("pids", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("probe_latency_ms", sa.Float(), nullable=True),
        sa.Column("probe_ok", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("recorded_at", TS, nullable=False),
    )
    op.create_index("ix_metric_samples_target_id", "metric_samples", ["target_id"])
    op.create_index("ix_metric_samples_recorded_at", "metric_samples", ["recorded_at"])

    op.create_table(
        "llm_usage_logs",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("deployment_id", sa.String(100), nullable=False),
        sa.Column("model", sa.String(100), nullable=False),
        sa.Column("prompt_tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("completion_tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("estimated_cost_usd", sa.Float(), nullable=False, server_default="0"),
        sa.Column("created_at", TS, nullable=False),
    )
    op.create_index("ix_llm_usage_logs_deployment_id", "llm_usage_logs", ["deployment_id"])

    op.create_table(
        "alert_events",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("target_id", sa.String(100), nullable=False),
        sa.Column("resource", sa.String(50), nullable=False),
        sa.Column("severity", sa.String(20), nullable=False, server_default="warning"),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("current_value", sa.Float(), nullable=False, server_default="0"),
        sa.Column("limit_value", sa.Float(), nullable=False, server_default="0"),
        sa.Column("acknowledged", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("created_at", TS, nullable=False),
    )
    op.create_index("ix_alert_events_target_id", "alert_events", ["target_id"])


def downgrade() -> None:
    op.drop_table("alert_events")
    op.drop_table("llm_usage_logs")
    op.drop_table("metric_samples")

