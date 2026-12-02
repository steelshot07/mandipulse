"""Watchdog: overdue, failed and stuck jobs, and stale series."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import create_engine, insert

from app.core.time import today_ist
from app.db.models import IngestionRun, RawPrice
from ingestion.loader import sync_reference_data
from ingestion.watchdog import JobState, check, check_jobs

NOW = datetime(2026, 12, 2, 3, 30, tzinfo=UTC)  # 09:00 IST


def healthy() -> dict[str, JobState]:
    last_night = NOW - timedelta(hours=13)
    monday = NOW - timedelta(days=2)
    return {
        "ingest_daily": JobState("success", last_night, last_night),
        "ingest_rainfall": JobState("success", monday, monday),
        "weekly_forecast": JobState("success", monday, monday),
    }


def test_all_jobs_on_schedule_is_healthy() -> None:
    assert check_jobs(healthy(), NOW) == []


def test_a_missed_night_is_reported_the_next_morning() -> None:
    jobs = healthy()
    two_nights_ago = NOW - timedelta(hours=37)
    jobs["ingest_daily"] = JobState("success", two_nights_ago, two_nights_ago)
    assert check_jobs(jobs, NOW) == [
        "ingest_daily: last success was 37 h ago (expected within 30 h)."
    ]


def test_failed_stuck_and_missing_jobs() -> None:
    jobs = healthy()
    jobs["ingest_daily"] = JobState("failed", NOW - timedelta(hours=13), NOW - timedelta(hours=20))
    jobs["weekly_forecast"] = JobState("running", NOW - timedelta(hours=4), NOW - timedelta(days=7))
    del jobs["ingest_rainfall"]
    problems = check_jobs(jobs, NOW)
    assert problems[0].startswith("ingest_daily: latest run (started 01 Dec 20:00 IST) failed")
    assert "ingest_rainfall: has never run." in problems
    assert "weekly_forecast: a run has been 'running' for 4 h (stuck or killed)." in problems
    assert len(problems) == 3  # last successes are still within their windows


def test_running_job_within_its_window_is_fine() -> None:
    jobs = healthy()
    jobs["ingest_daily"] = JobState(
        "running", NOW - timedelta(minutes=5), NOW - timedelta(hours=24)
    )
    assert check_jobs(jobs, NOW) == []


@pytest.mark.db
def test_stopping_ingestion_for_one_series_is_reported(migrated_db: str) -> None:
    """Phase 7 'done when': a series with no prices for over 7 days is flagged."""
    engine = create_engine(migrated_db)
    today = today_ist()
    now = datetime.now(UTC)
    with engine.begin() as conn:
        markets, commodities = sync_reference_data(conn)
        conn.execute(
            insert(RawPrice),
            [
                {
                    "source": "test",
                    "market_id": markets["lasalgaon"],
                    "commodity_id": commodities["onion"],
                    "variety": "Red",
                    "grade": "FAQ",
                    "arrival_date": today - timedelta(days=days),
                    "min_price": Decimal(100),
                    "max_price": Decimal(100_000),
                    "modal_price": Decimal(2000),
                    "source_market_name": "Lasalgaon",
                }
                for days in (9, 10)  # ingestion for this series stopped 9 days ago
            ],
        )
        conn.execute(
            insert(IngestionRun),
            [
                {"job": job, "status": "success", "started_at": now, "finished_at": now}
                for job in ("ingest_daily", "ingest_rainfall", "weekly_forecast")
            ],
        )
    problems = check(engine, now)
    engine.dispose()
    assert not any(p.startswith(("ingest_", "weekly_")) for p in problems)
    assert f"onion at Lasalgaon: no price for over 7 days (last {today - timedelta(days=9)})." in (
        problems
    )
