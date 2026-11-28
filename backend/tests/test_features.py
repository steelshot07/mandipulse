"""Feature builder: the leakage guard (Rules.md §4) and target construction."""

import numpy as np
import pandas as pd
import pytest

from pipeline.features import FEATURES, add_target, build_features, weeks_to_next_diwali

WEEKS = pd.date_range("2022-01-03", periods=160, freq="W-MON")


def make_panel(seed: int = 0) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    rows = []
    for commodity, markets in {
        "onion": ["lasalgaon", "nashik", "manmad"],
        "tomato": ["kolar"],
    }.items():
        for market in markets:
            price = 1500 * np.exp(np.cumsum(rng.normal(0, 0.08, len(WEEKS))))
            actual = price.copy()
            actual[rng.random(len(WEEKS)) < 0.05] = np.nan  # some gap weeks
            rows.append(
                pd.DataFrame(
                    {
                        "commodity": commodity,
                        "market": market,
                        "week_start": WEEKS,
                        "actual": actual,
                        "price": price,
                    }
                )
            )
    return pd.concat(rows, ignore_index=True)


def make_rain(seed: int = 0) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    return pd.concat(
        [
            pd.DataFrame(
                {"market": m, "week_start": WEEKS, "deviation_mm": rng.normal(0, 20, len(WEEKS))}
            )
            for m in ["lasalgaon", "nashik", "manmad", "kolar"]
        ],
        ignore_index=True,
    )


@pytest.mark.parametrize("cutoff_index", [60, 100, 140])
def test_no_feature_uses_data_after_the_origin_week(cutoff_index: int) -> None:
    """Scramble every price and rain value after week t: features at weeks <= t must not move."""
    cutoff = WEEKS[cutoff_index]
    panel, rain = make_panel(), make_rain()
    before = build_features(panel, rain)

    future_p = panel.week_start > cutoff
    future_r = rain.week_start > cutoff
    scrambled_panel = panel.copy()
    scrambled_panel.loc[future_p, ["price", "actual"]] *= np.random.default_rng(1).uniform(
        0.2, 5.0, (future_p.sum(), 1)
    )
    scrambled_rain = rain.copy()
    scrambled_rain.loc[future_r, "deviation_mm"] += 500.0
    after = build_features(scrambled_panel, scrambled_rain)

    key = ["commodity", "market", "week_start"]
    cols = [f for f in FEATURES if f not in key]  # market is part of the key
    past_before = before[before.week_start <= cutoff].set_index(key)[cols]
    past_after = after[after.week_start <= cutoff].set_index(key)[cols]
    pd.testing.assert_frame_equal(past_before, past_after)
    # Sanity check that the scramble really changed the future features.
    fut = before.week_start > cutoff
    assert not np.allclose(
        before.loc[fut, "lag_1"].fillna(0), after.loc[after.week_start > cutoff, "lag_1"].fillna(0)
    )


def test_target_reads_only_week_t_plus_h_and_skips_gaps() -> None:
    panel, rain = make_panel(), make_rain()
    feats = build_features(panel, rain)
    data = add_target(feats, panel, horizon=2).set_index(["commodity", "market", "week_start"])
    src = panel.set_index(["commodity", "market", "week_start"])

    origin = ("onion", "nashik", WEEKS[50])
    expected = np.log(src.loc[("onion", "nashik", WEEKS[52]), "actual"]) - np.log(
        src.loc[origin, "price"]
    )
    if np.isnan(expected):
        assert np.isnan(data.loc[origin, "y"])
    else:
        assert data.loc[origin, "y"] == pytest.approx(expected)
    assert data.loc[origin, "target_week"] == WEEKS[52]
    gap_targets = panel[panel.actual.isna()]
    assert gap_targets.shape[0] > 0  # the panel has gaps, and their targets must be NaN:
    for row in gap_targets.head(5).itertuples():
        key = (row.commodity, row.market, row.week_start - pd.Timedelta(weeks=2))
        if key in data.index:
            assert np.isnan(data.loc[key, "y"])


def test_price_lags_are_log_ratios_to_now() -> None:
    feats = build_features(make_panel(), make_rain())
    s = feats[(feats.market == "kolar")].reset_index(drop=True)
    assert s.loc[10, "lag_1"] == pytest.approx(np.log(s.loc[9, "price"] / s.loc[10, "price"]))
    assert s.loc[60, "lag_52"] == pytest.approx(np.log(s.loc[8, "price"] / s.loc[60, "price"]))
    assert np.isnan(s.loc[0, "lag_1"])  # nothing before the first week


def test_market_is_categorical_with_fixed_categories() -> None:
    feats = build_features(make_panel(), make_rain())
    assert isinstance(feats.market.dtype, pd.CategoricalDtype)
    assert "azadpur" in feats.market.cat.categories  # even when absent from this panel


def test_weeks_to_diwali() -> None:
    weeks = pd.Series(pd.to_datetime(["2025-10-13", "2025-10-27", "2025-06-02"]))
    # 2 Jun 2025: next Diwali (20 Oct) is nearer than the last one, 20 weeks -> clipped to 12.
    assert list(weeks_to_next_diwali(weeks).round(1)) == [1.0, -1.0, 12.0]
