# Engineering challenges

Real problems hit while building MandiPulse: how each was found, diagnosed and resolved.
Written to be retold (e.g. in interviews): situation → diagnosis → decision → result.

---

## 1. The data source only accepts connections from India (2026-11-27)

**Situation.** The daily ingestion job (`ingestion/run_daily.py`) worked locally: two runs
against the production database, with idempotent re-runs and correct failure logging. It was
scheduled on GitHub Actions (`.github/workflows/ingest.yml`, 20:00 IST). The first run on
GitHub failed.

**Symptoms, in order.**
1. First run: `ValueError: DATAGOV_API_KEY is not set`. The repo secrets had been saved in
   the wrong place, so GitHub passed empty strings. Re-adding them as *repository secrets*
   fixed it.
2. Second run: the database connected fine, but every call to `api.data.gov.in` failed with
   `ConnectError` / `ConnectTimeout`. The client retried 4 times with exponential backoff
   (2 s, 4 s, 8 s), then the run was marked `failed` and the job exited 1.

**Diagnosis.**
- The same code and API key worked from my machine, so the code and credentials weren't the
  problem.
- These were *connection-level* errors with no HTTP response at all, which pointed to the
  network rather than rate limiting (that would be a 429) or auth (a 401/403).
- Hypothesis: the server only accepts traffic from Indian IPs, and GitHub-hosted runners are
  in US/EU data centres.
- Test: I checked TCP reachability of `api.data.gov.in:443` from ~20 servers worldwide using a
  public multi-location network checker. **Only the Indian node connected (≈60 ms).** Nodes
  in Germany, Switzerland, Austria, Israel, Serbia and Slovenia got *connection refused*, and
  nodes in the US, Brazil, Poland and Bulgaria got *no route to host*. This confirmed a
  geo-restriction.

**Why it matters.** This is an infrastructure constraint, not a bug: no retry or config change
can fix it. The scheduled job has to run from a machine with an Indian IP.

**What went right.** The failure-handling design was proven in production. The run was
recorded as `failed` in `ingestion_runs`, no partial or corrupt data was written, the job
exited non-zero so GitHub flagged it, and the API key never appeared in the logs.

**Options considered.**
| Option | Pros | Cons |
|---|---|---|
| Serverless job in an Indian cloud region (AWS Lambda `ap-south-1` / GCP Cloud Run `asia-south1`) | Always on, free tier, no server to manage | Needs a cloud account and a deploy setup |
| Windows Task Scheduler on my PC | Zero cost, no new accounts | Only runs while the PC is on (the lookback window fills gaps) |
| Self-hosted GitHub runner on my PC | Keeps the Actions history | PC must be on; risky on a public repo (forked PRs could run code on it) |
| Free VM in India (e.g. Oracle Cloud, Mumbai) | Always on, free | I'd have to maintain a server |

**Decision.** Run the job as an **AWS Lambda in `ap-south-1` (Mumbai)**, triggered daily at
20:00 IST by **EventBridge Scheduler**.
- *Why Lambda over the alternatives:* it doesn't depend on my PC being on, there's no server to
  patch, and ~30 one-minute runs a month fit the always-free tier. It also needs no container
  image, unlike Cloud Run.
- *Infrastructure as code:* one CloudFormation template (`infra/aws/ingest-stack.yaml`) holds
  the function, schedule, IAM roles, 30-day log retention and an optional failure alarm (CloudWatch → email).
- *Deployment:* GitHub Actions still builds and ships the code, but only after CI passes on
  `main`. It signs in to AWS with **OIDC** (short-lived tokens, a role locked to this repo's
  main branch), so no AWS access keys are stored in GitHub. Building and deploying doesn't
  call data.gov.in, so the geo-block doesn't affect it.
- *What didn't change:* the ingestion code. The same `run_cli` path runs behind a thin Lambda
  handler, which raises on failure so Lambda and the alarm see it.

**Result.** The first invocation from Mumbai (2026-11-27) **reached data.gov.in and
succeeded**:
- 21,349 rows fetched, 26 new rows inserted (prices published since the backfill), 1 known-bad
  row quarantined.
- 30 s run time and 129 MB peak memory. That's about 30 × 30 s × 0.5 GB ≈ 450 GB-s a month,
  roughly 0.1% of Lambda's always-free 400,000 GB-s.
- Logged as `success` in `ingestion_runs`. The schedule is live at 20:00 `Asia/Kolkata`.
- The GitHub → AWS deploy (OIDC) first failed: GitHub now sends an ID-qualified token
  subject (`repo:owner@id/name@id:...`) that the role's trust policy didn't match. I found the
  real subject in CloudTrail, accepted both forms (main branch only), and the next deploy passed.
