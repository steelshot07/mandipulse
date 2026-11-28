# Key findings

Findings 1–5 come from `notebooks/eda.py` over 1 Jan 2019 – 26 Nov 2026: 44,430 daily price reports → 6,923
market-weeks across 17 series, plus IMD gridded rainfall around each mandi. Weekly price =
median of the week's non-outlier daily modal prices (₹/quintal). Seasonal statistics use the
complete years 2019–2025. Refresh these numbers manually each release (PRD §5).

## 1. Onion and tomato prices swing about 3× within a typical year

Average price by month, relative to that year's average (1.00), across markets, 2019–2025:

| | Lowest month | Highest month | Peak ÷ trough |
|---|---|---|---|
| Onion | April (0.52) | November (1.56) | **3.0×** |
| Tomato | March (0.54) | July (1.59) | **3.0×** |
| Potato | February (0.63) | November (1.30) | 2.1× |

The onion pattern follows the crop calendar: the rabi harvest floods the market in March–May,
and stored stock runs down before the kharif crop in October–November. But the timing isn't
reliable. Only **58%** of onion market-years actually peaked in September–December (tomato
50%, potato 71%), so shocks often outweigh the calendar. That's why forecasts need more than
a seasonal-naive baseline.

## 2. Tomato is the most volatile week to week; potato is the calmest

| | Avg. abs. weekly change (last 52 wks, median market) | Weeks with a >25% move | CV of weekly price (last 52 wks) |
|---|---|---|---|
| Tomato | 16.6% | **20.8%** | 0.39 |
| Onion | 11.0% | 13.0% | **0.58** |
| Potato | 5.3% | 2.7% | 0.22 |

- Onion has the highest CV because of its large seasonal swing (finding 1). Tomato moves the
  most from one week to the next.
- The largest 4-week surge in the data is **Azadpur tomato: about 10× in the four weeks to
  3 Jul 2023**, reaching ₹6,531/quintal. This was the nationwide tomato price spike of
  mid-2023, and a similar jump (8.5×) happened in late June 2020.
- Practical implication: 1-week-ahead tomato forecasts will have wide uncertainty bands, and
  potato should be the easiest commodity to beat the baseline on.

## 3. Markets in the Nashik onion belt move as one; potato markets barely move together

Median correlation of weekly % price changes between pairs of markets:

- Onion overall: **r = 0.67**. Within the 7 Nashik-district markets it's **r = 0.80**; Nashik
  vs Bengaluru is 0.56.
- Tomato: 0.60.
- Potato: only **0.25** (Agra, Delhi and Kolkata draw on different supply chains).

Implications for Phase 4:
- One global onion model with market as a feature should work well; the Nashik markets are
  close to a single price signal.
- Potato markets need their own lags and dynamics.
- "Best mandi" comparisons inside the Nashik belt will usually show small differences.

## 4. Above-normal rain in the Nashik belt is followed by higher onion prices 3–5 weeks later

We correlated *rainfall over 4 weeks minus the 1991–2020 normal* (within about 55 km of the
mandi) with the *4-week price change* that follows, at lags of 0–12 weeks:

- All **7 Nashik-belt onion markets** peak at a **4-week lag, r = 0.22–0.30** (n ≈ 400 weeks
  each; |r| > 0.10 is significant at about 95%).
- Part of this is seasonal, since big rain anomalies and the seasonal price climb both happen
  in the monsoon. After removing each week-of-year's normal price change, **r = 0.11–0.21**
  remains, and it's strongest in June–October.
- Across all series, 64 of 221 (series, lag) pairs are significant, against about 11 expected
  by chance. These are almost all onion pairs.
- **There's no comparable effect for tomato, potato, Bengaluru or Mandsaur** (|r| < 0.15 at
  every lag).

This is a correlation, not proof of cause. It is consistent with excess rain damaging the
standing kharif crop and stored onion. Phase 4 should include rainfall-deviation lags of 3–5
weeks as features for onion, and the "why" panel can cite them when they matter. For
terminal markets (Azadpur, Kolkata, Bengaluru), local rain isn't where supply comes from, so
no effect is expected there.

## 5. Data quality: 6.5% of weeks are gaps, concentrated in two series

- **447 of 6,923 market-weeks** have no report. The 2-week carry-forward fills 190 of them,
  leaving 257 unfilled.
- **Madanapalle tomato** accounts for 167 unfilled weeks. It has a **120-week hole between
  2019 and 2022**, and reliable data only from 2023. Phase 4 should train on it from 2023 only.
- **Bengaluru onion** has a 35-week hole during the 2025 rename from Bangalore to Bengaluru.
- The outlier rule flags 95 reports (0.2%). Most are **Mandsaur** reports with a modal price
  of ₹100, which look like placeholders. Some slip through when the trailing median is itself
  low, which inflates Mandsaur's apparent volatility (27.7% average weekly change, against
  about 11% for other onion markets). Treat Mandsaur's volatility numbers with caution; a
  stricter, market-specific floor is a candidate fix.

## 6. Backtest: LightGBM beats "same as last week" only for onion, and its bands are too narrow

Walk-forward backtest over the 52 weeks to 16 Nov 2026 (full table in `docs/Backtest.md`).
All four models are scored on the same 834 points per horizon.

