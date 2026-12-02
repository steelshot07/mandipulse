"""Response models for /forecast, /forecast/best-mandi and /accuracy."""

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel

Signal = Literal["rising", "stable", "falling"]
DISCLAIMER = (
    "Forecasts are estimates, not guarantees. There is a 1 in 5 chance the price ends up "
    "outside the P10–P90 range. Check the Accuracy page for how past forecasts did."
)


class Driver(BaseModel):
    key: str
    label: str
    effect_pct: float  # effect on the LightGBM P50 price change, e.g. +4.2 = 4.2% higher


class HorizonForecast(BaseModel):
    horizon: int
    target_week: date
    p10: float
    p50: float
    p90: float
    change_pct: float  # P50 vs current price
    signal: Signal
    drivers: list[Driver]


class ModelInfo(BaseModel):
    run_id: int
    model_type: str
    members: list[str]
    trained_at: datetime


class ForecastResponse(BaseModel):
    commodity: str
    market: str
    market_name: str
    unit: str
    made_on_week: date  # Monday of the last complete week the forecast starts from
    current_price: float
    last_arrival_date: date | None
    signal_threshold_pct: float
    model: ModelInfo
    horizons: list[HorizonForecast]
    drivers_note: str
    disclaimer: str = DISCLAIMER


class MandiOption(BaseModel):
    rank: int
    market: str
    market_name: str
    distance_km: float
    transport_cost: float  # ₹/quintal
    p10: float
    p50: float
    p90: float
    net_price: float  # P50 minus transport cost
    signal: Signal


class TransportAssumptions(BaseModel):
    cost_per_quintal_km: float
    road_factor: float
    max_distance_km: float
    note: str


class BestMandiResponse(BaseModel):
    commodity: str
    district: str
    district_name: str
    unit: str
    horizon: int
    made_on_week: date | None
    target_week: date | None
    assumptions: TransportAssumptions
    mandis: list[MandiOption]  # best first; empty if none in range has a forecast
    disclaimer: str = DISCLAIMER


class Scores(BaseModel):
    n: int
    mape: float | None
    mase: float | None  # MAE / seasonal-naive MAE on the same points
    rel_mae_naive: float | None  # MAE / naive MAE ("same as last week")
    coverage: float | None  # share of actuals inside P10–P90


class BacktestSummary(BaseModel):
    run_id: int
    window_end_week: date
    weeks: int
    models: dict[str, Scores]  # published model and the two baselines


class LiveSummary(BaseModel):
    weeks: int  # distinct forecast weeks with at least one scored forecast
    first_week: date | None  # earliest made_on_week scored
    last_week: date | None
    models: dict[str, Scores]  # published model and the two baselines, on the same forecasts


class AccuracyPoint(BaseModel):
    source: Literal["live", "backtest"]
    market: str
    made_on_week: date
    target_week: date
    p10: float | None
    p50: float
    p90: float | None
    actual: float


class AccuracyResponse(BaseModel):
    commodity: str
    horizon: int
    market: str | None
    unit: str
    model: str  # key of the published model in live.models and backtest.models
    live: LiveSummary  # published forecasts scored so far
    backtest: BacktestSummary | None
    points: list[AccuracyPoint]  # only when a market is given, oldest first
