"""Forecast accuracy metrics (docs/Architecture.md §6).

- MAPE: mean |actual - P50| / actual.
- MASE: MAE of the model / MAE of seasonal naive, on exactly the same (series, week) points.
  Below 1 = better than "same week last year". (Scaled by out-of-sample seasonal-naive error,
  so it reads directly as "beats the baseline or not".)
- Coverage: share of actuals inside [P10, P90]; ~0.80 is well calibrated.
"""

import numpy as np
import numpy.typing as npt

Array = npt.NDArray[np.float64]


def mape(actual: Array, p50: Array) -> float:
    return float(np.mean(np.abs(actual - p50) / actual))


def mae(actual: Array, p50: Array) -> float:
    return float(np.mean(np.abs(actual - p50)))


def mase(actual: Array, p50: Array, seasonal_naive: Array) -> float:
    denom = mae(actual, seasonal_naive)
    return float("nan") if denom == 0 else mae(actual, p50) / denom


def coverage(actual: Array, p10: Array, p90: Array) -> float:
    return float(np.mean((actual >= p10) & (actual <= p90)))
