"""Queries and ranking for /forecast, /forecast/best-mandi and /accuracy."""

from dataclasses import dataclass
from datetime import date, datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.markets import MARKET_COORDS
from app.core.transport import MAX_DISTANCE_KM, District, road_km
from app.schemas.forecast import AccuracyPoint, BacktestSummary, MandiOption, Scores
from app.services.catalog import MARKET_BY_SLUG

BACKTEST_WEEKS = 52
PUBLISHED_MODEL = "ensemble"
BASELINES = ("naive", "seasonal_naive")


@dataclass(frozen=True)
class ForecastRow:
    market: str
    made_on_week: date
    target_week: date
    horizon: int
    current_price: float
    p10: float
    p50: float
    p90: float
    signal: str
    drivers: list[dict[str, Any]]
    run_id: int
    model_type: str
    members: list[str]
    trained_at: datetime


_LATEST = """
SELECT m.slug, f.made_on_week, f.target_week, f.horizon, f.current_price::float,
       f.p10::float, f.p50::float, f.p90::float, f.signal, f.drivers,
       r.id, r.model_type, r.params -> 'members', r.trained_at
  FROM forecasts f
  JOIN markets m ON m.id = f.market_id
  JOIN commodities c ON c.id = f.commodity_id AND c.slug = :commodity
  JOIN model_runs r ON r.id = f.model_run_id
 WHERE f.made_on_week = (
         SELECT max(f2.made_on_week) FROM forecasts f2 WHERE f2.commodity_id = c.id
       )
   {extra}
 ORDER BY m.slug, f.horizon
"""

_LIVE = """
SELECT count(*),
       avg(a.abs_pct_error),
       avg(abs(f.p50 - a.actual_price)),
       avg(abs(a.naive_price - a.actual_price)),
       avg(abs(f.p50 - a.actual_price)) FILTER (WHERE a.seasonal_naive_price IS NOT NULL),
       avg(abs(a.seasonal_naive_price - a.actual_price)),
       avg((a.actual_price BETWEEN f.p10 AND f.p90)::int)
  FROM forecast_accuracy a
  JOIN forecasts f ON f.id = a.forecast_id
  JOIN commodities c ON c.id = f.commodity_id AND c.slug = :commodity
  JOIN markets m ON m.id = f.market_id
 WHERE f.horizon = :horizon AND (CAST(:market AS text) IS NULL OR m.slug = :market)
"""

_BACKTEST_RUNS = """
SELECT DISTINCT ON (model_type) id, model_type, train_end_week, backtest_metrics
  FROM model_runs
 WHERE kind = 'backtest' AND model_type IN ('ensemble', 'naive', 'seasonal_naive')
 ORDER BY model_type, id DESC
"""

_POINTS = """
SELECT 'live', f.made_on_week, f.target_week, f.p10::float, f.p50::float, f.p90::float,
       a.actual_price::float
  FROM forecast_accuracy a
  JOIN forecasts f ON f.id = a.forecast_id
  JOIN commodities c ON c.id = f.commodity_id AND c.slug = :commodity
  JOIN markets m ON m.id = f.market_id AND m.slug = :market
 WHERE f.horizon = :horizon
UNION ALL
SELECT 'backtest', b.origin_week, b.target_week, b.p10::float, b.p50::float, b.p90::float,
       b.actual::float
  FROM backtest_forecasts b
  JOIN commodities c ON c.id = b.commodity_id AND c.slug = :commodity
  JOIN markets m ON m.id = b.market_id AND m.slug = :market
 WHERE b.horizon = :horizon AND b.model_run_id = :run_id
 ORDER BY 3, 1
"""


def live_scores(row: tuple[Any, ...] | None) -> Scores:
    """Scores from the _LIVE aggregate row; ratios are None when undefined."""
    if row is None or not row[0]:
        return Scores(n=0, mape=None, mase=None, rel_mae_naive=None, coverage=None)
    n, mape, mae, naive_mae, mae_sn_rows, snaive_mae, coverage = row

    def ratio(a: Any, b: Any) -> float | None:
        return None if a is None or not b else round(float(a) / float(b), 4)

    return Scores(
        n=int(n),
        mape=round(float(mape), 4),
        mase=ratio(mae_sn_rows, snaive_mae),
        rel_mae_naive=ratio(mae, naive_mae),
        coverage=round(float(coverage), 4),
    )


