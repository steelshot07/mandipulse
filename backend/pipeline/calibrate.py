"""Band calibration and model selection, both fitted on a window *before* the test window.

Calibration is split conformal quantile regression (CQR, Romano et al. 2019) in log space:
for every calibration point the score is how far the actual fell outside [P10, P90]
(negative when inside):

    s = max(log P10 - log actual, log actual - log P90)

The offset Q is the ceil((n + 1) * 0.8) / n empirical quantile of s, per commodity x horizon.
Calibrated bands are [P10 * exp(-Q), P90 * exp(Q)]. Q > 0 widens the band; Q < 0 narrows it.
With exchangeable data this gives >= 80% coverage; price regimes shift, so it's approximate.

Model selection: per commodity, publish LightGBM if its MAE beats naive on average across
horizons in the selection window, otherwise ETS (naive-level accuracy, calibrated bands).
The rule is fixed here, before looking at the test window.
"""

import math
from typing import Any

import numpy as np
import pandas as pd

TARGET_COVERAGE = 0.8


def conformal_offsets(points: pd.DataFrame) -> dict[str, dict[str, float]]:
    """offsets[commodity][horizon] = Q (log units) from points with p10, p90 and actual."""
    out: dict[str, dict[str, float]] = {}
    for (commodity, h), grp in points.groupby(["commodity", "horizon"]):
        log_a = np.log(grp.actual.to_numpy(float))
        s = np.maximum(
            np.log(grp.p10.to_numpy(float)) - log_a, log_a - np.log(grp.p90.to_numpy(float))
        )
        n = len(s)
        level = min(1.0, math.ceil((n + 1) * TARGET_COVERAGE) / n)
        q = float(np.quantile(s, level, method="higher"))
        out.setdefault(str(commodity), {})[str(int(h))] = round(q, 5)
    return out


def apply_offsets(points: pd.DataFrame, offsets: dict[str, dict[str, float]]) -> pd.DataFrame:
    """Return a copy with calibrated p10/p90. The band never crosses P50."""
    q = np.array(
        [offsets[c][str(int(h))] for c, h in zip(points.commodity, points.horizon, strict=True)]
    )
    out = points.copy()
    out["p10"] = np.minimum(points.p10.to_numpy(float) * np.exp(-q), points.p50.to_numpy(float))
    out["p90"] = np.maximum(points.p90.to_numpy(float) * np.exp(q), points.p50.to_numpy(float))
    return out


def ensemble(points: pd.DataFrame) -> pd.DataFrame:
    """Equal-weight LightGBM + ETS: geometric mean of their P10, P50 and P90.

    The mean is taken in log space, matching the models' log-price targets. Only points where
    both models have a band are kept. The bands are raw; calibrate them with
    conformal_offsets/apply_offsets like LightGBM's.
    """
    key = ["commodity", "market", "week_start", "horizon"]
    lgb = points[points.model == "lightgbm"].set_index(key)
    ets = points[points.model == "ets"].set_index(key)[["p10", "p50", "p90"]]
    both = lgb.join(ets, rsuffix="_ets", how="inner")
    for col in ("p10", "p50", "p90"):
        both[col] = np.sqrt(both[col].to_numpy(float) * both[f"{col}_ets"].to_numpy(float))
    both = both.dropna(subset=["p10", "p50", "p90"])
    out = both.drop(columns=[f"{c}_ets" for c in ("p10", "p50", "p90")]).reset_index()
    return out.assign(model="ensemble")


def select_models(scores: dict[str, Any], commodities: list[str]) -> dict[str, str]:
    """selection[commodity] = 'lightgbm' or 'ets', from selection-window scores."""
    selection = {}
    for commodity in commodities:
        rel = [s["rel_mae_naive"] for s in scores["lightgbm"][commodity].values()]
        selection[commodity] = "lightgbm" if float(np.mean(rel)) < 1.0 else "ets"
    return selection
