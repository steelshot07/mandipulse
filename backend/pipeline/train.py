"""LightGBM quantile models: one per commodity x horizon x quantile (direct strategy).

Each model predicts y = log(price at t + h / price at t) at quantile alpha; predictions are
turned back into ₹/quintal by multiplying with the price at t.
"""

from typing import Any

import lightgbm as lgb
import numpy as np
import pandas as pd

from pipeline.features import CATEGORICAL, FEATURES

QUANTILES = (0.1, 0.5, 0.9)
HORIZONS = (1, 2, 3, 4)

# Small, regularised trees: a few thousand rows per model. Not tuned on the backtest weeks.
PARAMS: dict[str, Any] = {
    "objective": "quantile",
    "learning_rate": 0.05,
    "num_leaves": 15,
    "min_data_in_leaf": 30,
    "feature_fraction": 0.8,
    "bagging_fraction": 0.8,
    "bagging_freq": 1,
    "lambda_l2": 1.0,
    "num_threads": 1,  # parallelism comes from running many fits at once
    "verbose": -1,
    "seed": 7,
}
NUM_ROUNDS = 300


def fit_quantiles(train: pd.DataFrame) -> dict[float, lgb.Booster]:
    """Fit one booster per quantile on rows with a known target."""
    rows = train.dropna(subset=["y"])
    models = {}
    for alpha in QUANTILES:
        data = lgb.Dataset(
            rows[FEATURES], label=rows.y, categorical_feature=CATEGORICAL, free_raw_data=False
        )
        models[alpha] = lgb.train({**PARAMS, "alpha": alpha}, data, num_boost_round=NUM_ROUNDS)
    return models


def predict_quantiles(models: dict[float, lgb.Booster], rows: pd.DataFrame) -> pd.DataFrame:
    """P10/P50/P90 in ₹/quintal. Quantiles are sorted so P10 <= P50 <= P90 always holds."""
    preds = np.column_stack([models[a].predict(rows[FEATURES]) for a in QUANTILES])
    preds = np.sort(preds, axis=1)
    base = np.exp(rows.log_price.to_numpy())[:, None]
    prices = base * np.exp(preds)
    return pd.DataFrame(prices, columns=["p10", "p50", "p90"], index=rows.index)