- The schedule then ran on its own for **3 consecutive nights**: 27, 28 and 29 Nov 2026 at 20:00
  IST, inserting 0, 22 and 25 new rows (0 on the first night because the manual run that morning
  had already loaded that day's prices).

**Takeaways.**
- Check *where* a job runs, not just *whether* the code works. Government and regional APIs
  are often geo-restricted.
- Tell failures apart by layer: no response at all (network) vs 4xx (auth or limits) vs 5xx
  (server).
- Test hypotheses cheaply. A multi-location reachability check gave a clear answer in
  seconds, before I changed any infrastructure.
- Designing for failure from day one (run logging, idempotent writes, non-zero exits) made
  this a non-event for data integrity.

---

## 2. The model looked good until I tested it honestly (2026-11-28 → 30)

**Situation.** The PRD's success test was "beat seasonal naive (same week last year), MASE < 1,
on 2 of 3 commodities at 1 week". The first 52-week walk-forward backtest passed easily: MASE
0.14 (onion), 0.39 (tomato), 0.07 (potato). It would have been easy to stop there.

**What the easy test hid.**
- **The baseline was weak.** That year potato crashed to about ₹500/quintal (vs ₹1,100 a year
  earlier) and onion tripled from September, so "same week last year" was 43–85% off. The
  honest benchmark is "same as last week" (naive). Against it, LightGBM won only for onion
  (4-week error −18%). Tomato and potato tied or lost slightly (MAE ratio 0.98–1.07).
- **The uncertainty was wrong.** LightGBM's P10–P90 ranges should contain about 80% of actual
  prices, but contained only **52–70%**. A user would have trusted ranges that were too narrow.

**Rule I held to:** don't tune on the test year. Any fix had to be fitted on data *before* the
52-week test window, or the reported numbers would be optimistic.

**Step 1: calibrate on an earlier year.** I added a second 52-week *selection window* before
the test window and used it for two things only (`pipeline/calibrate.py`):
- **Conformal calibration** (split conformal quantile regression, in log space). For each
  commodity × horizon, it measures how far actual prices fell outside the band in the
  selection year and widens the band by that amount (×1.02–1.23).
  Test-year coverage went from 52–70% to **75–88%**.
- **A fixed model-choice rule:** publish LightGBM where it beat naive in the selection year,
  otherwise ETS.

**The surprise.** In the selection year LightGBM beat naive for *potato* but not *onion*, the
reverse of the test year. Following the rule in the test year gave naive-level accuracy
everywhere: the model that wins in one year isn't reliably the model that wins the next. I
reported that rather than quietly switching the rule using test-year results.

**Step 2: average instead of choose.** LightGBM (uses seasonality, rainfall and festival
features) and ETS (smooths the series' own history, with well-calibrated ranges) make different
kinds of mistakes, so I tried an equal-weight average (geometric mean of their P10/P50/P90),
with its own conformal calibration from the selection year.

| MAE vs naive | Selection year (avg 1–4 wks) | Test year, 1 / 2 / 3 / 4 wks |
|---|---|---|
| Onion | 0.96 | 0.94 / 0.94 / 0.91 / 0.83 |
| Tomato | 0.96 | 1.01 / 1.01 / 0.97 / 1.01 |
| Potato | 0.91 | 0.96 / 0.97 / 0.98 / 0.97 |

It was the **only option that beat "same as last week" in both years for all three
commodities**, had the best overall error at every horizon in the test year (MAPE 11.8 / 16.6
/ 20.4 / 23.2% vs naive's 12.2 / 17.1 / 21.9 / 25.7%), and kept 80–83% coverage. It's what the
site publishes. I documented one caveat: I tried the average after seeing the test year once,
though it also wins in the untouched selection year.

**Practical snags along the way.**
- The two-window backtest crashed with "the paging file is too small": 12 ETS worker processes
  (one per logical CPU) used up Windows' virtual memory. Defaulting to half the logical CPUs
  (≈ physical cores) fixed it with little speed loss: ~15–27 min for both windows.
- Each backtest writes new `model_runs` rows rather than updating old ones, so every result
  quoted here can be traced to a stored run (runs 1–15).

**Result.** Phase 5 publishes the calibrated average weekly. The Accuracy page shows the
published model next to *both* baselines, and live forecasts are scored against the same
baselines as they mature.

**Takeaways.**
- Pick the baseline that's hardest to beat, not the one in the spec. Check what it means in
  *this* data (a crash year ruins "same week last year").
- Check calibration, not just point error. A forecast range that's too narrow misleads users
  more than a slightly worse P50.
- Keep a clean split: fit calibration and model choice on earlier data, report on later data,
  and say so when you look twice.
- Negative results are results. "Nothing beats last week's price by much for tomato" is useful
  to a farmer and honest in an interview.
