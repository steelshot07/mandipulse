# Architecture — MandiPulse

## 1. High-level flow

```
 data.gov.in API ─┬─ backfill (one-time) ─┐
                  └─ daily pull ─────────┼─► [Ingestion jobs] ─► raw tables (Postgres)
 IMD rainfall ───────────────────────────┘                              │
                                                 ▼
                                   [SQL cleaning views]  ← dedupe, outliers, weekly agg
                                                 │
                                                 ▼
                                   [Feature builder] ─► features table
                                                 │
                         weekly ─────────────────▼
                                   [Train + Predict] ─► forecasts table (versioned)
                                                 │
                         weekly ─────────────────▼
                                   [Evaluate] ─► forecast_accuracy table
                                                 │
                                                 ▼
                                         [FastAPI backend]
                                          │            │
                                          ▼            ▼
                                 [React dashboard]  [Telegram bot]
```

Scheduled jobs:
| Job | Schedule (IST) | What it does |
|---|---|---|
| `ingest_daily` | Daily 20:00 | Pull latest mandi prices, upsert raw rows, log run |
| `ingest_rainfall` | Weekly Mon 06:00 | Re-read last 21 days of IMD real-time rainfall per mandi (GitHub Actions, `rainfall.yml`) |
| `weekly_forecast` | Weekly Mon 07:00 | Retrain LightGBM + ETS, write the week's forecasts (insert-only), then score matured forecasts (GitHub Actions, `weekly.yml` → `pipeline.run_weekly`) |
| `backtest` | Monthly, 2nd 02:00 | Two-window walk-forward backtest; its latest points feed the weekly band calibration (`backtest.yml`) |
| `watchdog` | Daily 09:00 | Read-only health check; the run fails (GitHub emails the owner) if a job missed its window (daily ingestion: 30 h; weekly jobs: 8 days), its latest run failed or is stuck, or a series is stale (`watchdog.yml` → `ingestion.watchdog`) |
| `send_alerts` | Weekly Mon 08:00 | Telegram digests + threshold alerts |

Failure alerts: GitHub emails the owner when a scheduled workflow fails; a CloudWatch alarm emails (SNS) when the ingestion Lambda errors; the daily watchdog catches a job that silently stopped running.

Jobs call Python entry points directly; they don't go through the API. `ingest_daily` runs as an **AWS Lambda in ap-south-1 (Mumbai)** triggered by EventBridge Scheduler, because data.gov.in only accepts Indian IPs (docs/Challenges.md #1). Infra: `infra/aws/ingest-stack.yaml`; code deploys from GitHub Actions via OIDC after CI passes. Jobs that don't call data.gov.in run on GitHub Actions cron (free).

## 2. Tech stack

| Layer | Choice | Why |
|---|---|---|
| Language | Python 3.11 | ML + backend in one language |
| API | FastAPI + Pydantic v2 | Already familiar, typed, auto docs |
| DB | PostgreSQL (Supabase or Neon free tier) | SQL views for analytics, free hosting |
| ORM / migrations | SQLAlchemy 2.0 + Alembic | Standard, versioned schema |
| Data | pandas, numpy | Cleaning, features |
| Rainfall | numpy, scipy (netCDF) | IMD gridded data → ~55 km box around each mandi |
| Models | statsforecast 2.x (ETS baseline), LightGBM 4.x (main, quantile) | Fast on CPU, strong on tabular lags, gives P10/P50/P90 |
| Explainability | Exact TreeSHAP from LightGBM's own `pred_contrib` (no `shap` package) | "Why" panel |
| Scheduling | GitHub Actions cron | Free, logs visible |
| Bot | python-telegram-bot | Simple alerts |
| Frontend | React + Vite + TypeScript + Tailwind | Fast, typed |
| Charts | Recharts | Simple React charts |
| Data fetching | TanStack Query | Caching, loading states |
| Routing | React Router 7 (paths only; commodity + market live in query params) | Shareable URLs, back button. Vercel rewrites every path to `index.html` (`frontend/vercel.json`) so deep links and refreshes work |
| Fonts | Self-hosted via `@fontsource-variable/inter` and `@fontsource-variable/plus-jakarta-sans` | No third-party font requests; works with a strict CSP |
| Hosting | Render (API, `render.yaml`), Vercel (frontend, root `frontend`) | Free tiers. The API installs only core deps; forecasting libs are the `pipeline` extra used by the GitHub jobs |
| Testing | pytest, Vitest | Backend + frontend |
| Lint/format | ruff, black, mypy; ESLint, Prettier | Consistent code |

