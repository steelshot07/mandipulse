import numpy as np
import pandas as pd

from pipeline import predict
from pipeline.features import FEATURES, build_features
from tests.test_features import WEEKS, make_panel, make_rain


def test_signal_uses_ten_percent_threshold() -> None:
    assert predict.signal(111, 100) == "rising"
    assert predict.signal(110, 100) == "stable"
    assert predict.signal(90, 100) == "stable"
    assert predict.signal(89, 100) == "falling"


def test_top_drivers_group_features_and_rank_by_size() -> None:
    contrib = np.zeros((1, len(FEATURES) + 1))
    contrib[0, FEATURES.index("lag_1")] = 0.05
    contrib[0, FEATURES.index("lag_2")] = 0.05  # same group: 0.10 in total
    contrib[0, FEATURES.index("week_sin")] = -0.2
    contrib[0, FEATURES.index("rain_dev4_lag_4")] = 0.01
    contrib[0, -1] = 3.0  # bias column is ignored
    [drivers] = predict.top_drivers(contrib)
    assert [d["key"] for d in drivers] == ["season", "recent_trend", "rainfall"]
    assert drivers[0]["effect_pct"] == round((np.exp(-0.2) - 1) * 100, 1)
    assert drivers[1]["label"] == "Recent price movement"


def test_build_forecasts_averages_calibrates_and_explains() -> None:
    panel = make_panel()
    features = build_features(panel, make_rain())
    origin = WEEKS[-1]
    lgb = predict.lightgbm_forecasts(features, panel, origin)
    # ETS stand-in: a flat forecast at the current price with a +-20% band.
    ets = lgb[["commodity", "market", "week_start", "horizon", "current_price"]].copy()
    ets = ets.assign(
        p10=ets.current_price * 0.8, p50=ets.current_price, p90=ets.current_price * 1.2
    )
    offsets = {c: {str(h): 0.1 for h in range(1, 5)} for c in ("onion", "tomato")}

    out = predict.build_forecasts(
        features, panel, origin, offsets, ets.drop(columns="current_price")
    )

    assert len(out) == 4 * 4  # 4 series x 4 horizons
    assert (out.target_week == origin + pd.to_timedelta(out.horizon * 7, unit="D")).all()
    assert ((out.p10 <= out.p50) & (out.p50 <= out.p90)).all()
    merged = out.merge(lgb, on=["commodity", "market", "horizon"], suffixes=("", "_lgb"))
    expected = np.sqrt(merged.p50_lgb * merged.current_price)  # geometric mean with ETS
    assert np.allclose(merged.p50, expected)
    assert set(out.signal) <= {"rising", "stable", "falling"}
    assert all(len(d) == predict.TOP_DRIVERS for d in out.drivers)
    current = panel[panel.week_start == origin].set_index(["commodity", "market"]).price
    keys = list(zip(out.commodity, out.market, strict=True))
    assert np.allclose(out.current_price, current.loc[keys])


def test_series_without_a_price_at_the_origin_gets_no_forecast() -> None:
    panel = make_panel()
    stale = (panel.market == "kolar") & (panel.week_start >= WEEKS[-3])
    panel.loc[stale, ["actual", "price"]] = np.nan
    features = build_features(panel, make_rain())
    lgb = predict.lightgbm_forecasts(features, panel, WEEKS[-1])
    assert "kolar" not in set(lgb.market)
