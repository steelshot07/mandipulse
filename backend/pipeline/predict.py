"""Weekly production forecast: calibrated LightGBM + ETS average for every v1 series.

Origin t = the last complete week. Both models are trained on everything known at t, their
P10/P50/P90 are averaged (geometric mean, calibrate.ensemble), and the band is widened with
conformal offsets fitted on the latest stored backtest year (docs/Findings.md #6b). Each
forecast gets a Rising/Stable/Falling signal and the top drivers of the LightGBM P50 model
(exact TreeSHAP values from LightGBM's pred_contrib, grouped into readable themes).

Forecasts are insert-only: if forecasts for week t already exist, nothing is written.
"""

import time
from datetime import date
from typing import Any

import numpy as np
import pandas as pd
from sqlalchemy import Engine, func, insert, select, text
from sqlalchemy.dialects.postgresql import insert as pg_insert

from app.core.logging import get_logger
from app.db.models import Commodity, Forecast, Market, ModelRun
from pipeline import baselines, calibrate
from pipeline.data import last_complete_week, load_panel, load_rain
from pipeline.features import FEATURES, add_target, build_features
from pipeline.train import HORIZONS, NUM_ROUNDS, PARAMS, fit_quantiles, predict_quantiles

logger = get_logger(__name__)

SIGNAL_THRESHOLD = 0.10  # Architecture.md §6: +-10% vs the current price
TOP_DRIVERS = 3

# Readable themes for the "why" panel. Every feature belongs to exactly one.
DRIVER_GROUPS: dict[str, tuple[str, tuple[str, ...]]] = {
    "recent_trend": (
        "Recent price movement",
        ("lag_1", "lag_2", "lag_3", "lag_4", "lag_6", "lag_8", "roll_mean_4", "roll_mean_8"),
    ),
    "volatility": ("Recent price volatility", ("roll_cv_4", "roll_cv_8")),
    "last_year": ("Price a year ago", ("lag_52",)),
    "season": ("Time of year", ("week_sin", "week_cos")),
    "festival": ("Diwali timing", ("weeks_to_diwali",)),
    "rainfall": (
        "Rainfall vs normal near the mandi",
        tuple(f for f in FEATURES if f.startswith("rain_dev4_")),
    ),
    "market_level": ("This mandi vs other mandis", ("rel_to_commodity", "market")),
    "commodity_trend": ("Price trend across all mandis", ("commodity_mom_4",)),
}
_grouped = sorted(f for _, feats in DRIVER_GROUPS.values() for f in feats)
assert _grouped == sorted(FEATURES), "every feature must be in exactly one driver group"


def signal(p50: float, current: float) -> str:
    if p50 > current * (1 + SIGNAL_THRESHOLD):
        return "rising"
    if p50 < current * (1 - SIGNAL_THRESHOLD):
        return "falling"
    return "stable"


def top_drivers(contrib: np.ndarray) -> list[list[dict[str, Any]]]:
    """Group per-feature contributions (log units) into themes; top N by size per row.

    ``contrib`` is LightGBM's pred_contrib output: one column per feature, then the bias.
    ``effect_pct`` is the theme's effect on the P50 price change, e.g. +4.2 = 4.2% higher.
    """
    index = {f: i for i, f in enumerate(FEATURES)}
    keys = list(DRIVER_GROUPS)
    sums = np.column_stack(
        [contrib[:, [index[f] for f in DRIVER_GROUPS[k][1]]].sum(axis=1) for k in keys]
    )
    out = []
    for row in sums:
        order = np.argsort(-np.abs(row))[:TOP_DRIVERS]
        out.append(
            [
                {
                    "key": keys[i],
                    "label": DRIVER_GROUPS[keys[i]][0],
                    "effect_pct": round(float(np.expm1(row[i]) * 100), 1),
                }
                for i in order
            ]
        )
    return out


def lightgbm_forecasts(
    features: pd.DataFrame, panel: pd.DataFrame, origin: pd.Timestamp
) -> pd.DataFrame:
    """Quantile forecasts + P50 drivers for every series with a known price at ``origin``."""
    out = []
    for commodity in sorted(panel.commodity.unique()):
        feats = features[features.commodity == commodity]
        for h in HORIZONS:
            data = add_target(feats, panel, h)
            train = data[(data.target_week <= origin) & data.y.notna()]
            rows = data[(data.week_start == origin) & data.log_price.notna()]
            if rows.empty:
                continue
            models = fit_quantiles(train)
            contrib = models[0.5].predict(rows[FEATURES], pred_contrib=True)
            out.append(
                rows[["commodity", "market", "week_start"]]
                .assign(
                    horizon=h,
                    target_week=origin + pd.Timedelta(weeks=h),
                    current_price=np.exp(rows.log_price.to_numpy()),
                    drivers=top_drivers(np.asarray(contrib)),
                    model="lightgbm",
                )
                .join(predict_quantiles(models, rows))
            )
    return pd.concat(out, ignore_index=True) if out else pd.DataFrame()


