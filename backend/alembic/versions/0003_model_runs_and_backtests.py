"""model_runs and backtest_forecasts.

model_runs: one row per model per training/backtest execution (kind = backtest | production),
with its parameters and backtest metrics (JSONB: commodity -> horizon -> MAPE/MASE/coverage).
backtest_forecasts: every walk-forward prediction with the actual it is scored against. It
feeds the Accuracy page's "forecast vs actual" replay until enough live forecasts exist.
Rows are never updated; a new backtest writes new rows under a new model_run_id.

Revision ID: 0003
Revises: 0002
Create Date: 2026-11-28
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0003"
down_revision: str | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "model_runs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "trained_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("kind", sa.String(16), nullable=False),  # backtest | production
        sa.Column("model_type", sa.String(32), nullable=False),  # lightgbm | naive | ...
        sa.Column("params", postgresql.JSONB(), nullable=False, server_default="{}"),
        sa.Column("train_end_week", sa.Date(), nullable=False),
        sa.Column("backtest_metrics", postgresql.JSONB(), nullable=True),
        sa.Column("duration_seconds", sa.Float(), nullable=True),
    )
    op.create_table(
        "backtest_forecasts",
        sa.Column("id", sa.BigInteger(), primary_key=True),
        sa.Column("model_run_id", sa.Integer(), sa.ForeignKey("model_runs.id"), nullable=False),
        sa.Column("market_id", sa.Integer(), sa.ForeignKey("markets.id"), nullable=False),
        sa.Column("commodity_id", sa.Integer(), sa.ForeignKey("commodities.id"), nullable=False),
        sa.Column("origin_week", sa.Date(), nullable=False),
        sa.Column("target_week", sa.Date(), nullable=False),
        sa.Column("horizon", sa.SmallInteger(), nullable=False),
        sa.Column("p10", sa.Numeric(12, 2), nullable=True),  # baselines without intervals: NULL
        sa.Column("p50", sa.Numeric(12, 2), nullable=False),
        sa.Column("p90", sa.Numeric(12, 2), nullable=True),
        sa.Column("actual", sa.Numeric(12, 2), nullable=False),
        sa.UniqueConstraint(
            "model_run_id",
            "market_id",
            "commodity_id",
            "origin_week",
            "horizon",
            name="uq_backtest_point",
        ),
    )
    op.create_index("ix_backtest_forecasts_run", "backtest_forecasts", ["model_run_id"])
    for table in ("model_runs", "backtest_forecasts"):
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_table("backtest_forecasts")
    op.drop_table("model_runs")
