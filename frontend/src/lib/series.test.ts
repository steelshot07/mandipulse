import { describe, expect, it } from 'vitest'
import type { ForecastResponse, Market, PricePoint } from '../api/types'
import { resolveCommodity, resolveMarket } from './selection'
import { buildCompareRows, buildForecastRows, latestWeeks, nearestDistrict } from './series'

function pt(date: string, price: number | null, filled: number | null = price): PricePoint {
  return {
    date,
    modal_price: price,
    min_price: price,
    max_price: price,
    n_reports: price === null ? 0 : 3,
    is_gap: price === null,
    modal_price_filled: filled,
  }
}

const forecast: ForecastResponse = {
  commodity: 'onion',
  market: 'lasalgaon',
  market_name: 'Lasalgaon',
  unit: '₹/quintal',
  made_on_week: '2026-11-23',
  current_price: 3800,
  last_arrival_date: '2026-11-29',
  signal_threshold_pct: 10,
  model: { run_id: 16, model_type: 'ensemble', members: ['lightgbm', 'ets'], trained_at: '' },
  horizons: [2, 1].map((h) => ({
    horizon: h,
    target_week: h === 1 ? '2026-11-30' : '2026-12-07',
    p10: 3000 + h,
    p50: 3500 + h,
    p90: 4000 + h,
    change_pct: -5,
    signal: 'stable' as const,
    drivers: [],
  })),
  drivers_note: '',
  disclaimer: '',
}

describe('buildForecastRows', () => {
  const points = [
    pt('2025-12-01', 2000), // 52 weeks before the 1-week target
    pt('2026-11-09', 3600),
    pt('2026-11-16', null, 3600), // gap week
    pt('2026-11-23', 3800),
    pt('2026-11-30', 3700), // partial week that has since been reported
  ]
  const rows = buildForecastRows(points, forecast, 3)

  it('covers N history weeks then the forecast, in order', () => {
    expect(rows.map((r) => r.week)).toEqual([
      '2026-11-09',
      '2026-11-16',
      '2026-11-23',
      '2026-11-30',
      '2026-12-07',
    ])
  })
  it('keeps gaps as null actuals and starts the forecast at the current price', () => {
    expect(rows[1].actual).toBeNull()
    expect(rows[2]).toMatchObject({ actual: 3800, p50: 3800, band: [3800, 3800] })
  })
  it('puts the band, P50, any later actual and last-year baseline on target weeks', () => {
    expect(rows[3]).toMatchObject({ actual: 3700, p50: 3501, band: [3001, 4001], baseline: 2000 })
    expect(rows[4]).toMatchObject({ actual: null, p50: 3502, baseline: null })
  })
})

describe('latestWeeks', () => {
  it('skips gap weeks for the latest and previous prices', () => {
    const w = latestWeeks([pt('2026-11-09', 3600), pt('2026-11-16', null), pt('2026-11-23', 3800)])
    expect(w).toEqual({
      latest: { week: '2026-11-23', price: 3800 },
      previous: { week: '2026-11-09', price: 3600 },
    })
    expect(latestWeeks([pt('2026-11-16', null)])).toBeNull()
  })
})

describe('buildCompareRows', () => {
  it('aligns series by week and fills missing weeks with null', () => {
    const rows = buildCompareRows([
      { key: 'a', points: [pt('2026-11-09', 1), pt('2026-11-16', 2)] },
      { key: 'b', points: [pt('2026-11-16', 5)] },
    ])
    expect(rows).toEqual([
      { week: '2026-11-09', a: 1, b: null },
      { week: '2026-11-16', a: 2, b: 5 },
    ])
  })
})

describe('nearestDistrict', () => {
  it('picks the closest headquarters', () => {
    const districts = [
      { slug: 'nashik', name: 'Nashik', state: 'MH', lat: 19.997, lon: 73.79 },
      { slug: 'agra', name: 'Agra', state: 'UP', lat: 27.177, lon: 78.008 },
    ]
    expect(nearestDistrict(20.15, 74.233, districts)?.slug).toBe('nashik') // Lasalgaon
    expect(nearestDistrict(28.7, 77.17, districts)?.slug).toBe('agra') // Azadpur
    expect(nearestDistrict(0, 0, [])).toBeUndefined()
  })
})

describe('selection', () => {
  const markets: Market[] = [
    {
      slug: 'lasalgaon',
      name: 'Lasalgaon',
      state: '',
      district: '',
      lat: 0,
      lon: 0,
      commodities: ['onion'],
    },
    {
      slug: 'azadpur',
      name: 'Azadpur',
      state: '',
      district: '',
      lat: 0,
      lon: 0,
      commodities: ['tomato', 'potato'],
    },
    {
      slug: 'agra',
      name: 'Agra',
      state: '',
      district: '',
      lat: 0,
      lon: 0,
      commodities: ['potato'],
    },
  ]
  it('falls back to a valid commodity and market', () => {
    expect(resolveCommodity('garlic')).toBe('onion')
    expect(resolveCommodity('potato')).toBe('potato')
    expect(resolveMarket('potato', 'azadpur', markets)).toBe('azadpur')
    expect(resolveMarket('potato', 'lasalgaon', markets)).toBe('agra') // doesn't trade potato
    expect(resolveMarket('tomato', null, markets)).toBe('azadpur') // default kolar missing
    expect(resolveMarket('onion', 'BAD SLUG', undefined)).toBe('lasalgaon')
  })
})
