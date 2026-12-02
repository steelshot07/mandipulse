"""/forecast, /forecast/best-mandi and /accuracy: happy paths and errors (fake services)."""

from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.api.routes.forecast import get_forecast_service, get_price_service
from app.core.transport import DISTRICTS, road_km
from app.main import create_app
from app.schemas.forecast import AccuracyPoint, BacktestSummary, LiveSummary, Scores
from app.services.forecast import ForecastRow, ForecastService, live_summary, rank_mandis
from app.services.prices import PriceService

TRAINED = datetime(2026, 11, 30, 2, 0, tzinfo=UTC)
DRIVERS = [{"key": "season", "label": "Time of year", "effect_pct": -6.0}]


def row(market: str, horizon: int = 1, p50: float = 3600.0, signal: str = "stable") -> ForecastRow:
    return ForecastRow(
        market=market,
        made_on_week=date(2026, 11, 23),
        target_week=date(2026, 11, 23) + timedelta(weeks=horizon),
        horizon=horizon,
        current_price=4000.0,
        p10=p50 * 0.8,
        p50=p50,
        p90=p50 * 1.2,
        signal=signal,
        drivers=DRIVERS,
        run_id=7,
        model_type="ensemble",
        members=["lightgbm", "ets"],
        trained_at=TRAINED,
    )


class FakeForecasts(ForecastService):
    def __init__(self, rows: list[ForecastRow]) -> None:
        super().__init__(None)
        self.rows = rows

    def latest(
        self, commodity: str, market: str | None = None, horizon: int | None = None
    ) -> list[ForecastRow]:
        return [
            r
            for r in self.rows
            if (market is None or r.market == market) and (horizon is None or r.horizon == horizon)
        ]

    def live(self, commodity: str, horizon: int, market: str | None) -> LiveSummary:
        return live_summary(None)

    def backtest(self, commodity: str, horizon: int) -> tuple[BacktestSummary | None, int | None]:
        scores = Scores(n=429, mape=0.11, mase=0.14, rel_mae_naive=0.94, coverage=0.83)
        summary = BacktestSummary(
            run_id=12, window_end_week=date(2026, 11, 16), weeks=52, models={"ensemble": scores}
        )
        return summary, 12

    def points(
        self, commodity: str, horizon: int, market: str, backtest_run_id: int | None
    ) -> list[AccuracyPoint]:
        assert backtest_run_id == 12
        return [
            AccuracyPoint(
                source="backtest",
                market=market,
                made_on_week=date(2026, 11, 9),
                target_week=date(2026, 11, 16),
                p10=3000,
                p50=3500,
                p90=4000,
                actual=3700,
            )
        ]


class FakePrices(PriceService):
    def __init__(self, last: date | None) -> None:
        super().__init__(None)
        self.last = last

    def last_arrival_date(self, commodity: str, market: str) -> date | None:
        return self.last


def client(rows: list[ForecastRow], last: date | None = date(2026, 11, 29)) -> TestClient:
    app = create_app()
    app.dependency_overrides[get_forecast_service] = lambda: FakeForecasts(rows)
    app.dependency_overrides[get_price_service] = lambda: FakePrices(last)
    return TestClient(app)


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.api.routes.forecast.today_ist", lambda: date(2026, 11, 30))


def test_forecast_returns_bands_signal_and_drivers() -> None:
    rows = [row("lasalgaon", h, p50=3600 - 100 * h, signal="falling") for h in (1, 2)]
    r = client(rows).get("/forecast", params={"commodity": "onion", "market": "lasalgaon"})
    assert r.status_code == 200
    body = r.json()
    assert body["made_on_week"] == "2026-11-23" and body["current_price"] == 4000
    assert body["model"]["members"] == ["lightgbm", "ets"]
    first = body["horizons"][0]
    assert (first["p10"], first["p50"], first["p90"]) == (2800, 3500, 4200)
    assert first["change_pct"] == -12.5 and first["signal"] == "falling"
    assert first["drivers"][0]["label"] == "Time of year"
    assert "not guarantees" in body["disclaimer"]
    assert "public" in r.headers["Cache-Control"]


@pytest.mark.parametrize(
    ("params", "status", "code"),
    [
        ({"commodity": "onion", "market": "kolar"}, 404, "not_found"),  # kolar: tomato only
        ({"commodity": "garlic", "market": "lasalgaon"}, 404, "not_found"),
        ({"commodity": "onion", "market": "Lasalgaon!"}, 400, "bad_request"),
    ],
)
def test_forecast_errors(params: dict[str, str], status: int, code: str) -> None:
    r = client([row("lasalgaon")]).get("/forecast", params=params)
    assert r.status_code == status and r.json()["error"]["code"] == code


