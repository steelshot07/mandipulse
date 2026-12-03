# MandiPulse

Live mandi price intelligence and short-term (1–4 week) price forecasting for onion, tomato and potato in Indian mandis.

**Live:** https://mandipulse-nine.vercel.app · API: https://mandipulse-api.onrender.com (free tier: the first request after a quiet spell can take ~50 s)

> Work in progress. See `docs/` for the PRD, architecture, phases and design.

## Local setup

**Backend** (Python 3.11):

```bash
cd backend
py -3.11 -m venv .venv            # or: python3.11 -m venv .venv
.venv/Scripts/activate            # macOS/Linux: source .venv/bin/activate
pip install -e ".[dev,pipeline]"   # API-only: pip install .
cp ../.env.example .env           # then fill in DATABASE_URL
uvicorn app.main:app --reload
```

Check: `GET http://localhost:8000/health` → `{"status":"ok","db":"ok"}`

**Data** (needs `DATABASE_URL` and `DATAGOV_API_KEY` in `backend/.env`):

```bash
alembic upgrade head              # create/upgrade tables
python -m ingestion.backfill      # one-time history since 2019 (~2 min)
python -m ingestion.run_daily     # latest 10 days; idempotent
python -m ingestion.imd_rainfall backfill   # one-time: 1991-2020 normals + rainfall since 2019 (~1 GB, ~25 min)
python -m ingestion.imd_rainfall recent     # last 21 days (weekly on GitHub Actions)
python ../notebooks/eda.py        # print the numbers behind docs/Findings.md
python -m pipeline.backtest --report ../docs/Backtest.md   # 52-week walk-forward backtest (~10 min on 6 cores)
```

The daily job runs as an AWS Lambda in Mumbai at 20:00 IST, because data.gov.in only accepts
Indian IPs (see `docs/Challenges.md`). One-time setup: `.\infraws\deploy_stack.ps1`, then set
repo variable `AWS_DEPLOY_ROLE_ARN`. After that, code changes deploy automatically after CI
(`.github/workflows/deploy-ingest.yml`). Run status: `GET /status/ingestion`.

**Frontend** (Node 22):

```bash
cd frontend
npm install
npm run dev
```

## Deploy

The scheduled jobs already run in production (AWS Lambda for daily prices; GitHub Actions for
rainfall, the weekly forecast, the monthly backtest and the daily watchdog). The website and
API deploy separately:

**1. API on Render** (`render.yaml`, free plan)
1. Render → **New → Blueprint** → pick this repo. It reads `render.yaml`.
2. When asked, enter `DATABASE_URL` (the Supabase session-pooler URL) and, for now,
   `ALLOWED_ORIGINS=http://localhost:5173`. Pick the Render region nearest your Supabase
   project (the file defaults to Singapore).
3. Wait for the deploy, then open `https://<service>.onrender.com/health` →
   `{"status":"ok","db":"ok"}`.

The start command passes `--proxy-headers --forwarded-allow-ips="*"` so the rate limit sees each
visitor's real IP behind Render's proxy. Keep those flags if you change the command.

**2. Website on Vercel**
1. Vercel → **Add New → Project** → this repo. Set **Root Directory** to `frontend`
   (framework: Vite; build and output settings are detected).
2. Add the environment variable `VITE_API_URL=https://<service>.onrender.com` (no trailing
   slash). It is a public URL, not a secret.
3. Deploy. `frontend/vercel.json` sends every path to `index.html`, so links like `/accuracy`
   survive a refresh.

**3. Connect them**
- In Render, set `ALLOWED_ORIGINS` to the Vercel URL, e.g. `https://mandipulse.vercel.app`
  (comma-separate several; no trailing slash; `*` is refused in production). Render redeploys.
- Optional: an UptimeRobot HTTP monitor on the **Render** `/health` URL every 10 minutes keeps
  the free instance awake (it sleeps after 15 idle minutes) and alerts you if the API or
  database goes down.

**4. Check:** open the Vercel URL on a phone on mobile data; Overview, Forecast and Accuracy
should load with no errors.
