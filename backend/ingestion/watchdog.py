"""Daily watchdog: ``python -m ingestion.watchdog``.

Checks ingestion_runs and data freshness, and exits 1 when something needs attention, so the
GitHub Actions run goes red and GitHub emails the repo owner. It catches what the per-job
alerts can't: a job that silently stopped running (no run means no error to alert on).

Problems it reports:
- a job's last success is older than its schedule allows (daily ingestion: 30 h);
- a job's latest run failed, or has been "running" for over 3 hours (stuck or killed);
- a configured series has had no price for more than 7 days (same rule as the stale banner).

Usage (from backend/):  python -m ingestion.watchdog
"""

import argparse
import os
import sys
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.logging import configure_logging, get_logger
from app.core.time import IST, today_ist
from app.db.session import get_engine
from app.services.status import STALE_AFTER_DAYS, get_ingestion_status

logger = get_logger(__name__)

# How long after its last success each scheduled job counts as overdue.
# Daily ingestion runs at 20:00 IST and the watchdog at 09:00 IST, so 30 h means one missed
# night is reported the next morning. The weekly jobs run every Monday.
MAX_AGE = {
    "ingest_daily": timedelta(hours=30),
    "ingest_rainfall": timedelta(days=8),
    "weekly_forecast": timedelta(days=8),
}
STUCK_AFTER = timedelta(hours=3)

_JOBS = text("""
    SELECT DISTINCT ON (job) job, status, started_at,
           (SELECT max(s.finished_at) FROM ingestion_runs s
             WHERE s.job = r.job AND s.status = 'success') AS last_success
      FROM ingestion_runs r
     WHERE job = ANY(:jobs)
     ORDER BY job, started_at DESC
""")


@dataclass(frozen=True)
class JobState:
    status: str  # of the latest run: running | success | failed
    started_at: datetime
    last_success: datetime | None


def _age(delta: timedelta) -> str:
    hours = delta.total_seconds() / 3600
    return f"{hours:.0f} h" if hours < 48 else f"{hours / 24:.0f} days"


def check_jobs(jobs: dict[str, JobState], now: datetime) -> list[str]:
    """Problems with the scheduled jobs, one sentence each (empty when all is well)."""
    problems = []
    for job, max_age in MAX_AGE.items():
        state = jobs.get(job)
        if state is None:
            problems.append(f"{job}: has never run.")
            continue
        if state.status == "failed":
            started = state.started_at.astimezone(IST)
            problems.append(f"{job}: latest run (started {started:%d %b %H:%M} IST) failed.")
        elif state.status == "running" and now - state.started_at > STUCK_AFTER:
            problems.append(
                f"{job}: a run has been 'running' for {_age(now - state.started_at)} "
                "(stuck or killed)."
            )
        if state.last_success is None:
            problems.append(f"{job}: has never succeeded.")
        elif now - state.last_success > max_age:
            problems.append(
                f"{job}: last success was {_age(now - state.last_success)} ago "
                f"(expected within {_age(max_age)})."
            )
    return problems


def check(engine: Engine, now: datetime) -> list[str]:
    with Session(engine) as session:
        rows = session.execute(_JOBS, {"jobs": list(MAX_AGE)}).all()
        jobs = {r.job: JobState(r.status, r.started_at, r.last_success) for r in rows}
        status = get_ingestion_status(session, today_ist())
    problems = check_jobs(jobs, now)
    for s in status.series:
        if s.stale:
            since = s.last_arrival_date.isoformat() if s.last_arrival_date else "never"
            problems.append(
                f"{s.commodity} at {s.market_name}: no price for over {STALE_AFTER_DAYS} days "
                f"(last {since})."
            )
    return problems


def _write_summary(problems: list[str]) -> None:
    """Show the result on the Actions run page (GitHub sets GITHUB_STEP_SUMMARY)."""
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if not path:
        return
    lines = ["## MandiPulse watchdog", ""]
    lines += [f"- {p}" for p in problems] if problems else ["All jobs and series are healthy."]
    with open(path, "a", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.parse_args(argv)
    configure_logging(get_settings().log_level)
    problems = check(get_engine(), datetime.now().astimezone())
    _write_summary(problems)
    for p in problems:
        logger.error("Watchdog: %s", p)
    if problems:
        return 1
    logger.info("Watchdog: all jobs and series are healthy")
    return 0


if __name__ == "__main__":
    sys.exit(main())
