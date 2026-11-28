"""Walk-forward backtest over the last N complete weeks (expanding window, Rules.md §4).

Two windows of N weeks each: a selection window, used only to fit the band calibration
and the per-commodity model choice (pipeline/calibrate.py), then the reported test window.

For every horizon h and every target week T in the test window, models are trained only on
rows whose target week is <= the origin t = T - h, i.e. data that existed at t. LightGBM is
refitted at every origin; ETS is refitted at every cutoff. All models are scored on exactly
the same (series, week, horizon) points, the ones every model could forecast.

Usage (from backend/):  python -m pipeline.backtest [--weeks 52] [--workers N] [--no-write]
                                                    [--report ../docs/Backtest.md]
"""

import argparse
import math
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any

import pandas as pd
from sqlalchemy import Engine, insert, select

from app.core.config import get_settings
from app.core.logging import configure_logging, get_logger
from app.core.time import today_ist
from app.db.models import BacktestForecast, Commodity, Market, ModelRun
from app.db.session import get_engine
from pipeline import baselines, calibrate, metrics
from pipeline.data import last_complete_week, load_panel, load_rain
from pipeline.features import add_target, build_features
from pipeline.train import HORIZONS, NUM_ROUNDS, PARAMS, fit_quantiles, predict_quantiles

logger = get_logger(__name__)

MODELS = ("lightgbm", "ets", "seasonal_naive", "naive")  # walk-forward models
REPORT_MODELS = ("lightgbm", "lightgbm_cal", "ensemble", "ets", "seasonal_naive", "naive")
MIN_TRAIN_ROWS = 200
CHUNK = 13  # origins per worker task

# --- worker side (process pool) ---
_W_FEATURES: pd.DataFrame | None = None
_W_PANEL: pd.DataFrame | None = None
_W_CACHE: dict[tuple[str, int], pd.DataFrame] = {}


def _init_worker(features: pd.DataFrame, panel: pd.DataFrame) -> None:
    global _W_FEATURES, _W_PANEL
    _W_FEATURES, _W_PANEL = features, panel
    configure_logging("WARNING")


def _with_target(commodity: str, horizon: int) -> pd.DataFrame:
    key = (commodity, horizon)
    if key not in _W_CACHE:
        assert _W_FEATURES is not None and _W_PANEL is not None
        feats = _W_FEATURES[_W_FEATURES.commodity == commodity]
        _W_CACHE[key] = add_target(feats, _W_PANEL, horizon)
    return _W_CACHE[key]


def _lightgbm_task(commodity: str, horizon: int, origins: list[pd.Timestamp]) -> pd.DataFrame:
    data = _with_target(commodity, horizon)
    out = []
    for origin in origins:
        train = data[(data.target_week <= origin) & data.y.notna()]
        test = data[(data.week_start == origin) & data.y.notna() & data.log_price.notna()]
        if len(train) < MIN_TRAIN_ROWS or test.empty:
            continue
        preds = predict_quantiles(fit_quantiles(train), test)
        out.append(
            test[["commodity", "market", "week_start", "target_week", "target_actual"]]
            .assign(horizon=horizon)
            .join(preds)
        )
    return pd.concat(out) if out else pd.DataFrame()


# --- orchestration ---


@dataclass
class BacktestResult:
    points: pd.DataFrame  # test window, all REPORT_MODELS
    scores: dict[str, Any]
    selection_scores: dict[str, Any]  # selection window (weeks before the test window)
    offsets: dict[str, dict[str, float]]  # LightGBM band offsets
    ensemble_offsets: dict[str, dict[str, float]]
    selection: dict[str, str]
    last_week: date
    selection_last_week: date
    seconds: float


