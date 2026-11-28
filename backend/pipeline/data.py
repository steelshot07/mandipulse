"""Load the weekly price panel and weekly rainfall from the analytics views."""

from datetime import date, timedelta

import pandas as pd
from sqlalchemy import Engine

# Series whose early history is too sparse to learn from (docs/Findings.md #5).
SERIES_START: dict[tuple[str, str], date] = {("tomato", "madanapalle"): date(2023, 1, 2)}


def load_panel(engine: Engine) -> pd.DataFrame:
    """One row per commodity x market x week.

    ``actual`` is the observed weekly modal price (NaN for gap weeks): only ever a target.
    ``price`` is the gap-filled price (carry-forward <= 2 weeks): what is "known" at that week.
    """
    panel = pd.read_sql(
        """
        SELECT c.slug AS commodity, m.slug AS market, w.week_start,
               w.modal_price::float AS actual, w.modal_price_filled::float AS price
          FROM v_prices_weekly w
          JOIN markets m ON m.id = w.market_id
          JOIN commodities c ON c.id = w.commodity_id
        """,
        engine,
        parse_dates=["week_start"],
    )
    for (commodity, market), start in SERIES_START.items():
        early = (
            (panel.commodity == commodity)
            & (panel.market == market)
            & (panel.week_start < pd.Timestamp(start))
        )
        panel = panel[~early]
    return panel.sort_values(["commodity", "market", "week_start"]).reset_index(drop=True)


def load_rain(engine: Engine) -> pd.DataFrame:
    """Weekly rainfall deviation from normal (mm) per market; complete weeks only."""
    rain = pd.read_sql(
        """
        SELECT m.slug AS market, r.week_start, r.deviation_mm::float AS deviation_mm
          FROM v_rainfall_weekly r JOIN markets m ON m.id = r.market_id
         WHERE r.n_days = 7
        """,
        engine,
        parse_dates=["week_start"],
    )
    return rain.sort_values(["market", "week_start"]).reset_index(drop=True)


def last_complete_week(today: date) -> date:
    """Monday of the last full week (Mon-Sun) before ``today``."""
    this_monday = today - timedelta(days=today.weekday())
    return this_monday - timedelta(days=7)