def backtest_scores(metrics: dict[str, Any] | None, commodity: str, horizon: int) -> Scores:
    cell = ((metrics or {}).get(commodity) or {}).get(str(horizon))
    if not cell:
        return Scores(n=0, mape=None, mase=None, rel_mae_naive=None, coverage=None)
    return Scores(
        n=cell["n"],
        mape=cell["mape"],
        mase=cell["mase"],
        rel_mae_naive=cell["rel_mae_naive"],
        coverage=cell.get("coverage"),
    )


def rank_mandis(rows: list[ForecastRow], district: District, cost: float) -> list[MandiOption]:
    """Mandis within MAX_DISTANCE_KM, best net price (P50 - transport) first."""
    options = []
    for r in rows:
        lat, lon = MARKET_COORDS[r.market]
        km = road_km(district.lat, district.lon, lat, lon)
        if km > MAX_DISTANCE_KM:
            continue
        transport = round(km * cost, 2)
        options.append((r, round(km, 1), transport, round(r.p50 - transport, 2)))
    options.sort(key=lambda o: (-o[3], o[1]))
    return [
        MandiOption(
            rank=i,
            market=r.market,
            market_name=MARKET_BY_SLUG[r.market].market_name,
            distance_km=km,
            transport_cost=transport,
            p10=r.p10,
            p50=r.p50,
            p90=r.p90,
            net_price=net,
            signal=r.signal,
        )
        for i, (r, km, transport, net) in enumerate(options, start=1)
    ]


class ForecastService:
    def __init__(self, session: Session | None) -> None:
        self._session = session

    def _db(self) -> Session:
        if self._session is None:
            raise RuntimeError("ForecastService has no database session")
        return self._session

    def latest(
        self, commodity: str, market: str | None = None, horizon: int | None = None
    ) -> list[ForecastRow]:
        """Forecasts from the commodity's latest forecast week (optionally one market/horizon)."""
        extra = ""
        params: dict[str, object] = {"commodity": commodity}
        if market is not None:
            extra += " AND m.slug = :market"
            params["market"] = market
        if horizon is not None:
            extra += " AND f.horizon = :horizon"
            params["horizon"] = horizon
        rows = self._db().execute(text(_LATEST.format(extra=extra)), params)
        return [ForecastRow(*r) for r in rows]

    def live_scores(self, commodity: str, horizon: int, market: str | None) -> Scores:
        params = {"commodity": commodity, "horizon": horizon, "market": market}
        return live_scores(self._db().execute(text(_LIVE), params).first())

    def backtest(self, commodity: str, horizon: int) -> tuple[BacktestSummary | None, int | None]:
        """Latest backtest scores for the published model and the baselines, and its run id."""
        runs = {r[1]: r for r in self._db().execute(text(_BACKTEST_RUNS))}
        published = runs.get(PUBLISHED_MODEL)
        if published is None:
            return None, None
        models = {
            name: backtest_scores(runs[name][3], commodity, horizon)
            for name in (PUBLISHED_MODEL, *BASELINES)
            if name in runs
        }
        summary = BacktestSummary(
            run_id=published[0], window_end_week=published[2], weeks=BACKTEST_WEEKS, models=models
        )
        return summary, int(published[0])

    def points(
        self, commodity: str, horizon: int, market: str, backtest_run_id: int | None
    ) -> list[AccuracyPoint]:
        params = {
            "commodity": commodity,
            "horizon": horizon,
            "market": market,
            "run_id": backtest_run_id or -1,
        }
        return [
            AccuracyPoint(
                source=r[0],
                market=market,
                made_on_week=r[1],
                target_week=r[2],
                p10=r[3],
                p50=r[4],
                p90=r[5],
                actual=r[6],
            )
            for r in self._db().execute(text(_POINTS), params)
        ]
