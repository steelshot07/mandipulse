// Typed client for the MandiPulse API. Every request goes through here (Rules.md §3).

import type {
  AccuracyResponse,
  ApiErrorBody,
  BestMandiResponse,
  Commodity,
  District,
  ForecastResponse,
  IngestionStatus,
  Market,
  PriceSeries,
  RainfallImpactResponse,
  SeasonalityResponse,
  VolatilityResponse,
} from './types'

// In development Vite proxies /api to the local backend; in production VITE_API_URL points
// at the deployed API. It is a public URL, never a secret.
const BASE_URL: string = import.meta.env.VITE_API_URL ?? '/api'

export class ApiError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }

  /** 503 "unavailable": stale prices or no forecast yet. Shown as a notice, not an error. */
  get unavailable(): boolean {
    return this.status === 503
  }
}

/** A 503 from the API: stale prices or no forecast yet. A notice, not an error. */
export function isUnavailable(error: unknown): error is ApiError {
  return error instanceof ApiError && error.unavailable
}

type Params = Record<string, string | number | undefined>

export function buildUrl(path: string, params: Params = {}, base: string = BASE_URL): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) query.set(key, String(value))
  }
  const qs = query.toString()
  return `${base.replace(/\/$/, '')}${path}${qs ? `?${qs}` : ''}`
}

function isErrorBody(body: unknown): body is ApiErrorBody {
  if (typeof body !== 'object' || body === null || !('error' in body)) return false
  const error = (body as { error: unknown }).error
  return typeof error === 'object' && error !== null && 'message' in error && 'code' in error
}

export async function getJson<T>(
  path: string,
  params: Params = {},
  init: { signal?: AbortSignal; fetchImpl?: typeof fetch; base?: string } = {},
): Promise<T> {
  const doFetch = init.fetchImpl ?? fetch
  let response: Response
  try {
    response = await doFetch(buildUrl(path, params, init.base), {
      signal: init.signal,
      headers: { Accept: 'application/json' },
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    throw new ApiError(0, 'network_error', 'Could not reach the MandiPulse server.')
  }
  let body: unknown = null
  try {
    body = await response.json()
  } catch {
    // non-JSON body (e.g. a proxy error page): handled below
  }
  if (!response.ok) {
    if (isErrorBody(body)) {
      throw new ApiError(response.status, body.error.code, body.error.message)
    }
    throw new ApiError(response.status, 'http_error', `Request failed (${response.status}).`)
  }
  if (body === null) throw new ApiError(response.status, 'bad_response', 'Empty response.')
  return body as T
}

type Opts = { signal?: AbortSignal }

export const api = {
  commodities: (o?: Opts) => getJson<Commodity[]>('/meta/commodities', {}, o),
  markets: (o?: Opts) => getJson<Market[]>('/meta/markets', {}, o),
  districts: (o?: Opts) => getJson<District[]>('/meta/districts', {}, o),
  prices: (
    p: { commodity: string; market: string; freq?: 'daily' | 'weekly'; from?: string; to?: string },
    o?: Opts,
  ) => getJson<PriceSeries>('/prices', p, o),
  forecast: (p: { commodity: string; market: string }, o?: Opts) =>
    getJson<ForecastResponse>('/forecast', p, o),
  bestMandi: (
    p: { commodity: string; district: string; horizon: number; cost_per_km?: number },
    o?: Opts,
  ) => getJson<BestMandiResponse>('/forecast/best-mandi', p, o),
  accuracy: (p: { commodity: string; horizon: number; market?: string }, o?: Opts) =>
    getJson<AccuracyResponse>('/accuracy', p, o),
  volatility: (p: { commodity: string }, o?: Opts) =>
    getJson<VolatilityResponse>('/analytics/volatility', p, o),
  seasonality: (p: { commodity: string; market: string }, o?: Opts) =>
    getJson<SeasonalityResponse>('/analytics/seasonality', p, o),
  rainfallImpact: (p: { commodity: string; market: string }, o?: Opts) =>
    getJson<RainfallImpactResponse>('/analytics/rainfall-impact', p, o),
  status: (o?: Opts) => getJson<IngestionStatus>('/status/ingestion', {}, o),
}
