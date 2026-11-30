"""forecasts and forecast_accuracy.

forecasts: every published forecast, insert-only. One row per series x made_on_week x
horizon (unique), so re-running the weekly job in the same week adds nothing and an old
forecast is never overwritten. ``current_price`` is the price at made_on_week the signal was
judged against. ``drivers`` is the top contributions from the LightGBM P50 model (JSONB).
forecast_accuracy: one row per matured forecast, with the actual and the two baseline
predictions for the same target (naive = current_price, seasonal naive = price 52 weeks
before the target), so live MAPE, MASE and "vs naive" use the same points.

Revision ID: 0004
Revises: 0003
Create Date: 2026-11-30
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0004"
down_revision: str | None = "0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

PRICE = sa.Numeric(12, 2)


def upgrade() -> None:
    op.create_table(
        "forecasts",
        sa.Column("id", sa.BigInteger(), primary_key=True),
        sa.Column("model_run_id", sa.Integer(), sa.ForeignKey("model_runs.id"), nullable=False),
        sa.Column("market_id", sa.Integer(), sa.ForeignKey("markets.id"), nullable=False),
        sa.Column("commodity_id", sa.Integer(), sa.ForeignKey("commodities.id"), nullable=False),
        sa.Column("made_on_week", sa.Date(), nullable=False),
        sa.Column("target_week", sa.Date(), nullable=False),
        sa.Column("horizon", sa.SmallInteger(), nullable=False),
        sa.Column("current_price", PRICE, nullable=False),
        sa.Column("p10", PRICE, nullable=False),
        sa.Column("p50", PRICE, nullable=False),
        sa.Column("p90", PRICE, nullable=False),
        sa.Column("signal", sa.String(8), nullable=False),  # rising | stable | falling
        sa.Column("drivers", postgresql.JSONB(), nullable=False, server_default="[]"),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.CheckConstraint("p10 <= p50 AND p50 <= p90", name="ck_forecast_quantiles_ordered"),
        sa.CheckConstraint("horizon BETWEEN 1 AND 4", name="ck_forecast_horizon"),
        sa.UniqueConstraint(
            "market_id", "commodity_id", "made_on_week", "horizon", name="uq_forecast"
        ),
    )
    op.create_index("ix_forecasts_target_week", "forecasts", ["target_week"])
    op.create_table(
        "forecast_accuracy",
        sa.Column("forecast_id", sa.BigInteger(), sa.ForeignKey("forecasts.id"), primary_key=True),
        sa.Column("actual_price", PRICE, nullable=False),
        sa.Column("abs_pct_error", sa.Float(), nullable=False),
        sa.Column("naive_price", PRICE, nullable=False),
        sa.Column("seasonal_naive_price", PRICE, nullable=True),
        sa.Column(
            "evaluated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    for table in ("forecasts", "forecast_accuracy"):
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_table("forecast_accuracy")
    op.drop_table("forecasts")
