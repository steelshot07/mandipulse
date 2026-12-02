"""Forecasts are insert-only and evaluation is idempotent (needs Postgres; CI only)."""

from datetime import date
from decimal import Decimal

import pandas as pd
import pytest
from sqlalchemy import create_engine, func, insert, select
from sqlalchemy.orm import Session

from app.db.models import Forecast, ForecastAccuracy, RawPrice
from app.services.forecast import ForecastService
from ingestion.analytics import refresh_price_views
from ingestion.loader import sync_reference_data
from pipeline.evaluate import run_evaluate
from pipeline.predict import write_forecasts

pytestmark = pytest.mark.db

ORIGIN = date(2025, 3, 3)  # Monday
TARGET = date(2025, 3, 10)
YEAR_BEFORE = date(2024, 3, 11)  # TARGET - 52 weeks


def _price(mid: int, cid: int, day: date, modal: int) -> dict[str, object]:
    return {
        "source": "test",
        "market_id": mid,
        "commodity_id": cid,
        "variety": "Red",
        "grade": "FAQ",
        "arrival_date": day,
        "min_price": Decimal(100),
        "max_price": Decimal(100_000),
        "modal_price": Decimal(modal),
        "source_market_name": "Lasalgaon",
    }


def _frame(p50: float) -> pd.DataFrame:
    return pd.DataFrame(
        [
            {
                "commodity": "onion",
                "market": "lasalgaon",
                "horizon": 1,
                "target_week": pd.Timestamp(TARGET),
                "current_price": 1000.0,
                "p10": p50 * 0.8,
                "p50": p50,
                "p90": p50 * 1.2,
                "signal": "rising",
                "drivers": [{"key": "season", "label": "Time of year", "effect_pct": 5.0}],
            }
        ]
    )


def test_forecasts_never_overwritten_and_scoring_is_idempotent(migrated_db: str) -> None:
    engine = create_engine(migrated_db)
    with engine.begin() as conn:
        markets, commodities = sync_reference_data(conn)
        mid, cid = markets["lasalgaon"], commodities["onion"]
        conn.execute(
            insert(RawPrice),
            [
                _price(mid, cid, YEAR_BEFORE, 800),
                _price(mid, cid, ORIGIN, 1000),
                _price(mid, cid, TARGET, 1200),
            ],
        )
        refresh_price_views(conn)

    assert write_forecasts(engine, _frame(1100.0), ORIGIN, {}, 1.0) == 1
    assert write_forecasts(engine, _frame(5000.0), ORIGIN, {}, 1.0) == 0  # same week again
    with engine.connect() as conn:
        rows = conn.execute(select(Forecast.p50, Forecast.drivers)).all()
    assert [(float(p), d[0]["key"]) for p, d in rows] == [(1100.0, "season")]

    assert run_evaluate(engine, date(2025, 3, 20)) == 0  # target week not settled yet
    assert run_evaluate(engine, date(2025, 3, 24)) == 1
    assert run_evaluate(engine, date(2025, 3, 31)) == 0
    with engine.connect() as conn:
        # A Core connection returns column rows, not ORM objects: select the columns.
        acc = conn.execute(
            select(
                ForecastAccuracy.actual_price,
                ForecastAccuracy.naive_price,
                ForecastAccuracy.seasonal_naive_price,
                ForecastAccuracy.abs_pct_error,
            )
        ).one()
        n = conn.scalar(select(func.count()).select_from(ForecastAccuracy))
    assert n == 1
    assert (acc.actual_price, acc.naive_price, acc.seasonal_naive_price) == (1200, 1000, 800)
    assert acc.abs_pct_error == pytest.approx(100 / 1200)

    # The /accuracy queries on real Postgres: p50 1100, actual 1200, naive 1000, seasonal 800.
    with Session(engine) as session:
        service = ForecastService(session)
        live = service.live("onion", 1, "lasalgaon")
        assert service.live("onion", 1, None).models["ensemble"].n == 1
        points = service.points("onion", 1, "lasalgaon", None)
    assert (live.weeks, live.first_week, live.last_week) == (1, ORIGIN, ORIGIN)
    m, naive, sn = live.models["ensemble"], live.models["naive"], live.models["seasonal_naive"]
    assert (m.mase, m.rel_mae_naive, m.coverage) == (0.25, 0.5, 1.0)
    assert (naive.mape, naive.mase, sn.mape, sn.mase) == (0.1667, 0.5, 0.3333, 1.0)
    assert [(p.source, p.target_week, p.actual) for p in points] == [("live", TARGET, 1200.0)]
    engine.dispose()
