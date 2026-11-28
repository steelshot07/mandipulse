"""Metrics, baselines and the LightGBM quantile wrapper (synthetic data, no database)."""

import numpy as np
import pandas as pd
import pytest

from pipeline import baselines, metrics
from pipeline.backtest import score
from pipeline.features import add_target, build_features
from pipeline.train import fit_quantiles, predict_quantiles
from tests.test_features import WEEKS, make_panel, make_rain


def test_metrics() -> None:
    actual = np.array([100.0, 200.0])
    assert metrics.mape(actual, np.array([110.0, 180.0])) == pytest.approx(0.1)
    assert metrics.mae(actual, np.array([110.0, 180.0])) == pytest.approx(15.0)
    # Model error 15 vs seasonal-naive error 30 -> MASE 0.5.
    assert metrics.mase(actual, np.array([110.0, 180.0]), np.array([130.0, 170.0])) == 0.5
    assert metrics.coverage(actual, np.array([90.0, 210.0]), np.array([120.0, 250.0])) == 0.5
    assert np.isnan(metrics.mase(actual, actual, actual))  # zero baseline error


def test_naive_and_seasonal_naive_use_only_known_prices() -> None:
    panel = make_panel()
    feats = build_features(panel, make_rain())
    kolar = feats[feats.market == "kolar"].reset_index(drop=True)
    src = panel[panel.market == "kolar"].reset_index(drop=True)
    assert baselines.naive(kolar).iloc[70] == pytest.approx(src.price.iloc[70])
    # Target t+3 -> same week a year earlier = t+3-52, which is in the past at t.
    sn = baselines.seasonal_naive(kolar, panel, horizon=3)
    assert sn.iloc[70] == pytest.approx(src.price.iloc[70 + 3 - 52])
    assert np.isnan(sn.iloc[10])  # no history a year back yet
    with pytest.raises(ValueError):
        baselines.seasonal_naive(kolar, panel, horizon=60)


def test_quantile_models_are_ordered_and_priced_in_rupees() -> None:
    panel = make_panel()
    data = add_target(build_features(panel, make_rain()), panel, horizon=1)
    data = data[data.commodity == "onion"]
    cutoff = WEEKS[120]
    models = fit_quantiles(data[data.target_week <= cutoff])
    test = data[(data.week_start == cutoff) & data.log_price.notna()]
    preds = predict_quantiles(models, test)
    assert list(preds.columns) == ["p10", "p50", "p90"]
    assert (preds.p10 <= preds.p50).all() and (preds.p50 <= preds.p90).all()
    price_now = np.exp(test.log_price)
    assert ((preds.p50 / price_now).between(0.5, 2.0)).all()  # sane scale, in ₹ not log


def test_score_reports_every_model_commodity_and_horizon() -> None:
    rows = []
    for model, p50 in (("lightgbm", 105.0), ("naive", 110.0), ("seasonal_naive", 120.0)):
        for h in (1, 2):
            rows.append(
                {
                    "model": model,
                    "commodity": "onion",
                    "horizon": h,
                    "actual": 100.0,
                    "p50": p50,
                    "p10": 90.0 if model == "lightgbm" else np.nan,
                    "p90": 110.0 if model == "lightgbm" else np.nan,
                    "snaive": 120.0,
                    "naive_p50": 110.0,
                }
            )
    s = score(pd.DataFrame(rows))
    assert s["lightgbm"]["onion"]["1"] == {
        "mape": 0.05,
        "mase": 0.25,
        "rel_mae_naive": 0.5,
        "coverage": 1.0,
        "n": 1,
    }
    assert s["naive"]["all"]["2"]["coverage"] is None  # no interval for naive
    assert s["seasonal_naive"]["onion"]["1"]["mase"] == 1.0
