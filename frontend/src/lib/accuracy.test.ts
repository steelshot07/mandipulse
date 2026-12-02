import { describe, expect, it } from 'vitest'
import type { AccuracyPoint, AccuracyResponse, Scores } from '../api/types'
import {
  buildReplayRows,
  compareCells,
  defaultSource,
  modelsFor,
  replayStats,
  windowStart,
} from './accuracy'
import { formatRatio, formatShare } from './format'

function scores(mape: number | null, mase: number | null = null): Scores {
  return { n: 10, mape, mase, rel_mae_naive: null, coverage: null }
}

function response(liveWeeks: number, withBacktest = true): AccuracyResponse {
  return {
    commodity: 'onion',
    horizon: 1,
    market: null,
    unit: 'Rs/quintal',
    model: 'ensemble',
    live: {
      weeks: liveWeeks,
      first_week: liveWeeks ? '2026-11-30' : null,
      last_week: liveWeeks ? '2026-12-21' : null,
      models: liveWeeks ? { ensemble: scores(0.2) } : {},
    },
    backtest: withBacktest
      ? {
          run_id: 12,
          window_end_week: '2026-11-16',
          weeks: 52,
          models: { ensemble: scores(0.1) },
        }
      : null,
    points: [],
  }
}

function point(
  source: 'live' | 'backtest',
  week: string,
  actual: number,
  band: [number, number] | null = [900, 1100],
): AccuracyPoint {
  return {
    source,
    market: 'lasalgaon',
    made_on_week: week,
    target_week: week,
    p10: band ? band[0] : null,
    p50: 1000,
    p90: band ? band[1] : null,
    actual,
  }
}

describe('which scores to show', () => {
  it('uses backtest until 4 weeks of live forecasts are scored', () => {
    expect(defaultSource(response(0))).toBe('backtest')
    expect(defaultSource(response(3))).toBe('backtest')
    expect(defaultSource(response(4))).toBe('live')
    expect(defaultSource(response(1, false))).toBe('live')
    expect(modelsFor(response(4), 'backtest').ensemble.mape).toBe(0.1)
    expect(modelsFor(response(0, false), 'backtest')).toEqual({})
  })
})

describe('scorecard cells', () => {
  it('bolds the lowest value, model first then the two baselines', () => {
    const models = {
      ensemble: scores(0.11, 0.6),
      naive: scores(0.12, 0.7),
      seasonal_naive: scores(0.3, 1),
    }
    expect(compareCells(models, 'ensemble', 'mape').map((c) => [c.key, c.best])).toEqual([
      ['ensemble', true],
      ['naive', false],
      ['seasonal_naive', false],
    ])
    const naiveWins = { ...models, naive: scores(0.05) }
    expect(compareCells(naiveWins, 'ensemble', 'mape').find((c) => c.best)?.key).toBe('naive')
  })
  it('marks nothing when fewer than two values exist, and all tied values', () => {
    expect(compareCells({ ensemble: scores(0.1) }, 'ensemble', 'mape').some((c) => c.best)).toBe(
      false,
    )
    const tie = { ensemble: scores(0.1), naive: scores(0.1) }
    expect(compareCells(tie, 'ensemble', 'mape').map((c) => c.best)).toEqual([true, true, false])
    // 0.3912 and 0.3898 both show as 0.39: both bold, not just the lower raw value.
    const shownTie = { ensemble: scores(null, 0.3912), naive: scores(null, 0.3898) }
    expect(compareCells(shownTie, 'ensemble', 'mase').map((c) => c.best)).toEqual([
      true,
      true,
      false,
    ])
  })
  it('formats shares and ratios', () => {
    expect(formatShare(0.1123)).toBe('11.2%')
    expect(formatShare(0.8, 0)).toBe('80%')
    expect(formatShare(null)).toBe('–')
    expect(formatRatio(0.624)).toBe('0.62')
    expect(formatRatio(null)).toBe('–')
  })
  it('finds the first week of a backtest window', () => {
    expect(windowStart('2026-11-16', 52)).toBe('2025-11-24')
    expect(windowStart('2026-11-16', 1)).toBe('2026-11-16')
  })
})

describe('replay rows', () => {
  it('sorts by week, prefers live over backtest, and checks the range', () => {
    const rows = buildReplayRows([
      point('live', '2026-12-07', 1200),
      point('backtest', '2026-11-30', 950),
      point('backtest', '2026-12-07', 1000),
      point('backtest', '2026-11-23', 1000, null),
    ])
    expect(rows.map((r) => [r.week, r.source, r.inside])).toEqual([
      ['2026-11-23', 'backtest', null],
      ['2026-11-30', 'backtest', true],
      ['2026-12-07', 'live', false],
    ])
    expect(replayStats(rows)).toEqual({
      live: 1,
      backtest: 2,
      withBand: 2,
      inside: 1,
      first: '2026-11-23',
      last: '2026-12-07',
      liveFrom: '2026-12-07',
    })
  })
  it('has no live marker when every week is live or there are no rows', () => {
    expect(replayStats(buildReplayRows([point('live', '2026-12-07', 1000)])).liveFrom).toBeNull()
    expect(replayStats([]).first).toBeNull()
  })
})
