"""Baseline forecasts: naive, seasonal naive and ETS (statsforecast AutoETS).

All baselines see only data up to the origin week t, exactly like the model.
"""

import os

import numpy as np
import pandas as pd

SEASON = 52


def naive(features: pd.DataFrame) -> pd.Series:
    """Price at t + h = price at t."""
    return np.exp(features.log_price)


def seasonal_naive(features: pd.DataFrame, panel: pd.DataFrame, horizon: int) -> pd.Series:
    """Price at t + h = price in the same week a year earlier (t + h - 52), known at t."""
    if horizon > SEASON:
        raise ValueError("seasonal naive needs horizon <= 52")
    past = panel[["commodity", "market", "week_start", "price"]].copy()
    past["week_start"] = past.week_start + pd.Timedelta(weeks=SEASON - horizon)
    merged = features[["commodity", "market", "week_start"]].merge(
        past, on=["commodity", "market", "week_start"], how="left"
    )
    return pd.Series(merged.price.to_numpy(), index=features.index)


def ets_backtest(
    panel: pd.DataFrame, cutoffs: list[pd.Timestamp], horizons: int, n_jobs: int | None = None
) -> pd.DataFrame:
    """AutoETS refitted at every cutoff on log prices (gaps interpolated), 80% interval.

    Returns commodity, market, week_start (origin), horizon, p10, p50, p90.
    Note: like R's ets(), AutoETS doesn't fit seasonal models for periods > 24, so on weekly
    data with a 52-week season it chooses among non-seasonal (level/trend) models.
    """
    from statsforecast import StatsForecast
    from statsforecast.models import AutoETS

    series = panel.assign(unique_id=panel.commodity + "|" + panel.market)
    series = series.dropna(subset=["price"])[["unique_id", "week_start", "price"]]
    full = []
    for uid, grp in series.groupby("unique_id"):
        idx = pd.date_range(grp.week_start.min(), grp.week_start.max(), freq="W-MON")
        values = grp.set_index("week_start").price.reindex(idx).interpolate(limit_direction="both")
        full.append(pd.DataFrame({"unique_id": uid, "ds": idx, "y": np.log(values.to_numpy())}))
    data = pd.concat(full, ignore_index=True)

    sf = StatsForecast(
        models=[AutoETS(season_length=SEASON)], freq="W-MON", n_jobs=n_jobs or os.cpu_count() or 1
    )
    out = []
    for cutoff in cutoffs:
        train = data[data.ds <= cutoff]
        train = train[train.groupby("unique_id").ds.transform("size") >= 2 * 4]
        fc = sf.forecast(df=train, h=horizons, level=[80])
        fc = fc.reset_index() if "unique_id" not in fc.columns else fc
        fc["horizon"] = fc.groupby("unique_id").cumcount() + 1
        fc["week_start"] = cutoff
        out.append(fc)
    res = pd.concat(out, ignore_index=True)
    res[["commodity", "market"]] = res.unique_id.str.split("|", expand=True)
    return pd.DataFrame(
        {
            "commodity": res.commodity,
            "market": res.market,
            "week_start": res.week_start,
            "horizon": res.horizon,
            "p10": np.exp(res["AutoETS-lo-80"]),
            "p50": np.exp(res["AutoETS"]),
            "p90": np.exp(res["AutoETS-hi-80"]),
        }
    )
