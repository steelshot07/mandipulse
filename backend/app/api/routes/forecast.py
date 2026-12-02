"""Public forecast routes: /forecast, /forecast/best-mandi, /accuracy (rate-limited, cacheable)."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session

from app.core.time import today_ist
from app.core.transport import (
    DEFAULT_COST_PER_QUINTAL_KM,
    DISTRICTS,
    MAX_COST_PER_QUINTAL_KM,
    MAX_DISTANCE_KM,
    NOTE,
    ROAD_FACTOR,
)
from app.db.session import get_session
from app.schemas.forecast import (
    AccuracyResponse,
    BestMandiResponse,
    Driver,
    ForecastResponse,
    HorizonForecast,
    ModelInfo,
    TransportAssumptions,
)
from app.services.catalog import UNIT, require_commodity, require_series
from app.services.forecast import PUBLISHED_MODEL, ForecastService, rank_mandis
from app.services.prices import PriceService, is_stale

router = APIRouter()

Slug = Annotated[str, Query(pattern=r"^[a-z0-9-]{1,64}$")]
Horizon = Annotated[int, Query(ge=1, le=4)]
CACHE = "public, max-age=900"  # forecasts change once a week
SIGNAL_THRESHOLD_PCT = 10.0
DRIVERS_NOTE = (
    "Drivers come from the LightGBM half of the forecast (the other half, ETS, uses only this "
    "mandi's own price history). Each effect is that factor's push on the expected price "
    "change, relative to a typical week."
)


def get_forecast_service(session: Annotated[Session, Depends(get_session)]) -> ForecastService:
    return ForecastService(session)


def get_price_service(session: Annotated[Session, Depends(get_session)]) -> PriceService:
    return PriceService(session)


@router.get("/forecast", response_model=ForecastResponse, tags=["forecast"])
def get_forecast(
    response: Response,
    service: Annotated[ForecastService, Depends(get_forecast_service)],
    prices: Annotated[PriceService, Depends(get_price_service)],
    commodity: Slug,
    market: Slug,
) -> ForecastResponse:
    """P10/P50/P90 for 1–4 weeks ahead, with a Rising/Stable/Falling signal and drivers."""
    _, market_cfg = require_series(commodity, market)
    last = prices.last_arrival_date(commodity, market)
    if is_stale(last, today_ist()):  # Rules.md §5
        raise HTTPException(
            status_code=503, detail="No recent prices for this market, so no current forecast."
        )
    rows = service.latest(commodity, market=market)
    if not rows:
        raise HTTPException(status_code=503, detail="No forecast is available yet.")
    first = rows[0]
    response.headers["Cache-Control"] = CACHE
    return ForecastResponse(
        commodity=commodity,
        market=market,
        market_name=market_cfg.market_name,
        unit=UNIT,
        made_on_week=first.made_on_week,
        current_price=first.current_price,
        last_arrival_date=last,
        signal_threshold_pct=SIGNAL_THRESHOLD_PCT,
        model=ModelInfo(
            run_id=first.run_id,
            model_type=first.model_type,
            members=first.members,
            trained_at=first.trained_at,
        ),
        horizons=[
            HorizonForecast(
                horizon=r.horizon,
                target_week=r.target_week,
                p10=r.p10,
                p50=r.p50,
                p90=r.p90,
                change_pct=round(100 * (r.p50 / r.current_price - 1), 1),
                signal=r.signal,
                drivers=[Driver(**d) for d in r.drivers],
            )
            for r in rows
        ],
        drivers_note=DRIVERS_NOTE,
    )


@router.get("/forecast/best-mandi", response_model=BestMandiResponse, tags=["forecast"])
def get_best_mandi(
    response: Response,
    service: Annotated[ForecastService, Depends(get_forecast_service)],
    commodity: Slug,
    district: Slug,
    horizon: Horizon = 1,
    cost_per_km: Annotated[
        float, Query(ge=0, le=MAX_COST_PER_QUINTAL_KM, description="₹ per quintal per km")
    ] = DEFAULT_COST_PER_QUINTAL_KM,
) -> BestMandiResponse:
    """Nearby mandis ranked by forecast price minus estimated transport cost."""
    require_commodity(commodity)
    origin = DISTRICTS.get(district)
    if origin is None:
        raise HTTPException(status_code=404, detail="Unknown district.")
    rows = service.latest(commodity, horizon=horizon)
    response.headers["Cache-Control"] = CACHE
    return BestMandiResponse(
        commodity=commodity,
        district=origin.slug,
        district_name=origin.name,
        unit=UNIT,
        horizon=horizon,
        made_on_week=rows[0].made_on_week if rows else None,
        target_week=rows[0].target_week if rows else None,
        assumptions=TransportAssumptions(
            cost_per_quintal_km=cost_per_km,
            road_factor=ROAD_FACTOR,
            max_distance_km=MAX_DISTANCE_KM,
            note=NOTE,
        ),
        mandis=rank_mandis(rows, origin, cost_per_km),
    )


@router.get("/accuracy", response_model=AccuracyResponse, tags=["forecast"])
def get_accuracy(
    response: Response,
    service: Annotated[ForecastService, Depends(get_forecast_service)],
    commodity: Slug,
    horizon: Horizon = 1,
    market: Slug | None = None,
) -> AccuracyResponse:
    """Live and backtest accuracy vs both baselines; forecast-vs-actual points for one market."""
    if market is None:
        require_commodity(commodity)
    else:
        require_series(commodity, market)
    backtest, run_id = service.backtest(commodity, horizon)
    response.headers["Cache-Control"] = CACHE
    return AccuracyResponse(
        commodity=commodity,
        horizon=horizon,
        market=market,
        unit=UNIT,
        model=PUBLISHED_MODEL,
        live=service.live(commodity, horizon, market),
        backtest=backtest,
        points=[] if market is None else service.points(commodity, horizon, market, run_id),
    )