- **PRD test passed, but it's a weak test.** MASE (vs seasonal naive) at 1 week is 0.14 for
  onion, 0.39 for tomato and 0.07 for potato, all well below 1. But "same week last year" was
  a poor guide this year: potato crashed to ~₹500/quintal at Agra (vs ~₹1,100 a year earlier)
  and onion tripled from Sep 2026. So seasonal naive scored 43–85% MAPE.
- **Naive ("same as last week") is the real benchmark.** LightGBM's MAE vs naive:
  | | 1 wk | 2 wks | 3 wks | 4 wks |
  |---|---|---|---|---|
  | Onion | **0.93** | 0.99 | **0.90** | **0.82** |
  | Tomato | 1.02 | 1.05 | 1.01 | 1.07 |
  | Potato | 0.98 | 1.02 | 1.04 | 1.03 |

  LightGBM adds real value for onion, cutting 4-week error by 18% (MAPE 19.2% vs 23.2%).
  That fits Findings 1 and 4: onion has strong seasonality and a rainfall signal. For tomato
  and potato it ties naive at best; week-to-week moves there look close to a random walk.
- **ETS reduces to naive.** It ties naive everywhere (0.99–1.02). With weekly data, AutoETS
  can't fit a 52-week season and picks level/trend models, but its 80% bands are well
  calibrated (82–90% coverage).
- **LightGBM's P10–P90 bands are too narrow:** 52–70% of actuals fall inside, against the 80%
  target. Quantile trees trained on calm periods under-predict tail risk. This needs fixing
  before forecasts are published (Phase 5).
- **Cost:** the full backtest took 9.2 minutes on a 6-core laptop: LightGBM 1.7 min for 1,872
  fits, ETS 7.5 min.

### 6a. Calibration fix and model choice (fitted on the year before the test window)

Re-run with a second, earlier window (52 weeks to 17 Nov 2025) used only to fit the band
calibration and the model choice, so the test year stays untouched (`pipeline/calibrate.py`).

- **Conformal calibration fixes the bands.** Split conformal quantile regression in log space,
  one offset per commodity × horizon, widened LightGBM's bands by ×1.02–1.23. Test-year coverage
  went from 52–70% to **75–88%** (80% overall at 1 week, 84% at 2–4 weeks). P50 is unchanged.
  Potato is still slightly under (75–79%); its test year was more turbulent than the year
  before.
- **Which model wins isn't stable from year to year.** In the selection year LightGBM beat
  naive for potato (0.95) but not onion (1.05) or tomato (1.01). The rule therefore chose
  ETS for onion and LightGBM for potato, the reverse of what the test year rewarded. Following
  that pre-registered choice in the test year gives naive-level accuracy for every commodity,
  with calibrated bands. We report this as is and don't override the rule using the test year.
- **What gets published (Phase 5):** the same rule applied to the *most recent* 52 weeks, i.e.
  the test year above. That gives **LightGBM (calibrated) for onion, ETS for tomato and potato**.
  Phase 5 must re-fit the offsets and the choice on that latest year. The values stored in
  `model_runs.params` (`lightgbm_cal`: `calibration.offsets`, `selection`) are the ones from
  the selection window, which the backtest needs.
- **Honest summary for users:** over 1–4 weeks, nothing we tried reliably beats "same as last
  week" by much. The value is in calibrated ranges and in the onion seasonality and rain signal
  when it holds. A simple average of LightGBM and ETS is a candidate for a steadier choice later.
- **Cost:** 26.8 min for both windows on 6 worker processes. 12 workers ran out of Windows
  virtual memory during ETS, so the default is now half the logical CPUs.

### 6b. Averaging LightGBM and ETS is the steadiest choice

The ensemble is the geometric mean of LightGBM's and ETS's P10/P50/P90, with its own conformal
band calibration fitted on the selection year (`calibrate.ensemble`).

- **It beat naive in both years, for every commodity.** This is the one candidate that does.
  | MAE vs naive | Selection year (avg h1–4) | Test year h1 / h2 / h3 / h4 |
  |---|---|---|
  | Onion | 0.96 | 0.94 / 0.94 / 0.91 / 0.83 |
  | Tomato | 0.96 | 1.01 / 1.01 / 0.97 / 1.01 |
  | Potato | 0.91 | 0.96 / 0.97 / 0.98 / 0.97 |
  Tomato is still only level with naive in the test year. LightGBM alone flipped between
  winning and losing from one year to the next (6a).
- **Best overall MAPE at every horizon** in the test year: 11.8 / 16.6 / 20.4 / 23.2% against
  naive's 12.2 / 17.1 / 21.9 / 25.7%.
- **Bands stay calibrated: 80–83% overall** (71–86% by commodity and horizon). It needed much
  less widening than LightGBM (×0.97–1.05), because ETS's bands are already wide. Potato at
  4 weeks is the weak spot (71%).
- **Caveat:** the ensemble was added after the test year had been seen once (6a). It also wins
  in the untouched selection year, and a rule of "lowest MAE vs naive in the selection year"
  would have picked it for all three commodities. So it isn't a test-year pick, but it is a
  second look.
