// Pure data shaping for charts and cards (unit-tested; no React, no Recharts).

import type { District, ForecastResponse, PricePoint } from '../api/types'
import { parseIsoDate } from './format'

export const COMPARE_COLORS = [
  'var(--mp-compare-1)',
  'var(--mp-compare-2)',
  'var(--mp-compare-3)',
  'var(--mp-compare-4)',
]
export const MAX_COMPARE = 4

export interface ChartRow {
  week: string
  actual: number | null
  p50: number | null
  band: [number, number] | null
  baseline: number | null
}

export interface CompareRow {
  week: string
  [market: string]: number | string | null
}

function addWeeks(iso: string, weeks: number): string {
  const d = parseIsoDate(iso)
  d.setDate(d.getDate() + weeks * 7)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${mm}-${dd}`
}

/**
 * History (observed weekly prices, gaps as null) for `weeks` weeks up to the forecast origin,
 * then the forecast. The origin row starts the forecast line at the current price so the
 * dashed line joins the actual one. Baseline = same week last year (gap-filled price).
 */
export function buildForecastRows(
  points: PricePoint[],
  forecast: ForecastResponse,
  weeks = 26,
): ChartRow[] {
  const byWeek = new Map(points.map((p) => [p.date, p]))
  const origin = forecast.made_on_week
  const rows = new Map<string, ChartRow>()
  for (let i = weeks - 1; i >= 0; i--) {
    const week = addWeeks(origin, -i)
    rows.set(week, {
      week,
      actual: byWeek.get(week)?.modal_price ?? null,
      p50: null,
      band: null,
      baseline: null,
    })
  }
  const start = rows.get(origin)
  if (start) {
    start.p50 = forecast.current_price
    start.band = [forecast.current_price, forecast.current_price]
  }
  for (const h of [...forecast.horizons].sort((a, b) => a.horizon - b.horizon)) {
    const yearAgo = byWeek.get(addWeeks(h.target_week, -52))
    rows.set(h.target_week, {
      week: h.target_week,
      actual: byWeek.get(h.target_week)?.modal_price ?? null, // a week that has since happened
      p50: h.p50,
      band: [h.p10, h.p90],
      baseline: yearAgo?.modal_price_filled ?? null,
    })
  }
  return [...rows.values()].sort((a, b) => a.week.localeCompare(b.week))
}

/** Latest observed weekly price and the one before it (skipping gap weeks). */
export function latestWeeks(points: PricePoint[]): {
  latest: { week: string; price: number }
  previous: { week: string; price: number } | null
} | null {
  const observed = points
    .filter((p) => p.modal_price !== null && !p.is_gap)
    .sort((a, b) => a.date.localeCompare(b.date))
  const last = observed[observed.length - 1]
  if (!last || last.modal_price === null) return null
  const prev = observed[observed.length - 2]
  return {
    latest: { week: last.date, price: last.modal_price },
    previous:
      prev && prev.modal_price !== null ? { week: prev.date, price: prev.modal_price } : null,
  }
}

/** One row per week across several series; missing weeks are null (gaps stay visible). */
export function buildCompareRows(series: { key: string; points: PricePoint[] }[]): CompareRow[] {
  const rows = new Map<string, CompareRow>()
  for (const s of series) {
    for (const p of s.points) {
      const row = rows.get(p.date) ?? { week: p.date }
      row[s.key] = p.modal_price
      rows.set(p.date, row)
    }
  }
  const keys = series.map((s) => s.key)
  return [...rows.values()]
    .map((row) => {
      for (const k of keys) if (!(k in row)) row[k] = null
      return row
    })
    .sort((a, b) => a.week.localeCompare(b.week))
}

/** Great-circle distance in km. */
export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = (x: number) => (x * Math.PI) / 180
  const dLat = rad(lat2 - lat1)
  const dLon = rad(lon2 - lon1)
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(a))
}

/** The district whose headquarters is closest to a point (the default best-mandi origin). */
export function nearestDistrict(
  lat: number,
  lon: number,
  districts: District[],
): District | undefined {
  let best: District | undefined
  let bestKm = Infinity
  for (const d of districts) {
    const km = haversineKm(lat, lon, d.lat, d.lon)
    if (km < bestKm) {
      best = d
      bestKm = km
    }
  }
  return best
}

/** ISO date `years` years before `today` (for price-history requests). */
export function yearsAgo(years: number, today: Date = new Date()): string {
  const d = new Date(today.getFullYear() - years, today.getMonth(), today.getDate())
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${mm}-${dd}`
}
