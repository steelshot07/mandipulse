"""Feature builder for the weekly price models.

A row is a (market, origin week t) pair. Every feature uses only data from weeks <= t
(docs/Rules.md §4 leakage guard, tested in tests/test_features.py): lags and rolling windows
are computed per series in time order and never look forward. Targets are built separately
and are the only thing that reads week t + h.

Prices enter as log ratios to the price at t, so one model can serve markets that trade at
very different levels.
"""

from datetime import date

import numpy as np
import pandas as pd

from app.core.markets import MARKETS

PRICE_LAGS = (1, 2, 3, 4, 6, 8, 52)
RAIN_LAGS = (0, 2, 4, 6, 8)  # 4-week rain deviation ending at t - lag (Architecture.md §6)

# Lakshmi Puja dates. Onion and other vegetable demand rises around Diwali.
DIWALI = [
    date(2018, 11, 7),
    date(2019, 10, 27),
    date(2020, 11, 14),
    date(2021, 11, 4),
    date(2022, 10, 24),
    date(2023, 11, 12),
    date(2024, 10, 31),
    date(2025, 10, 20),
    date(2026, 11, 8),
    date(2027, 10, 29),
]

FEATURES = [
    *(f"lag_{k}" for k in PRICE_LAGS),
    "roll_mean_4",
    "roll_mean_8",
    "roll_cv_4",
    "roll_cv_8",
    "rel_to_commodity",
    "commodity_mom_4",
    *(f"rain_dev4_lag_{k}" for k in RAIN_LAGS),
    "week_sin",
    "week_cos",
    "weeks_to_diwali",
    "market",
]
CATEGORICAL = ["market"]
# Fixed category list so codes are identical in training and prediction.
MARKET_DTYPE = pd.CategoricalDtype(sorted(m.slug for m in MARKETS))


def weeks_to_next_diwali(weeks: pd.Series) -> pd.Series:
    """Signed weeks from t to the nearest Diwali (negative = it has passed), clipped to +/-12."""
    diwali = pd.to_datetime(pd.Series(DIWALI)).to_numpy()
    deltas = (diwali[None, :] - weeks.to_numpy()[:, None]) / np.timedelta64(7, "D")
    nearest = deltas[np.arange(len(weeks)), np.abs(deltas).argmin(axis=1)]
    return pd.Series(np.clip(nearest, -12, 12), index=weeks.index)


def build_features(panel: pd.DataFrame, rain: pd.DataFrame) -> pd.DataFrame:
    """Features for every (commodity, market, week) row of ``panel`` (see module docstring)."""
    df = panel[["commodity", "market", "week_start", "price"]].copy()
    df = df.sort_values(["commodity", "market", "week_start"]).reset_index(drop=True)
    by_series = df.groupby(["commodity", "market"], sort=False)
    log_p = np.log(df.price)
    df["log_price"] = log_p

    for k in PRICE_LAGS:
        df[f"lag_{k}"] = by_series.log_price.shift(k) - log_p
    for w in (4, 8):
        roll = by_series.price.rolling(w, min_periods=w // 2)
        mean = roll.mean().reset_index(level=[0, 1], drop=True)
        std = roll.std().reset_index(level=[0, 1], drop=True)
        df[f"roll_mean_{w}"] = np.log(mean) - log_p
        df[f"roll_cv_{w}"] = std / mean

    # Where this market sits vs the commodity's median market at t, and the
    # commodity-wide 4-week momentum at t (both use only week-t prices or earlier).
    median_t = df.groupby(["commodity", "week_start"]).log_price.transform("median")
    df["rel_to_commodity"] = log_p - median_t
    commodity_week = (
        df.groupby(["commodity", "week_start"]).log_price.median().rename("cw").reset_index()
    )
    commodity_week["commodity_mom_4"] = commodity_week.groupby("commodity").cw.diff(4)
    df = df.merge(commodity_week[["commodity", "week_start", "commodity_mom_4"]], how="left")

    rain = rain.sort_values(["market", "week_start"]).copy()
    rain["dev4"] = rain.groupby("market").deviation_mm.transform(
        lambda s: s.rolling(4, min_periods=4).sum()
    )
    rain_wide = rain[["market", "week_start", "dev4"]]
    for k in RAIN_LAGS:
        shifted = rain_wide.assign(week_start=rain_wide.week_start + pd.Timedelta(weeks=k))
        df = df.merge(
            shifted.rename(columns={"dev4": f"rain_dev4_lag_{k}"}),
            on=["market", "week_start"],
            how="left",
        )

    woy = df.week_start.dt.isocalendar().week.astype(float)
    df["week_sin"] = np.sin(2 * np.pi * woy / 52.18)
    df["week_cos"] = np.cos(2 * np.pi * woy / 52.18)
    df["weeks_to_diwali"] = weeks_to_next_diwali(df.week_start)
    df["market"] = df.market.astype(MARKET_DTYPE)
    return df.sort_values(["commodity", "market", "week_start"]).reset_index(drop=True)


def add_target(features: pd.DataFrame, panel: pd.DataFrame, horizon: int) -> pd.DataFrame:
    """Attach y = log(actual price at t + h / price at t) and the target week.

    Rows whose target week is a gap (no observed price) get y = NaN and must not be used
    for training or scoring.
    """
    target = panel[["commodity", "market", "week_start", "actual"]].copy()
    target["market"] = target.market.astype(MARKET_DTYPE)
    target["week_start"] = target.week_start - pd.Timedelta(weeks=horizon)
    out = features.merge(
        target.rename(columns={"actual": "target_actual"}),
        on=["commodity", "market", "week_start"],
        how="left",
    )
    out["market"] = out.market.astype(MARKET_DTYPE)  # merge drops the categorical dtype
    out["target_week"] = out.week_start + pd.Timedelta(weeks=horizon)
    out["y"] = np.log(out.target_actual) - out.log_price
    return out