## 3. Data model (core tables)

```
markets            (id, slug UNIQUE, market_name, state, district, lat, lon,
                    census_district)              -- synced from app/core/markets.py
commodities        (id, slug UNIQUE, name, unit)  -- unit = ₹/quintal
raw_prices         (id, source, market_id, commodity_id, variety, grade,
                    arrival_date, min_price, max_price, modal_price,
                    arrivals_tonnes NULL, source_market_name, ingested_at,
                    UNIQUE(source, market_id, commodity_id, variety, grade,
                           arrival_date, min_price, max_price, modal_price))
rainfall_daily     (market_id, date, rain_mm NULL, source, ingested_at)  -- PK(market_id, date)
rainfall_normals   (market_id, month_day, normal_mm)  -- 1991-2020 normal; month_day = 1231, 229…
ingestion_runs     (id, job, started_at, finished_at, status, rows_fetched,
                    rows_inserted, rows_quarantined, error)
quarantine_rows    (id, ingestion_run_id NULL, source, payload JSONB, reason, created_at)
model_runs         (id, trained_at, kind, model_type, params JSONB, train_end_week,
                    backtest_metrics JSONB, duration_seconds)
backtest_forecasts (id, model_run_id, market_id, commodity_id, origin_week, target_week,
                    horizon, p10 NULL, p50, p90 NULL, actual)
forecasts          (id, model_run_id, market_id, commodity_id, made_on_week,
                    target_week, horizon, current_price, p10, p50, p90, signal,
                    drivers JSONB, created_at)  UNIQUE (market, commodity, made_on_week, horizon)
forecast_accuracy  (forecast_id, actual_price, abs_pct_error, naive_price,
                    seasonal_naive_price, evaluated_at)
subscriptions      (id, telegram_chat_id, commodity_id, market_id, created_at)
```

Notes on `raw_prices`:
- One row per **distinct report**. Since 2024 the source sometimes publishes 2+ reports with
  different prices for the same market/variety/grade/day (separate lots or revisions), so
  the prices are part of the unique key. `v_prices_weekly` takes the median, so this is safe.
- Identical reports (e.g. the same row under an old and a new market name during a rename)
  are stored once. `source_market_name` keeps the name as published.
- Row Level Security is enabled with no policies on every table (Rules.md §6).