def run_backtest(
    engine: Engine, *, today: date, weeks: int = 52, workers: int | None = None
) -> BacktestResult:
    """Score the selection window, fit calibration + model choice on it, then the test window."""
    started = time.monotonic()
    panel, rain = load_panel(engine), load_rain(engine)
    features = build_features(panel, rain)
    last_week = pd.Timestamp(last_complete_week(today))
    sel_last = last_week - pd.Timedelta(weeks=weeks)
    # Half the logical CPUs (~physical cores): hyperthreads add little, and each worker
    # process costs memory (12 ETS workers exhausted the Windows paging file).
    workers = workers or max(1, (os.cpu_count() or 2) // 2)

    logger.info("Selection window: %d weeks to %s", weeks, sel_last.date())
    sel_points = _window_points(features, panel, _targets(sel_last, weeks), workers)
    sel_ens = calibrate.ensemble(sel_points)
    sel_scores = score(pd.concat([sel_points, sel_ens], ignore_index=True))
    offsets = calibrate.conformal_offsets(sel_points[sel_points.model == "lightgbm"])
    ens_offsets = calibrate.conformal_offsets(sel_ens)
    commodities = sorted(panel.commodity.unique())
    selection = calibrate.select_models(sel_scores, commodities)
    logger.info("Offsets %s; ensemble %s; selection %s", offsets, ens_offsets, selection)

    logger.info("Test window: %d weeks to %s", weeks, last_week.date())
    points = _window_points(features, panel, _targets(last_week, weeks), workers)
    cal = calibrate.apply_offsets(points[points.model == "lightgbm"], offsets)
    ens = calibrate.apply_offsets(calibrate.ensemble(points), ens_offsets)
    points = pd.concat([points, cal.assign(model="lightgbm_cal"), ens], ignore_index=True)
    return BacktestResult(
        points=points,
        scores=score(points),
        selection_scores=sel_scores,
        offsets=offsets,
        ensemble_offsets=ens_offsets,
        selection=selection,
        last_week=last_week.date(),
        selection_last_week=sel_last.date(),
        seconds=time.monotonic() - started,
    )


def _targets(last_week: pd.Timestamp, weeks: int) -> list[pd.Timestamp]:
    return [last_week - pd.Timedelta(weeks=i) for i in range(weeks - 1, -1, -1)]


def _window_points(
    features: pd.DataFrame, panel: pd.DataFrame, targets: list[pd.Timestamp], workers: int
) -> pd.DataFrame:
    """Walk-forward points for every model in MODELS over one window of target weeks."""
    started = time.monotonic()
    commodities = sorted(panel.commodity.unique())

    # LightGBM: refit at every origin, many fits in parallel.
    tasks = []
    for commodity in commodities:
        for h in HORIZONS:
            origins = [t - pd.Timedelta(weeks=h) for t in targets]
            for i in range(0, len(origins), CHUNK):
                tasks.append((commodity, h, origins[i : i + CHUNK]))
    logger.info("LightGBM: %d origin-fits x 3 quantiles on %d workers", len(tasks) * CHUNK, workers)
    with ProcessPoolExecutor(workers, initializer=_init_worker, initargs=(features, panel)) as pool:
        futures = [pool.submit(_lightgbm_task, *t) for t in tasks]
        lgb_points = pd.concat([f.result() for f in futures], ignore_index=True)
    lgb_points["model"] = "lightgbm"
    logger.info("LightGBM done in %.0fs", time.monotonic() - started)

    # Baselines on the same origins.
    base_rows = []
    for h in HORIZONS:
        data = add_target(features, panel, h)
        origin_set = {t - pd.Timedelta(weeks=h) for t in targets}
        data = data[data.week_start.isin(origin_set) & data.y.notna() & data.log_price.notna()]
        keep = data[["commodity", "market", "week_start", "target_week", "target_actual"]]
        snaive = baselines.seasonal_naive(data, panel, h)
        for name, p50 in (("naive", baselines.naive(data)), ("seasonal_naive", snaive)):
            base_rows.append(keep.assign(horizon=h, model=name, p50=p50.to_numpy()))
    t_ets = time.monotonic()
    cutoffs = sorted({t - pd.Timedelta(weeks=h) for t in targets for h in HORIZONS})
    ets = baselines.ets_backtest(panel, cutoffs, max(HORIZONS), n_jobs=workers)
    ets_points = (
        pd.concat(base_rows)
        .query("model == 'naive'")
        .drop(columns=["model", "p50"])
        .merge(ets, on=["commodity", "market", "week_start", "horizon"], how="inner")
        .assign(model="ets")
    )
    logger.info("ETS done in %.0fs", time.monotonic() - t_ets)

    points = pd.concat([lgb_points, *base_rows, ets_points], ignore_index=True)
    points = points.rename(columns={"target_actual": "actual"})
    return _common_points(points)


def _common_points(points: pd.DataFrame) -> pd.DataFrame:
    """Keep only points that every model forecast (and that have a seasonal-naive value)."""
    key = ["commodity", "market", "week_start", "horizon"]
    ok = points.dropna(subset=["p50"]).groupby(key).model.nunique()
    full = ok[ok == len(MODELS)].index
    pts = points.set_index(key).loc[lambda d: d.index.isin(full)].reset_index()
    snaive = pts[pts.model == "seasonal_naive"][[*key, "p50"]].rename(columns={"p50": "snaive"})
    naive = pts[pts.model == "naive"][[*key, "p50"]].rename(columns={"p50": "naive_p50"})
    return pts.merge(snaive, on=key).merge(naive, on=key)


def score(points: pd.DataFrame) -> dict[str, Any]:
    """metrics[model][commodity | 'all'][horizon] = {mape, mase, rel_mae_naive, coverage, n}."""
    out: dict[str, Any] = {}
    for model, grp in points.groupby("model"):
        out[str(model)] = {}
        for commodity, cgrp in [*grp.groupby("commodity"), ("all", grp)]:
            out[str(model)][str(commodity)] = {}
            for h, hgrp in cgrp.groupby("horizon"):
                a, p50, sn, nv = (
                    hgrp[c].to_numpy(float) for c in ("actual", "p50", "snaive", "naive_p50")
                )
                has_band = hgrp.p10.notna().all() if "p10" in hgrp else False
                out[str(model)][str(commodity)][str(h)] = {
                    "mape": round(metrics.mape(a, p50), 4),
                    "mase": round(metrics.mase(a, p50, sn), 4),
                    "rel_mae_naive": round(metrics.mase(a, p50, nv), 4),
                    "coverage": (
                        round(
                            metrics.coverage(a, hgrp.p10.to_numpy(float), hgrp.p90.to_numpy(float)),
                            4,
                        )
                        if has_band
                        else None
                    ),
                    "n": int(len(hgrp)),
                }
    return out


def _params(model: str, res: BacktestResult) -> dict[str, Any]:
    if model in ("lightgbm", "lightgbm_cal"):
        params: dict[str, Any] = {
            **PARAMS,
            "num_boost_round": NUM_ROUNDS,
            "target": "log(price_t+h / price_t)",
        }
        if model == "lightgbm_cal":
            params["calibration"] = {
                "method": "split conformal (CQR), log space",
                "fitted_on_weeks_to": res.selection_last_week.isoformat(),
                "offsets": res.offsets,
            }
            params["selection"] = res.selection
        return params
    if model == "ensemble":
        return {
            "members": ["lightgbm", "ets"],
            "combine": "geometric mean of P10/P50/P90",
            "calibration": {
                "method": "split conformal (CQR), log space",
                "fitted_on_weeks_to": res.selection_last_week.isoformat(),
                "offsets": res.ensemble_offsets,
            },
        }
    return {"season_length": 52, "level": 80} if model == "ets" else {}


def write_results(engine: Engine, res: BacktestResult) -> dict[str, int]:
    """One model_runs row per model + all its backtest points. Never updates old rows."""
    run_ids: dict[str, int] = {}
    with engine.begin() as conn:
        markets = dict(conn.execute(select(Market.slug, Market.id)).all())
        commodities = dict(conn.execute(select(Commodity.slug, Commodity.id)).all())
        for model in REPORT_MODELS:
            run_ids[model] = conn.execute(
                insert(ModelRun)
                .values(
                    kind="backtest",
                    model_type=model,
                    params=_params(model, res),
                    train_end_week=res.last_week,
                    backtest_metrics=res.scores[model],
                    duration_seconds=round(res.seconds, 1),
                )
                .returning(ModelRun.id)
            ).scalar_one()
            pts = res.points[res.points.model == model]
            rows = [
                {
                    "model_run_id": run_ids[model],
                    "market_id": markets[r.market],
                    "commodity_id": commodities[r.commodity],
                    "origin_week": r.week_start.date(),
                    "target_week": r.target_week.date(),
                    "horizon": int(r.horizon),
                    "p10": None if pd.isna(r.p10) else round(float(r.p10), 2),
                    "p50": round(float(r.p50), 2),
                    "p90": None if pd.isna(r.p90) else round(float(r.p90), 2),
                    "actual": round(float(r.actual), 2),
                }
                for r in pts.itertuples()
            ]
            for i in range(0, len(rows), 2000):
                conn.execute(insert(BacktestForecast), rows[i : i + 2000])
    return run_ids


def _published(selection: dict[str, str], commodity: str) -> str:
    return "lightgbm_cal" if selection[commodity] == "lightgbm" else "ets"


def _cell(s: dict[str, Any], best: float) -> str:
    mape_txt = f"{100 * s['mape']:.1f}%"
    if s["mape"] == best:
        mape_txt = f"**{mape_txt}**"
    cov = "–" if s["coverage"] is None else f"{100 * s['coverage']:.0f}%"
    return f"{mape_txt} / {s['mase']:.2f} / {s['rel_mae_naive']:.2f} / {cov}"


def render_markdown(res: BacktestResult, weeks: int) -> str:
    """Backtest table: one block per commodity, models as rows, horizons as columns."""
    scores = res.scores
    lines = [
        "# Backtest results",
        "",
        f"Walk-forward backtest over the {weeks} weeks ending {res.last_week:%d %b %Y} "
        "(expanding window, refitted at every origin). Band calibration and the model choice "
        f"were fitted on the {weeks} weeks before that, ending "
        f"{res.selection_last_week:%d %b %Y}, so nothing here was tuned on the test weeks "
        f"({res.seconds / 60:.1f} min in total). All models are scored on the same points. "
        "Generated by `python -m pipeline.backtest`.",
        "",
        "Each cell: **MAPE / MASE / vs naive / coverage**.",
        "",
        '- **MASE** = MAE ÷ seasonal-naive MAE on the same points. Below 1 beats "same week '
        "last year\" (the PRD's success test).",
        '- **vs naive** = MAE ÷ naive MAE. Below 1 beats "same as last week", the harder '
        "baseline here.",
        "- **Coverage** = share of actuals inside P10–P90 (target ≈ 80%).",
        "- **lightgbm_cal** = LightGBM with conformal band calibration (same P50 as lightgbm).",
        "- **ensemble** = geometric mean of LightGBM and ETS (P10, P50, P90), with its own "
        "conformal band calibration.",
        "- Bold = best MAPE in the column. ★ = model chosen for publishing.",
        "",
        "## Calibration and model choice (fitted on the selection window)",
        "",
        "| Commodity | Published model (rule) | Vs naive, avg h1–4: LightGBM / ensemble "
        "| Band factor h1–h4: LightGBM | Band factor h1–h4: ensemble |",
        "|---|---|---|---|---|",
    ]

    def factors(offsets: dict[str, dict[str, float]], commodity: str) -> str:
        return " / ".join(f"×{math.exp(offsets[commodity][str(h)]):.2f}" for h in HORIZONS)

    def sel_rel(model: str, commodity: str) -> float:
        rel = [s["rel_mae_naive"] for s in res.selection_scores[model][commodity].values()]
        return float(sum(rel)) / len(rel)

    for commodity in ["onion", "tomato", "potato"]:
        lines.append(
            f"| {commodity.title()} | {_published(res.selection, commodity)} "
            f"| {sel_rel('lightgbm', commodity):.2f} / {sel_rel('ensemble', commodity):.2f} "
            f"| {factors(res.offsets, commodity)} | {factors(res.ensemble_offsets, commodity)} |"
        )
    lines.append(
        "\n_Band factor k: P10 is divided by k and P90 multiplied by k (k < 1 narrows). "
        "LightGBM is published where it beat naive on average in the selection window; "
        "otherwise ETS._"
    )
    for commodity in ["onion", "tomato", "potato", "all"]:
        lines += ["", f"## {commodity.title() if commodity != 'all' else 'All commodities'}", ""]
        header = (
            "| Model | " + " | ".join(f"{h} week{'s' * (h > 1)} ahead" for h in HORIZONS) + " |"
        )
        lines += [header, "|---|" + "---|" * len(HORIZONS)]
        best = {
            h: min(scores[m][commodity][str(h)]["mape"] for m in REPORT_MODELS) for h in HORIZONS
        }
        chosen = None if commodity == "all" else _published(res.selection, commodity)
        for model in REPORT_MODELS:
            cells = [_cell(scores[model][commodity][str(h)], best[h]) for h in HORIZONS]
            name = f"{model} ★" if model == chosen else model
            lines.append(f"| {name} | " + " | ".join(cells) + " |")
        n = scores["lightgbm"][commodity]["1"]["n"]
        lines.append(f"\n_n = {n} points per model at h=1._")
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--weeks", type=int, default=52)
    parser.add_argument("--workers", type=int, default=None)
    parser.add_argument("--no-write", action="store_true", help="don't save to the database")
    parser.add_argument("--report", type=Path, default=None, help="write a Markdown table here")
    args = parser.parse_args(argv)

    configure_logging(get_settings().log_level)
    engine = get_engine()
    res = run_backtest(engine, today=today_ist(), weeks=args.weeks, workers=args.workers)
    report = render_markdown(res, args.weeks)
    sys.stdout.write(report)
    if args.report:
        args.report.write_text(report, encoding="utf-8", newline="\n")
    if not args.no_write:
        ids = write_results(engine, res)
        logger.info("Saved model_runs %s and %d backtest points", ids, len(res.points))
    return 0


if __name__ == "__main__":
    sys.exit(main())
