# Memory

Running log of decisions, gotchas and project state. Update at the end of every session (Rules.md).

## Current state (2026-11-30)
- **Phase 0 (setup) — done.**
- **Phase 1 (schema + backfill) — done.** 44,404 daily price reports from 2019-01-01 for 17
  market × commodity series. CI ran the database test (33 passed).
- **Phase 2 (daily ingestion) — done 2026-11-30.** Scheduled Lambda runs succeeded on 27, 28
  and 29 Nov at 20:00 IST (ingestion_runs 13, 15, 16).
  - `python -m ingestion.run_daily` re-reads the last 10 days. Verified against Supabase:
    re-runs insert 0, and a failed run is marked `failed` with the error and exits 1.
  - `GET /status/ingestion` returns the last 14 runs and per-series freshness.
  - `ingest.yml` runs at 20:00 IST. It needs repo secrets `DATABASE_URL` and
    `DATAGOV_API_KEY`.
  - **Moved to AWS Lambda in ap-south-1** because GitHub Actions can't reach data.gov.in
    (geo-block, Challenges.md #1). Stack: `infra/aws/ingest-stack.yaml`, deployed by the user
    with `infra/aws/deploy_stack.ps1`. Code ships via `deploy-ingest.yml` (OIDC) after CI.
    The GitHub cron `ingest.yml` is removed.
  - Stack deployed 2026-11-27 with the `mandipulse` CLI profile (IAM user `mandipulse-admin`;
    deactivate its key when not changing the stack). The first Lambda run from Mumbai succeeded:
    26 rows inserted in 30 s.
  - GitHub OIDC deploy verified 2026-11-27: `Deploy ingestion` ships code after CI on main.
- **Phase 3 (cleaning + analytics) — done 2026-11-27.**
  - Migration `0002` adds materialized `v_prices_clean` (outlier flags) and `v_prices_weekly`
    (full week calendar, gaps, ≤ 2-week fill). Both refresh after every price run (~9 s).
    Also adds `v_volatility`, `v_seasonality`, `v_rainfall_weekly`, `rainfall_daily` and
    `rainfall_normals`.
  - Rainfall: 46k rows (16 mandis, 2019 → yesterday) + 1991–2020 normals. Weekly GitHub job
    `rainfall.yml` (Mon 06:00 IST) hasn't run on GitHub yet.
  - API: `/meta/commodities`, `/meta/markets`, `/prices`, `/analytics/{volatility,seasonality,rainfall-impact}`.
  - Findings in `docs/Findings.md`.
- **Phase 4 (baselines + model + backtest) — done 2026-11-28.**
  - `pipeline/{data,features,baselines,train,metrics,backtest}.py`. Leakage test scrambles
    the future; checked that it catches a planted leak.
  - Backtest run saved as model_runs 1–4 (lightgbm, ets, seasonal_naive, naive), 13,320 points.
  - Result: LightGBM beats naive only for onion (4-week MAE -18%). Tomato and potato tie or
    lose slightly. LightGBM bands are under-covered (52–70% vs 80%); ETS is calibrated.
    See Findings #6.
- **Pre-Phase-5 fix — done 2026-11-28.** `pipeline/calibrate.py`: conformal (CQR, log space)
  band offsets and the per-commodity model choice, both fitted on a selection window (the
  52 weeks before the test window). Test coverage is now 75–88%. The choice from the selection
  year (ETS onion, LightGBM potato) was the reverse of the test-year winners (Findings #6a).
  model_runs 5–9 (lightgbm, lightgbm_cal, ets, seasonal_naive, naive).
- **Ensemble tried 2026-11-28** (geometric mean of LightGBM + ETS, own conformal calibration):
  it beats naive in both years for all 3 commodities, with the best overall MAPE and 80–83%
  coverage (Findings #6b). model_runs 10–15.
- **Phase 5 (forecast pipeline + API) — done 2026-11-30.**
  - Migration `0004` (`forecasts` insert-only with `uq_forecast`, `forecast_accuracy` with
    naive/seasonal-naive prices). Applied to Supabase by hand.
  - `pipeline/predict.py` (calibrated LightGBM+ETS average, signal, drivers), `evaluate.py`,
    `run_weekly.py` (logs job `weekly_forecast` in ingestion_runs). ~30 s locally.
  - Workflows: `weekly.yml` (Mon 07:00 IST), `backtest.yml` (monthly, 2nd 02:00 IST).
  - API: `/forecast`, `/forecast/best-mandi`, `/accuracy`. 503 code `unavailable` when prices
    are stale or no forecast exists.
  - Verified: GitHub `Weekly forecast` run 46412718015 wrote 68 forecasts (17 series × 4
    horizons, made on 2026-11-23) in 23 s. A second run added 0 rows (ingestion_runs 18, 19).
  - First scores land Mon 14 Dec: the 1-week forecasts made from week 23 Nov target week
    30 Nov, which settles one full week later (corrected 2026-12-02; was noted as 7 Dec).
- **Phase 6 (frontend dashboard) — done 2026-12-02.**
  - Pages: Home (overview), Explorer (compare up to 4 mandis, weekly/daily, ledger), Forecast
    (week table, chart + "same week last year" toggle, drivers per week, best mandi with
    district/horizon/cost controls), Analytics (heatmap, rain-lag chart, findings, volatility),
    Status, More (mobile tab), 404. Accuracy page is Phase 7.
  - Backend: added `GET /meta/districts` for the best-mandi picker.
  - Recharts loads lazily (charts chunk ~131 KB gz); main bundle ~97 KB gz.
  - Dark mode follows the device (`prefers-color-scheme`); tokens are CSS variables in
    `src/index.css`, exposed to Tailwind via `@theme inline`.
  - Vitest: 27 tests (formatters, API client, chart data shaping, URL selection).
  - Lighthouse mobile (production build + local API): Home 85 twice, Forecast 95,
    accessibility 100, CLS ~0. Home LCP (3.8 s) is held back by ~0.8 s per API call from the
    local API to Supabase; re-measure once deployed (Phase 9).
  - Fixes from Lighthouse: reserved card heights on Home (CLS 0.505 -> 0) and a static header
    in `index.html` that React replaces.
  - The outlook sentence takes its direction from the API's `signal`, not the rounded % (a
    -10.0% that is "falling" by the exact numbers read "stay about the same").
- **Phase 7 (Accuracy page + monitoring) — built 2026-12-02; one check waits on time.**
  - `/accuracy` now returns `model` and `live` = {weeks, first_week, last_week, models} with
    live scores for the published model and both baselines on the same scored forecasts.
  - Accuracy page (`/accuracy`, in the rail and as the 4th mobile tab): commodity-wide
    scorecard for 1–4 weeks (MAPE or MASE, model vs "last week's price" vs "same week last
    year", in-range coverage; best value bold, compared at displayed precision), then a
    forecast-vs-actual replay for the selected mandi (backtest + live, live wins on overlap).
    Below 4 live weeks it shows backtest scores, labelled as backtest.
  - Monitoring: `ingestion/watchdog.py` + `watchdog.yml` (daily 09:00 IST). The SNS alarm for
    Lambda errors is deployed and confirmed by the user.
  - Stale banner checked: a series > 7 days old shows the banner (browser check with
    patched responses), and the watchdog reports it (DB test, CI).
  - Vitest 33 tests; backend 118 + DB tests in CI.
  - **Still open:** "≥ 4 weeks of live evaluated forecasts" can only be true after the
    Mon 4 Jan weekly run (1-week forecasts made from weeks 23 Nov – 14 Dec). Re-check then.
- **Deploy prep — 2026-12-03** (ahead of Phase 9, at the user's request):
  - Dependencies split: core (API, Lambda, watchdog) vs `.[pipeline]` (numpy, scipy, pandas,
    LightGBM, statsforecast) for the forecast/rainfall/backtest workflows; CI installs
    `.[dev,pipeline]`. Core-only install is 86 MB and runs the API (checked in a clean venv).
  - `render.yaml`: free web service, rootDir backend, `/health` check, uvicorn with
    `--proxy-headers --forwarded-allow-ips="*"`. Without it every visitor shares the Render
    proxy's IP and one rate-limit budget (reproduced locally with an untrusted proxy).
  - README "Deploy" section: Render Blueprint → Vercel (root `frontend`, `VITE_API_URL`) →
    set `ALLOWED_ORIGINS`. Optional UptimeRobot ping on Render `/health` every 10 min
    (user's plan; one always-on service uses ~744 of Render's ~750 free hours a month).
  - **Deployed 2026-12-04.** Site https://mandipulse-nine.vercel.app (Vercel, root
    `frontend`, `VITE_API_URL` set); API https://mandipulse-api.onrender.com (Render Blueprint,
    Singapore; Supabase is in Tokyo `ap-northeast-1`, Render has no Tokyo region).
    `ALLOWED_ORIGINS` = the Vercel URL. Checked: CORS header present, deep links return 200,
    all pages load at 375 px with live data and no console errors; API calls ~0.5 s.
  - **Live Lighthouse (mobile, 2 runs each, 2026-12-04):** Home 91/93, Forecast 98/91,
    Accuracy 92/92; accessibility, best practices, SEO 100; LCP 2.0–3.2 s, CLS ≤ 0.03.
    Fixed on the way: Accuracy CLS 0.126 (scorecard ~780 px on a phone, 420 reserved) and
    SEO 92 (no robots.txt, so the SPA rewrite served index.html there).
- **Next:** Phase 8 (Telegram alerts). Phase 9 leftovers: README
  screenshots/diagram, resume numbers after 4 live weeks (Mon 4 Jan).

## Decisions
- **Price source is data.gov.in, not CEDA.** CEDA only has monthly data. Resource
  `35985678-0d79-46b4-9ed6-6f13308a1d24` has daily history from 2002 (Architecture §6a).
  It has no arrivals quantity, so arrivals features are out for v1.
- **v1 markets** (`backend/app/core/markets.py`):
  - Onion (9): Lasalgaon, Lasalgaon (Niphad), Lasalgaon (Vinchur), Pimpalgaon Baswant,
    Pimpalgaon (Saykheda), Nashik, Manmad, Mandsaur, Bengaluru.
  - Tomato (5): Kolar, Chintamani, Madanapalle, Kalikiri, Azadpur.
  - Potato (3): Agra, Azadpur, Kolkata (Bara Bazar).
  - Dropped for short history: Indore (from Dec 2023) and Prayagraj (from Dec 2025).
  - The PRD target of ~10 markets per commodity isn't met for tomato/potato. Candidates if
    needed: Mulakalacheruvu (tomato), Bareilly and Farrukhabad (potato). Probe their name
    variants first.
- **Markets are matched by (state, normalised name) through an alias list**, not by
  district. The source renamed mandis from Nov 2025 (`Lasalgaon` → `Lasalgaon APMC` →
  `APMC Lasalgaon `) and moved some to new districts (Chittor → Annamayya, Kolar →
  Chikkaballapur, Bangalore → Bengaluru).
- **`raw_prices` keeps every distinct report.** Since 2024 the source has 2+ reports with
  different prices for the same market/variety/grade/day on 4–8% of days. The median modal
  gap is 1.3%. Prices are part of the unique key; `v_prices_weekly` must take the median.
  Identical reports (old/new name overlap) are stored once.
- **Backfill start: 2019-01-01.**
- **Packages approved 2026-11-28:** lightgbm, statsforecast (2.x no longer needs numba).
- **Model target is log(price_{t+h} / price_t)**, so one model covers markets at different
  price levels. LightGBM uses `num_threads=1` and parallelism comes from a process pool.
- **Backtest default is half the logical CPUs** (6 on this laptop). 12 processes ran out of
  Windows virtual memory ("paging file is too small") during ETS.
- **Published model = calibrated LightGBM+ETS average for all commodities** (user, 2026-11-30;
  Findings #6b). Offsets are re-fitted each week from the newest backtest's LightGBM + ETS points.
- **Drivers use LightGBM's `pred_contrib`** (exact TreeSHAP), not the `shap` package (user,
  2026-11-30). They explain the LightGBM half only; the API says so.
- **Best-mandi transport:** ₹0.40/quintal/km default, user-adjustable 0–5, straight line × 1.3,
  ≤ 400 km (user, 2026-11-30). District HQ coordinates in `app/core/transport.py`.
- **Monthly backtest refreshes calibration** instead of a weekly backtest (user, 2026-11-30).
- **Frontend packages approved 2026-12-01:** recharts, @tanstack/react-query, react-router
  (user chose it over a hand-made router), @fontsource-variable/inter and
  @fontsource-variable/plus-jakarta-sans (self-hosted fonts).
- **Routing:** pages are paths (`/forecast`, `/explore`, ...); commodity and market are always
  query params (`?commodity=onion&market=lasalgaon`), never path segments. `frontend/vercel.json`
  rewrites every path to `index.html` so refreshing a deep link doesn't 404.
- **Don't tune on the backtest window.** Any tuning or calibration uses earlier weeks, so the
  reported backtest stays honest.
- **Daily job re-reads 10 days, not 1.** Mandis report late. Re-reading costs one API page
  per query and is idempotent.
- **The cron never runs migrations.** Run `alembic upgrade head` by hand before merging
  schema changes.
- **Quarantine is deduplicated** on (source, reason, payload). A bad source row seen again in
  the 10-day window is counted in `rows_quarantined` but not stored twice.
- **`/status/ingestion` never shows the stored `error` text**, only the status. Errors can
  contain SQL or internals.
- **New packages approved 2026-11-27:** numpy, scipy, pandas (runtime). jupyter/matplotlib
  were *not* approved, so EDA is the plain script `notebooks/eda.py` (run from `backend/`).
- **Rainfall is tied to a ~55 km box (±0.5°) around each mandi**, not district polygons.
  Coordinates are in `MARKET_COORDS`.
- **Weekly price = median of all varieties' non-outlier daily modal prices** (not one main
  variety). Seasonal varieties like Unhali move it slightly, and that's real.
- **`/prices` returns 200 with `stale: true`** rather than 503 for series with no price in more
  than 7 days, because it serves history. Rules.md §5's 503 is meant for current-value
  endpoints (forecast); revisit if needed.
- **API access model:** public GETs are rate-limited per IP. Anything that writes, triggers
  a job or costs money needs `X-API-Key` (Rules.md §6).
- **RLS is enabled with no policies on every table**, so Supabase's public Data API can't
  reach them. The backend connects as owner.

## Gotchas
- The local AWS CLI default profile is `attendance-demo` (another project). It can't use
  CloudFormation; deploy with a separate admin profile.
- data.gov.in returns **502 for Python's default User-Agent**. Always send our UA.
- **data.gov.in only accepts connections from Indian IPs.** GitHub-hosted runners can't reach
  it (verified 2026-11-27 from ~20 countries). The daily job must run from India. See
  docs/Challenges.md #1.
- data.gov.in URLs contain the API key. Never log them; httpx/httpcore loggers are pinned to
  WARNING.
- Prices are strings in old rows and numbers in new ones. Names have trailing spaces.
- The last page of a query overshoots `since` and can include very old rows (Agra 2012–17
  with zero min/max). The loader checks the date **before** validating, so these aren't
  quarantined.
- `Mandsaur(F&V)` and `Indore(F&V)` are separate yards, not aliases. The backfill warns
  about `Mandsaur(F&V)` on every run; this is expected.
- Supabase direct connections are IPv6-only, so use the **session pooler** URL.
- TypeScript is pinned to ~6.0 because typescript-eslint doesn't support TS 7 yet.
- DB tests (`-m db`) run only against `TEST_DATABASE_URL` (the CI Postgres service). Never
  point them at Supabase: the test downgrades the schema.
- `INSERT … SELECT` with bind parameters needs explicit `CAST(:x AS type)` on psycopg 3.
  Otherwise Postgres fails with "inconsistent types deduced for parameter".
- "Today" is the IST date (`app.core.time.today_ist`). It uses a fixed +05:30 offset, so no
  tzdata package is needed on Windows.

- GitHub OIDC tokens now use an **ID-qualified subject**:
  `repo:steelshot07@67476656/mandipulse@1472258455:ref:refs/heads/main`. A trust policy that
  only matches `repo:owner/name:...` gives "Not authorized to perform
  sts:AssumeRoleWithWebIdentity". CloudTrail's `userIdentity.userName` shows the real subject.
- Stack updates that don't change secrets: `aws cloudformation deploy --profile mandipulse ...`
  without the NoEcho parameters keeps their previous values.

- **Postgres checks CHECK constraints before `ON CONFLICT DO NOTHING`.** A conflicting row with
  invalid values (e.g. P50 outside P10–P90) still raises `CheckViolation` instead of being
  skipped.
- **`select(Model)` on a Core `Connection` returns column rows, not ORM objects**, so
  `.scalars()` gives the first column (the id). Select the columns explicitly, or use a
  `Session`.
- Run the stack locally with `.claude/launch.json` (`api` = uvicorn from `backend/` so `.env`
  loads; `web` = Vite on 5173, proxying `/api` to 8000).
- Bash heredocs with JSX/TS content sometimes fail to parse here ("unexpected EOF"); write
  those files with the editor tools instead.
- On Windows, statsforecast `n_jobs > 1` can't spawn workers from a stdin script. Forecasting
  uses `n_jobs=1` (one cutoff, seconds).
- IMD: yearly final netCDF via POST `RF25=<year>` (empty body = not published); real-time
  daily raw float32 (129×135, row-major lat, lon) via POST `rain=ddmmyyyy`. -999 = missing.
- Supabase API roles (`anon`, `authenticated`) are revoked on all views. Materialized views
  can't use RLS, so check this for every new view.

## Data notes
- Lasalgaon (Vinchur) starts in May 2020. Madanapalle is sparse before 2023 (38 rows in
  2022, dense from 2023).
- Madanapalle tomato: 120-week gap 2019–2022; train from 2023 only.
- Mandsaur onion has many ₹100 placeholder reports. Its volatility is inflated.
- Bengaluru onion is thin in 2025 (255 rows) during the Bangalore → Bengaluru rename.