Notes on rainfall:
- IMD 0.25° gridded daily rainfall, averaged over the cells within ±0.5° (~55 km) of each mandi
  (decided 2026-11-27 instead of district polygons: no shapefiles/geopandas, and new districts
  like Annamayya don't match Census 2011 boundaries). Mandi coordinates are in `app/core/markets.py`.
- Final data comes in yearly netCDF files (published the following year); the current year comes
  from IMD's real-time feed. Final values replace real-time ones, never the other way round.
- Terminal markets (Azadpur, Kolkata, Bengaluru) are supplied from far away, so local rain is a
  weak driver there.

Views (created in Alembic migration `0002`, so they're versioned with the schema):
- `v_prices_clean` (materialized): every report plus `is_outlier` / `outlier_reason`. Outlier =
  modal outside [min, max], or > 5× / < ⅕ the median modal of the same series over the previous
  28 days (needs ≥ 5 reports).
- `v_prices_weekly` (materialized): one row per series per ISO week (Monday) from first to last
  report. `modal_price` = median of the week's non-outlier daily modal prices (all varieties);
  gaps are explicit rows (`is_gap`); `modal_price_filled` carries the last value forward for gaps
  of ≤ 2 weeks, longer gaps stay NULL. Both refresh after every price ingestion run.
- `v_volatility`: rolling 4-week std/mean, 1-week and 4-week % change.
- `v_seasonality`: month × year average and index vs that year's average.
- `v_rainfall_weekly`: weekly rain, normal and deviation per mandi.
- Supabase's public API roles are revoked on all views (materialized views can't use RLS).

## 4. API endpoints (v1)

```
GET  /health
GET  /meta/commodities
GET  /meta/markets?commodity=onion
GET  /meta/districts                      # best-mandi starting points (app/core/transport.py)
GET  /prices?commodity=onion&market=lasalgaon&freq=weekly&from=2024-01-01
GET  /forecast?commodity=onion&market=lasalgaon
GET  /forecast/best-mandi?commodity=onion&district=nashik&horizon=1&cost_per_km=0.4
GET  /analytics/volatility?commodity=onion
GET  /analytics/seasonality?commodity=onion&market=lasalgaon
GET  /analytics/rainfall-impact?commodity=onion&market=lasalgaon
GET  /accuracy?commodity=onion&horizon=1&market=lasalgaon   # live + backtest scores for the
     # published model and both baselines; live date range and week count; points only with a market
GET  /status/ingestion
GET  /export/weekly.csv?commodity=onion&market=lasalgaon
```

## 5. Folder structure

```
mandipulse/
├── docs/
│   ├── PRD.md
│   ├── Architecture.md
│   ├── Rules.md
│   ├── Phases.md
│   ├── Design.md
│   └── Memory.md            # created once coding starts
├── backend/
│   ├── app/
│   │   ├── main.py          # FastAPI app factory
│   │   ├── core/            # config.py, logging.py
│   │   ├── db/              # session.py, models.py
│   │   ├── schemas/         # Pydantic response models
│   │   ├── api/routes/      # prices.py, forecast.py, analytics.py, accuracy.py, status.py, meta.py
│   │   └── services/        # query logic used by routes
│   ├── ingestion/
│   │   ├── datagov_client.py    # HTTP client (UA, retries, pagination)
│   │   ├── records.py           # per-row Pydantic validation
│   │   ├── loader.py            # shared: match aliases, validate, quarantine, insert, log run
│   │   ├── backfill.py          # CLI: one-time historical load (since 2019-01-01)
│   │   ├── run_daily.py         # CLI: daily job, re-reads the last 10 days
│   │   └── imd_rainfall.py
│   ├── pipeline/
│   │   ├── features.py
│   │   ├── baselines.py
│   │   ├── train.py
│   │   ├── predict.py
│   │   ├── evaluate.py
│   │   └── run_weekly.py    # entry point
│   ├── bot/
│   │   └── telegram_bot.py
│   ├── alembic/
│   ├── tests/
│   └── pyproject.toml
├── sql/
│   └── views/
├── notebooks/               # EDA only (eda.py, `# %%` cells); never imported by app code
├── frontend/
│   ├── src/
│   │   ├── pages/           # Home, Explorer, Forecast, Analytics, Accuracy, Status, More
│   │   ├── components/      # Layout, ui (cards, states, badges), forecast, charts (lazy Recharts)
│   │   ├── api/             # types.ts (mirrors Pydantic), client.ts (fetch + ApiError), queries.ts
│   │   └── lib/             # format.ts (₹, %, dates), series.ts (chart data), selection.ts (URL)
│   ├── vercel.json          # SPA rewrite: every path -> index.html
│   └── package.json
├── .github/workflows/       # ci.yml, deploy-ingest.yml, rainfall.yml, weekly.yml, backtest.yml, watchdog.yml
├── .env.example
└── README.md
```

## 6. Forecasting design

- **Target:** weekly modal price (₹/quintal) per market × commodity.
- **Validation:** walk-forward (expanding window), never random split. Backtest over the last 52 weeks.
- **Baselines:** naive (last week), seasonal naive (same week last year), ETS from statsforecast (AutoETS on log price, refitted at every origin; non-seasonal in practice because ETS doesn't fit seasons > 24 periods).
- **Main model:** one global LightGBM per commodity across markets, quantile objective at 0.1 / 0.5 / 0.9, one model per horizon (direct strategy).
- **Features:** price lags (1–8, 52 weeks), rolling mean/std, arrivals lags (not in the data.gov.in source; skipped unless another source is added), rainfall deviation lags (2–8 weeks), week-of-year, festival flags (Diwali, etc.), market ID as category.
- **Leakage guard:** every feature for target week *t + h* must use only data available at the end of week *t*.
- **Published forecast (decided 2026-11-30):** the equal-weight average of LightGBM and ETS (geometric mean of P10/P50/P90), the only option that beat naive in both backtest years for all three commodities (Findings #6b). The band is widened per commodity × horizon with split conformal offsets (log space) fitted on the newest stored backtest points; the monthly backtest keeps them current.
- **Drivers:** LightGBM P50 TreeSHAP contributions, grouped into 8 readable themes (recent trend, volatility, a year ago, time of year, Diwali, rainfall, mandi vs others, all-mandi trend); top 3 stored per forecast as % effect.
- **Signal:** Rising if P50 > current × 1.10, Falling if < current × 0.90, else Stable.
- **Evaluation:** a target week is scored one week after it ends (late reports); gap weeks are never scored. Each score row keeps the naive and seasonal-naive predictions so live MASE/vs-naive use the same points.
- **Best mandi:** forecast P50 minus transport cost; distance = straight line from the district HQ × 1.3; default ₹0.40/quintal/km (user-adjustable 0–5 via `cost_per_km`); mandis within 400 km (`app/core/transport.py`).
- **Target:** y = log(price at t+h ÷ price at t); predictions × price at t give ₹/quintal. One model per commodity × horizon × quantile, with market as a categorical feature.
- **Metrics:** MAPE; MASE = MAE ÷ seasonal-naive MAE on the same backtest points; "vs naive" = MAE ÷ naive MAE (the tougher baseline); P10–P90 coverage. Results: `docs/Backtest.md`, interpretation in `docs/Findings.md` #6.
- **Storage:** `model_runs` (one row per model per run, metrics JSON) and `backtest_forecasts` (every backtest point + actual). Features are built in memory each run (no `features_weekly` table).

## 6a. Price data source (data.gov.in)

Verified by probing on 2026-11-26.

- **Resource:** "Variety-wise Daily Market Prices Data of Commodity", id `35985678-0d79-46b4-9ed6-6f13308a1d24` (Directorate of Marketing & Inspection). ~83M rows, daily from 2002, updated daily. Used for both the one-time backfill and the daily pull.
- **Fields:** `State, District, Market, Commodity, Commodity_Code, Variety, Grade, Arrival_Date (dd/mm/yyyy), Min_Price, Max_Price, Modal_Price`. Prices in ₹/quintal. No arrivals quantity.
- **Filters:** `filters[State|District|Commodity|Arrival_Date]` (exact match), `sort[Arrival_Date]=asc|desc`, `offset`, `limit`.
- **Quirks:**
  - Market names drift over time and may have trailing spaces (`Lasalgaon` → `Lasalgaon APMC` → `APMC Lasalgaon `). Each v1 market is defined once in config with all its aliases; ingestion maps aliases → `market_id`. Unmapped names in v1 districts are logged for review.
  - Districts get reassigned (Madanapalle moved from Chittoor to Annamayya in Nov 2025), so series are keyed on market, not district.
  - Variety and grade labels change (`Other` → `Red`/`Unhali`; `FAQ` → `Local`). Several varieties per market per day are common.
  - Old rows return prices/codes as strings, new rows as numbers: parse and validate per row.
  - Some dates are missing (e.g. festival closures).
  - The API returns 502 for Python's default `User-Agent`; always send a custom one. Rate limited (429) — the client backs off. The public sample key returns only 10 rows/call; a personal key is required.

## 7. Environments & config

- All config via environment variables loaded in `core/config.py` (pydantic-settings).
- `.env.example` lists: `DATABASE_URL`, `DATAGOV_API_KEY`, `TELEGRAM_BOT_TOKEN`, `ALLOWED_ORIGINS`, `ENV`.
- Secrets live in GitHub Actions secrets / Render / Vercel env settings, never in the repo.
- Frontend: `VITE_API_URL` = the public API base URL (not a secret; everything in the bundle is public). In development Vite proxies `/api` to `localhost:8000`. `.claude/launch.json` starts both (`api`, `web`).
