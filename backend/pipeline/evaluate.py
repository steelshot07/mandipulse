"""Score matured forecasts: fill forecast_accuracy once a forecast's target week is settled.

A target week counts as settled one full week after it ends, because mandis report late and
the daily job re-reads the last 10 days. Weeks with no reports (gaps) are never scored; the
gap-filled price isn't an actual.

Each row stores both baselines for the same target, so live metrics use the same points:
naive = the price when the forecast was made; seasonal naive = the (gap-filled) price 52
weeks before the target week, as in the backtest.
"""

from datetime import date, timedelta

from sqlalchemy import Engine, text

from app.core.logging import get_logger
from pipeline.data import last_complete_week

logger = get_logger(__name__)

SETTLE_WEEKS = 1

_SCORE = text("""
    INSERT INTO forecast_accuracy
        (forecast_id, actual_price, abs_pct_error, naive_price, seasonal_naive_price)
    SELECT f.id, w.modal_price, abs(f.p50 - w.modal_price) / w.modal_price,
           f.current_price, s.modal_price_filled
      FROM forecasts f
      JOIN v_prices_weekly w
        ON w.market_id = f.market_id AND w.commodity_id = f.commodity_id
       AND w.week_start = f.target_week
      LEFT JOIN v_prices_weekly s
        ON s.market_id = f.market_id AND s.commodity_id = f.commodity_id
       AND s.week_start = f.target_week - 364
     WHERE f.target_week <= :settled
       AND w.modal_price IS NOT NULL AND w.modal_price > 0
       AND NOT EXISTS (SELECT 1 FROM forecast_accuracy a WHERE a.forecast_id = f.id)
    """)


def settled_week(today: date) -> date:
    """Latest target week that can be scored on ``today``."""
    return last_complete_week(today) - timedelta(weeks=SETTLE_WEEKS)


def run_evaluate(engine: Engine, today: date) -> int:
    """Score every unscored, settled forecast. Returns rows added (idempotent)."""
    settled = settled_week(today)
    with engine.begin() as conn:
        added = conn.execute(_SCORE, {"settled": settled}).rowcount
    logger.info("Scored %d matured forecasts (target weeks up to %s)", added, settled)
    return int(added)