def latest_offsets(engine: Engine) -> tuple[dict[str, dict[str, float]], dict[str, int]]:
    """Ensemble band offsets fitted on the latest stored backtest year (LightGBM + ETS points)."""
    with engine.connect() as conn:
        runs: dict[str, int] = {}
        for model in ("lightgbm", "ets"):
            run_id = conn.scalar(
                select(func.max(ModelRun.id)).where(
                    ModelRun.kind == "backtest", ModelRun.model_type == model
                )
            )
            if run_id is None:
                raise RuntimeError(f"no backtest run for {model}; run pipeline.backtest first")
            runs[model] = int(run_id)
    points = pd.read_sql(
        text("""
            SELECT r.model_type AS model, c.slug AS commodity, m.slug AS market,
                   b.origin_week AS week_start, b.horizon, b.p10::float AS p10,
                   b.p50::float AS p50, b.p90::float AS p90, b.actual::float AS actual
              FROM backtest_forecasts b
              JOIN model_runs r ON r.id = b.model_run_id
              JOIN markets m ON m.id = b.market_id
              JOIN commodities c ON c.id = b.commodity_id
             WHERE b.model_run_id IN (:lgb, :ets)
            """),
        engine,
        params={"lgb": runs["lightgbm"], "ets": runs["ets"]},
        parse_dates=["week_start"],
    )
    return calibrate.conformal_offsets(calibrate.ensemble(points)), runs


def build_forecasts(
    features: pd.DataFrame,
    panel: pd.DataFrame,
    origin: pd.Timestamp,
    offsets: dict[str, dict[str, float]],
    ets: pd.DataFrame,
) -> pd.DataFrame:
    """Calibrated ensemble forecasts with signal and drivers, one row per series x horizon."""
    lgb = lightgbm_forecasts(features, panel, origin)
    if lgb.empty:
        return lgb
    ens = calibrate.ensemble(pd.concat([lgb, ets.assign(model="ets")], ignore_index=True))
    ens = calibrate.apply_offsets(ens, offsets)
    ens["signal"] = [signal(p, c) for p, c in zip(ens.p50, ens.current_price, strict=True)]
    return ens.sort_values(["commodity", "market", "horizon"]).reset_index(drop=True)


def write_forecasts(
    engine: Engine, frame: pd.DataFrame, origin: date, params: dict[str, Any], seconds: float
) -> int:
    """One production model_runs row + its forecasts. Returns rows inserted (0 if existing)."""
    with engine.begin() as conn:
        markets = dict(conn.execute(select(Market.slug, Market.id)).all())
        commodities = dict(conn.execute(select(Commodity.slug, Commodity.id)).all())
        run_id = conn.execute(
            insert(ModelRun)
            .values(
                kind="production",
                model_type="ensemble",
                params=params,
                train_end_week=origin,
                duration_seconds=round(seconds, 1),
            )
            .returning(ModelRun.id)
        ).scalar_one()
        rows = [
            {
                "model_run_id": run_id,
                "market_id": markets[r.market],
                "commodity_id": commodities[r.commodity],
                "made_on_week": origin,
                "target_week": r.target_week.date(),
                "horizon": int(r.horizon),
                "current_price": round(float(r.current_price), 2),
                "p10": round(float(r.p10), 2),
                "p50": round(float(r.p50), 2),
                "p90": round(float(r.p90), 2),
                "signal": r.signal,
                "drivers": r.drivers,
            }
            for r in frame.itertuples()
        ]
        stmt = pg_insert(Forecast).on_conflict_do_nothing(constraint="uq_forecast")
        result = conn.execute(stmt.returning(Forecast.id), rows)
        return len(result.all())


def forecasts_exist(engine: Engine, origin: date) -> bool:
    with engine.connect() as conn:
        n = conn.scalar(select(func.count()).where(Forecast.made_on_week == origin))
    return bool(n)


def run_predict(engine: Engine, today: date) -> int:
    """Forecast from the last complete week. Returns forecasts written."""
    started = time.monotonic()
    origin = last_complete_week(today)
    if forecasts_exist(engine, origin):
        logger.info("Forecasts made on %s already exist; nothing to do", origin)
        return 0
    offsets, source_runs = latest_offsets(engine)
    panel = load_panel(engine)
    features = build_features(panel, load_rain(engine))
    t = pd.Timestamp(origin)
    ets = baselines.ets_backtest(panel, [t], max(HORIZONS), n_jobs=1)  # one cutoff: seconds
    frame = build_forecasts(features, panel, t, offsets, ets)
    params = {
        "members": ["lightgbm", "ets"],
        "combine": "geometric mean of P10/P50/P90",
        "lightgbm": {**PARAMS, "num_boost_round": NUM_ROUNDS},
        "ets": {"season_length": baselines.SEASON, "level": 80},
        "calibration": {
            "method": "split conformal (CQR), log space",
            "fitted_on_backtest_runs": source_runs,
            "offsets": offsets,
        },
        "signal_threshold": SIGNAL_THRESHOLD,
        "drivers": "LightGBM P50 TreeSHAP (pred_contrib), grouped",
    }
    written = write_forecasts(engine, frame, origin, params, time.monotonic() - started)
    n_series = frame[["commodity", "market"]].drop_duplicates().shape[0] if len(frame) else 0
    logger.info("Wrote %d forecasts for %d series, made on %s", written, n_series, origin)
    return written
