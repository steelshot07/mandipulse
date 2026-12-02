// Accuracy page logic (Design.md §6.3): which scores to show, best-per-cell, replay rows.

import type { AccuracyPoint, AccuracyResponse, IsoDate, Scores } from '../api/types'

/** Below this many weeks of live forecasts, the page leads with backtest scores. */
export const MIN_LIVE_WEEKS = 4
export const TARGET_COVERAGE = 0.8

export type ScoreSource = 'live' | 'backtest'
export type Metric = 'mape' | 'mase'

export const BASELINES = [
  { key: 'naive', label: "Last week's price" },
  { key: 'seasonal_naive', label: 'Same week last year' },
] as const

/** Live once 4 weeks are scored (or when there is no backtest); backtest until then. */
export function defaultSource(r: AccuracyResponse | undefined): ScoreSource {
  if (!r || r.live.weeks >= MIN_LIVE_WEEKS || !r.backtest) return 'live'
  return 'backtest'
}

export function modelsFor(r: AccuracyResponse, source: ScoreSource): Record<string, Scores> {
  return source === 'live' ? r.live.models : (r.backtest?.models ?? {})
}

export interface ScoreCell {
  key: string
  value: number | null
  best: boolean
}

// Precision the page shows each metric at: MAPE as 11.2% (3 decimals), MASE as 0.62.
const SHOWN_DECIMALS: Record<Metric, number> = { mape: 3, mase: 2 }

/**
 * The model and both baselines on one metric. The lowest value, as displayed, is marked best,
 * so two values that look the same are both bold.
 */
export function compareCells(
  models: Record<string, Scores>,
  model: string,
  metric: Metric,
): ScoreCell[] {
  const keys = [model, ...BASELINES.map((b) => b.key)]
  const scale = 10 ** SHOWN_DECIMALS[metric]
  const values = keys.map((k) => models[k]?.[metric] ?? null)
  const shown = values.map((v) => (v === null ? null : Math.round(v * scale)))
  const present = shown.filter((v): v is number => v !== null)
  const min = present.length >= 2 ? Math.min(...present) : null
  return keys.map((key, i) => ({ key, value: values[i], best: min !== null && shown[i] === min }))
}

/** First week of a backtest window that ends at `end` and spans `weeks` weeks. */
export function windowStart(end: IsoDate, weeks: number): IsoDate {
  const [y, m, d] = end.split('-').map(Number)
  const start = new Date(Date.UTC(y, m - 1, d - 7 * (weeks - 1)))
  return start.toISOString().slice(0, 10)
}

export interface ReplayRow {
  week: IsoDate // the week that was forecast
  band: [number, number] | null
  p50: number
  actual: number
  source: ScoreSource
  inside: boolean | null // actual inside P10–P90; null when the band is missing
}

/** One row per forecast week, oldest first; a live forecast replaces a backtest one. */
export function buildReplayRows(points: AccuracyPoint[]): ReplayRow[] {
  const byWeek = new Map<IsoDate, ReplayRow>()
  for (const p of points) {
    if (byWeek.get(p.target_week)?.source === 'live') continue
    const band: [number, number] | null = p.p10 !== null && p.p90 !== null ? [p.p10, p.p90] : null
    byWeek.set(p.target_week, {
      week: p.target_week,
      band,
      p50: p.p50,
      actual: p.actual,
      source: p.source,
      inside: band ? p.actual >= band[0] && p.actual <= band[1] : null,
    })
  }
  return [...byWeek.values()].sort((a, b) => a.week.localeCompare(b.week))
}

export interface ReplayStats {
  live: number
  backtest: number
  withBand: number
  inside: number
  first: IsoDate | null
  last: IsoDate | null
  liveFrom: IsoDate | null // first live week, when backtest weeks come before it
}

export function replayStats(rows: ReplayRow[]): ReplayStats {
  const live = rows.filter((r) => r.source === 'live')
  const firstLive = live[0]?.week ?? null
  return {
    live: live.length,
    backtest: rows.length - live.length,
    withBand: rows.filter((r) => r.inside !== null).length,
    inside: rows.filter((r) => r.inside).length,
    first: rows[0]?.week ?? null,
    last: rows[rows.length - 1]?.week ?? null,
    liveFrom: firstLive !== null && rows[0]?.source === 'backtest' ? firstLive : null,
  }
}