def test_forecast_503_when_prices_are_stale_or_no_forecast_exists() -> None:
    params = {"commodity": "onion", "market": "lasalgaon"}
    stale = client([row("lasalgaon")], last=date(2026, 11, 20)).get("/forecast", params=params)
    assert stale.status_code == 503 and stale.json()["error"]["code"] == "unavailable"
    missing = client([]).get("/forecast", params=params)
    assert missing.status_code == 503


def test_best_mandi_ranks_by_net_price_within_range() -> None:
    rows = [
        row("lasalgaon", p50=3600),
        row("nashik", p50=3650),
        row("bengaluru", p50=9000),  # far from Nashik: excluded
    ]
    r = client(rows).get(
        "/forecast/best-mandi",
        params={"commodity": "onion", "district": "nashik", "cost_per_km": 1.0},
    )
    assert r.status_code == 200
    body = r.json()
    assert [m["market"] for m in body["mandis"]] == ["nashik", "lasalgaon"]
    lasalgaon = body["mandis"][1]
    assert lasalgaon["transport_cost"] == pytest.approx(lasalgaon["distance_km"], abs=0.06)
    assert lasalgaon["net_price"] == pytest.approx(3600 - lasalgaon["transport_cost"])
    assert body["assumptions"]["cost_per_quintal_km"] == 1.0
    assert "estimate" in body["assumptions"]["note"]


@pytest.mark.parametrize(
    ("params", "status"),
    [
        ({"commodity": "onion", "district": "pune"}, 404),
        ({"commodity": "onion", "district": "nashik", "cost_per_km": 9}, 400),
        ({"commodity": "onion", "district": "nashik", "horizon": 5}, 400),
    ],
)
def test_best_mandi_errors(params: dict[str, object], status: int) -> None:
    assert client([]).get("/forecast/best-mandi", params=params).status_code == status


def test_best_mandi_with_no_forecasts_is_empty_not_an_error() -> None:
    r = client([]).get("/forecast/best-mandi", params={"commodity": "onion", "district": "agra"})
    assert r.status_code == 200 and r.json()["mandis"] == []


def test_accuracy_includes_points_only_for_one_market() -> None:
    c = client([])
    overall = c.get("/accuracy", params={"commodity": "onion"}).json()
    assert overall["live"]["weeks"] == 0 and overall["points"] == []
    assert overall["model"] == "ensemble"
    assert overall["backtest"]["models"]["ensemble"]["rel_mae_naive"] == 0.94
    one = c.get("/accuracy", params={"commodity": "onion", "market": "lasalgaon", "horizon": 2})
    assert one.status_code == 200 and one.json()["points"][0]["actual"] == 3700


def live_row(**over: object) -> dict[str, object]:
    row: dict[str, object] = {
        "n": 10,
        "weeks": 3,
        "first_week": date(2026, 11, 30),
        "last_week": date(2026, 12, 14),
        "model_mape": 0.1,
        "naive_mape": 0.2,
        "snaive_mape": 0.3,
        "n_sn": 8,
        "model_mae": 50.0,
        "naive_mae": 100.0,
        "model_mae_sn": 60.0,
        "naive_mae_sn": 90.0,
        "snaive_mae": 120.0,
        "coverage": 0.8,
    }
    return {**row, **over}


def test_live_summary_scores_model_and_baselines_on_the_same_forecasts() -> None:
    live = live_summary(live_row())
    assert (live.weeks, live.first_week) == (3, date(2026, 11, 30))
    m, naive, sn = live.models["ensemble"], live.models["naive"], live.models["seasonal_naive"]
    assert (m.n, m.mape, m.rel_mae_naive, m.mase, m.coverage) == (10, 0.1, 0.5, 0.5, 0.8)
    assert (naive.mape, naive.mase, naive.rel_mae_naive, naive.coverage) == (0.2, 0.75, 1.0, None)
    assert (sn.n, sn.mape, sn.mase, sn.rel_mae_naive) == (8, 0.3, 1.0, 1.3333)


def test_live_summary_when_empty_or_without_seasonal_naive() -> None:
    assert live_summary(None).models == {} and live_summary(live_row(n=0)).weeks == 0
    no_sn = live_summary(
        live_row(n_sn=0, snaive_mape=None, model_mae_sn=None, naive_mae_sn=None, snaive_mae=None)
    )
    assert "seasonal_naive" not in no_sn.models
    assert no_sn.models["ensemble"].mase is None and no_sn.models["ensemble"].rel_mae_naive == 0.5


def test_road_distance_and_ranking_tiebreak() -> None:
    nashik = DISTRICTS["nashik"]
    km = road_km(nashik.lat, nashik.lon, 20.150, 74.233)  # to Lasalgaon, ~50 km straight
    assert 60 < km < 75
    ranked = rank_mandis([row("nashik", p50=3000), row("lasalgaon", p50=3000)], nashik, 0.0)
    assert [m.market for m in ranked] == ["nashik", "lasalgaon"]  # tie: nearer first
