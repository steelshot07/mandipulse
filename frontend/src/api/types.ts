// Response types mirroring backend/app/schemas (Pydantic). Dates are ISO strings.

export type IsoDate = string // "2026-11-23"
export type IsoDateTime = string

export interface Commodity {
  slug: string
  name: string
  unit: string
  market_count: number
}

export interface Market {
  slug: string
  name: string
  state: string
  district: string
  lat: number
  lon: number
  commodities: string[]
}

export interface District {
  slug: string
  name: string
  state: string
  lat: number
  lon: number
}

export interface PricePoint {
  date: IsoDate
  modal_price: number | null
  min_price: number | null
  max_price: number | null
  n_reports: number
  is_gap: boolean
  modal_price_filled: number | null
}

export interface PriceSeries {
  commodity: string
  market: string
  freq: 'daily' | 'weekly'
  unit: string
  last_arrival_date: IsoDate | null
  stale: boolean
  points: PricePoint[]
}

export type Signal = 'rising' | 'stable' | 'falling'

export interface Driver {
  key: string
  label: string
  effect_pct: number
}

export interface HorizonForecast {
  horizon: number
  target_week: IsoDate
  p10: number
  p50: number
  p90: number
  change_pct: number
  signal: Signal
  drivers: Driver[]
}

export interface ForecastResponse {
  commodity: string
  market: string
  market_name: string
  unit: string
  made_on_week: IsoDate
  current_price: number
  last_arrival_date: IsoDate | null
  signal_threshold_pct: number
  model: { run_id: number; model_type: string; members: string[]; trained_at: IsoDateTime }
  horizons: HorizonForecast[]
  drivers_note: string
  disclaimer: string
}

export interface MandiOption {
  rank: number
  market: string
  market_name: string
  distance_km: number
  transport_cost: number
  p10: number
  p50: number
  p90: number
  net_price: number
  signal: Signal
}

export interface BestMandiResponse {
  commodity: string
  district: string
  district_name: string
  unit: string
  horizon: number
  made_on_week: IsoDate | null
  target_week: IsoDate | null
  assumptions: {
    cost_per_quintal_km: number
    road_factor: number
    max_distance_km: number
    note: string
  }
  mandis: MandiOption[]
  disclaimer: string
}

export interface MarketVolatility {
  market: string
  market_name: string
  cv_52w: number | null
  cv_all: number | null
  mean_abs_weekly_change_52w: number | null
  rolling_std_4w: number | null
  last_week: IsoDate | null
}

export interface VolatilityResponse {
  commodity: string
  unit: string
  markets: MarketVolatility[]
}

export interface SeasonalityCell {
  year: number
  month: number
  avg_price: number
  index_vs_year_avg: number | null
  n_weeks: number
}

export interface SeasonalityResponse {
  commodity: string
  market: string
  unit: string
  cells: SeasonalityCell[]
  profile: { month: number; avg_index: number; n_years: number }[]
}

export interface LagCorrelation {
  lag_weeks: number
  correlation: number | null
  n: number
  significant: boolean
}

export interface RainfallImpactResponse {
  commodity: string
  market: string
  rainfall_measure: string
  price_measure: string
  lags: LagCorrelation[]
}

export interface IngestionRun {
  id: number
  job: string
  status: 'running' | 'success' | 'failed'
  started_at: IsoDateTime
  finished_at: IsoDateTime | null
  rows_fetched: number
  rows_inserted: number
  rows_quarantined: number
}

export interface SeriesFreshness {
  commodity: string
  market: string
  market_name: string
  last_arrival_date: IsoDate | null
  days_since: number | null
  stale: boolean
}

export interface IngestionStatus {
  last_success_at: IsoDateTime | null
  stale_after_days: number
  runs: IngestionRun[]
  series: SeriesFreshness[]
}

export interface ApiErrorBody {
  error: { code: string; message: string }
}
