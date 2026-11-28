import numpy as np
import pandas as pd

from pipeline import metrics
from pipeline.calibrate import apply_offsets, conformal_offsets, ensemble, select_models


def _points(actual: np.ndarray, half_width: float, commodity: str = "onion") -> pd.DataFrame:
    """Band P50 x exp(+-half_width) around P50 = 100, one horizon."""
    n = len(actual)
    return pd.DataFrame(
        {
            "commodity": commodity,
            "horizon": 1,
            "actual": actual,
            "p50": 100.0,
            "p10": 100.0 * np.exp(-half_width),
            "p90": 100.0 * np.exp(half_width),
        },
        index=range(n),
    )


def _coverage(p: pd.DataFrame) -> float:
    return metrics.coverage(p.actual.to_numpy(float), p.p10.to_numpy(float), p.p90.to_numpy(float))


def test_narrow_bands_are_widened_to_target_coverage() -> None:
    rng = np.random.default_rng(0)
    actual = 100.0 * np.exp(rng.normal(0, 0.2, 2000))
    calib, test = _points(actual[:1000], 0.1), _points(actual[1000:], 0.1)
    assert _coverage(test) < 0.5

    offsets = conformal_offsets(calib)
    assert offsets["onion"]["1"] > 0
    assert 0.77 <= _coverage(apply_offsets(test, offsets)) <= 0.85  # unseen data


def test_wide_bands_are_narrowed_but_never_cross_p50() -> None:
    rng = np.random.default_rng(1)
    points = _points(100.0 * np.exp(rng.normal(0, 0.05, 500)), 0.5)
    offsets = conformal_offsets(points)
    assert offsets["onion"]["1"] < 0
    cal = apply_offsets(points, offsets)
    assert 0.79 <= _coverage(cal) <= 0.83
    assert (cal.p10 <= cal.p50).all() and (cal.p50 <= cal.p90).all()

    crossed = apply_offsets(points, {"onion": {"1": -1.0}})
    assert (crossed.p10 == crossed.p50).all() and (crossed.p90 == crossed.p50).all()


def test_offsets_are_per_commodity_and_horizon() -> None:
    rng = np.random.default_rng(2)
    a = _points(100.0 * np.exp(rng.normal(0, 0.3, 300)), 0.1, "tomato")
    b = _points(100.0 * np.exp(rng.normal(0, 0.05, 300)), 0.1, "potato").assign(horizon=2)
    offsets = conformal_offsets(pd.concat([a, b], ignore_index=True))
    assert set(offsets) == {"tomato", "potato"}
    assert offsets["tomato"]["1"] > offsets["potato"]["2"]


def test_selection_publishes_lightgbm_only_where_it_beat_naive() -> None:
    def cells(*rel: float) -> dict[str, dict[str, float]]:
        return {str(h): {"rel_mae_naive": r} for h, r in enumerate(rel, start=1)}

    scores = {
        "lightgbm": {
            "onion": cells(0.93, 0.99, 0.90, 0.82),
            "tomato": cells(1.02, 1.05, 1.01, 1.07),
            "potato": cells(0.95, 1.01, 1.02, 1.03),  # mean 1.0025
        }
    }
    assert select_models(scores, ["onion", "tomato", "potato"]) == {
        "onion": "lightgbm",
        "tomato": "ets",
        "potato": "ets",
    }


def test_ensemble_is_geometric_mean_of_lightgbm_and_ets_where_both_exist() -> None:
    key = {"commodity": "onion", "market": "nashik", "horizon": 1, "actual": 100.0}
    weeks = pd.to_datetime(["2026-01-05", "2026-01-12"])
    rows = [
        {**key, "week_start": weeks[0], "model": "lightgbm", "p10": 80, "p50": 100, "p90": 125},
        {**key, "week_start": weeks[0], "model": "ets", "p10": 45, "p50": 144, "p90": 180},
        {**key, "week_start": weeks[1], "model": "lightgbm", "p10": 80, "p50": 100, "p90": 125},
        {**key, "week_start": weeks[0], "model": "naive", "p10": None, "p50": 90, "p90": None},
    ]
    ens = ensemble(pd.DataFrame(rows))
    assert len(ens) == 1  # week 2 has no ETS forecast
    row = ens.iloc[0]
    assert (row.model, row.actual) == ("ensemble", 100.0)
    assert np.allclose([row.p10, row.p50, row.p90], [60.0, 120.0, 150.0])
