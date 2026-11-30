"""Weekly job: forecast from the last complete week, then score matured forecasts.

Logged in ingestion_runs as job ``weekly_forecast`` (rows_inserted = forecasts + scored
rows) so it shows on the status page. Exits 1 on failure so the scheduler marks it red.

Usage (from backend/):  python -m pipeline.run_weekly
"""

import argparse
import sys
from datetime import datetime

from sqlalchemy import Engine, insert, update

from app.core.config import get_settings
from app.core.logging import configure_logging, get_logger
from app.core.time import today_ist
from app.db.models import IngestionRun
from app.db.session import get_engine
from pipeline.evaluate import run_evaluate
from pipeline.predict import run_predict

logger = get_logger(__name__)
JOB = "weekly_forecast"


def run(engine: Engine) -> int:
    with engine.begin() as conn:
        run_id = conn.execute(
            insert(IngestionRun).values(job=JOB, status="running").returning(IngestionRun.id)
        ).scalar_one()
    status, error, inserted = "success", None, 0
    try:
        today = today_ist()
        inserted += run_predict(engine, today)
        inserted += run_evaluate(engine, today)
    except Exception as exc:  # recorded, then re-raised for a non-zero exit
        status, error = "failed", f"{type(exc).__name__}: {exc}"[:2000]
        raise
    finally:
        with engine.begin() as conn:
            conn.execute(
                update(IngestionRun)
                .where(IngestionRun.id == run_id)
                .values(
                    status=status,
                    error=error,
                    rows_inserted=inserted,
                    finished_at=datetime.now().astimezone(),
                )
            )
    return inserted


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.parse_args(argv)
    configure_logging(get_settings().log_level)
    try:
        run(get_engine())
    except Exception:
        logger.exception("Weekly forecast failed")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
