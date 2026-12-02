import { describe, expect, it } from 'vitest'
import {
  daysBetween,
  formatDate,
  formatKm,
  formatPct,
  formatPricePerQuintal,
  formatRelative,
  formatRupee,
  formatRupeeCompact,
  formatWeek,
  outlookSentence,
  parseIsoDate,
  pctChange,
} from './format'

const MINUS = '−'

describe('rupees', () => {
  it('uses Indian digit grouping and whole rupees', () => {
    expect(formatRupee(123450)).toBe('₹1,23,450')
    expect(formatRupee(2340.6)).toBe('₹2,341')
    expect(formatRupee(950)).toBe('₹950')
    expect(formatRupee(12345678)).toBe('₹1,23,45,678')
  })
  it('uses a real minus sign and a dash for missing values', () => {
    expect(formatRupee(-26)).toBe(`${MINUS}₹26`)
    expect(formatRupee(null)).toBe('–')
    expect(formatRupee(Number.NaN)).toBe('–')
  })
  it('adds the unit once', () => {
    expect(formatPricePerQuintal(2340)).toBe('₹2,340 /quintal')
  })
  it('compacts axis labels', () => {
    expect(formatRupeeCompact(950)).toBe('₹950')
    expect(formatRupeeCompact(2340)).toBe('₹2.3k')
    expect(formatRupeeCompact(3000)).toBe('₹3k')
    expect(formatRupeeCompact(12400)).toBe('₹12k')
    expect(formatRupeeCompact(150000)).toBe('₹1.5L')
  })
})

describe('percent', () => {
  it('signs with + and a real minus, one decimal', () => {
    expect(formatPct(12.44)).toBe('+12.4%')
    expect(formatPct(-8.1)).toBe(`${MINUS}8.1%`)
    expect(formatPct(0.04)).toBe('0.0%')
    expect(formatPct(-0.04)).toBe('0.0%')
    expect(formatPct(5, 0)).toBe('+5%')
    expect(formatPct(null)).toBe('–')
  })
  it('computes change from a base', () => {
    expect(pctChange(100, 112.4)).toBeCloseTo(12.4)
  })
})

describe('dates', () => {
  it('parses ISO dates as local calendar days', () => {
    const d = parseIsoDate('2026-11-23')
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 10, 23])
  })
  it('formats days and weeks', () => {
    expect(formatDate('2026-11-24')).toBe('24 Nov 2026')
    expect(formatDate(null)).toBe('–')
    expect(formatWeek('2026-11-23')).toBe('Week of 23 Nov')
  })
  it('formats relative + absolute', () => {
    const today = new Date(2026, 10, 26)
    expect(formatRelative('2026-11-26', today)).toBe('today (26 Nov 2026)')
    expect(formatRelative('2026-11-25', today)).toBe('yesterday (25 Nov 2026)')
    expect(formatRelative('2026-11-24', today)).toBe('2 days ago (24 Nov 2026)')
    expect(formatRelative('2026-11-12', today)).toBe('2 weeks ago (12 Nov 2026)')
    expect(formatRelative(null, today)).toBe('never')
  })
  it('counts days across a DST-free calendar', () => {
    expect(daysBetween(new Date(2026, 0, 31), new Date(2026, 2, 1))).toBe(29)
  })
})

describe('copy', () => {
  it('formats km with grouping', () => {
    expect(formatKm(1234.4)).toBe('1,234 km')
  })
  it('writes the outlook in plain English', () => {
    expect(outlookSentence('Onion', 'Lasalgaon', 12.4, 2, 'rising')).toBe(
      'Onion at Lasalgaon is expected to rise about 12% over the next 2 weeks.',
    )
    expect(outlookSentence('Tomato', 'Kolar', -18.2, 4, 'falling')).toBe(
      'Tomato at Kolar is expected to fall about 18% over the next 4 weeks.',
    )
    expect(outlookSentence('Potato', 'Agra', -1.6, 1, 'stable')).toBe(
      `Potato at Agra is expected to stay about the same next week (${MINUS}1.6%).`,
    )
    // Exactly on the threshold after rounding: follow the API's signal, not the rounded %.
    expect(outlookSentence('Onion', 'Lasalgaon', -10.0, 4, 'falling')).toBe(
      'Onion at Lasalgaon is expected to fall about 10% over the next 4 weeks.',
    )
  })
})
