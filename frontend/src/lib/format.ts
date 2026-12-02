// All ₹, number and date formatting (Design.md §4). Components never format by hand.

const MINUS = '−' // real minus sign
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 })

/** ₹1,23,450 (Indian grouping, whole rupees). */
export function formatRupee(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '–'
  const sign = value < 0 ? MINUS : ''
  return `${sign}₹${inr.format(Math.abs(Math.round(value)))}`
}

/** ₹2,340 /quintal */
export function formatPricePerQuintal(value: number | null | undefined): string {
  return `${formatRupee(value)} /quintal`
}

/** Compact axis label: ₹950, ₹2.3k, ₹12k, ₹1.2L. */
export function formatRupeeCompact(value: number): string {
  const abs = Math.abs(value)
  const sign = value < 0 ? MINUS : ''
  if (abs >= 100_000) return `${sign}₹${trim(abs / 100_000)}L`
  if (abs >= 1_000) return `${sign}₹${trim(abs / 1_000)}k`
  return `${sign}₹${Math.round(abs)}`
}

function trim(n: number): string {
  return n >= 10 ? String(Math.round(n)) : n.toFixed(1).replace(/\.0$/, '')
}

/** +12.4% / −8.1% / 0.0% from a percentage value (12.4 = 12.4%). */
export function formatPct(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '–'
  const rounded = Number(value.toFixed(digits))
  if (rounded === 0) return `${(0).toFixed(digits)}%`
  const sign = rounded > 0 ? '+' : MINUS
  return `${sign}${Math.abs(rounded).toFixed(digits)}%`
}

/** Unsigned share from a fraction: 0.112 → "11.2%" (errors, coverage). */
export function formatShare(fraction: number | null | undefined, digits = 1): string {
  if (fraction === null || fraction === undefined || !Number.isFinite(fraction)) return '–'
  return `${(fraction * 100).toFixed(digits)}%`
}

/** A plain ratio such as MASE: 0.624 → "0.62". */
export function formatRatio(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '–'
  return value.toFixed(2)
}

/** Percentage change from `from` to `to` (as a percentage, e.g. 12.4). */
export function pctChange(from: number, to: number): number {
  return (to / from - 1) * 100
}

/** Parse "2026-11-23" as a local calendar date (no timezone shift). */
export function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, d)
}

/** 24 Nov 2026 */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '–'
  const d = parseIsoDate(iso)
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`
}

/** 24 Nov (axis labels) */
export function formatDayMonth(iso: string): string {
  const d = parseIsoDate(iso)
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`
}

/** Week of 23 Nov */
export function formatWeek(iso: string): string {
  return `Week of ${formatDayMonth(iso)}`
}

export function monthName(month: number): string {
  return MONTHS[month - 1] ?? ''
}

/** Whole days between two calendar dates (b − a). */
export function daysBetween(a: Date, b: Date): number {
  const utc = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
  return Math.round((utc(b) - utc(a)) / 86_400_000)
}

/** "2 days ago (24 Nov 2026)", "today (30 Nov 2026)". */
export function formatRelative(iso: string | null | undefined, today: Date = new Date()): string {
  if (!iso) return 'never'
  const days = daysBetween(parseIsoDate(iso), today)
  const rel =
    days <= 0 ? 'today' : days === 1 ? 'yesterday' : days < 7 ? `${days} days ago` : weeksAgo(days)
  return `${rel} (${formatDate(iso)})`
}

function weeksAgo(days: number): string {
  const weeks = Math.floor(days / 7)
  return weeks === 1 ? '1 week ago' : `${weeks} weeks ago`
}

/** 30 Nov 2026, 20:00 (local time) for timestamps. */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '–'
  const d = new Date(iso)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${hh}:${mm}`
}

export function formatKm(km: number): string {
  return `${inr.format(Math.round(km))} km`
}

/**
 * Plain-English outlook sentence (Design.md §10). The direction comes from the API's signal,
 * so the sentence always agrees with the badge (the % shown is rounded; the signal isn't).
 */
export function outlookSentence(
  commodity: string,
  market: string,
  changePct: number,
  weeks: number,
  signal: 'rising' | 'stable' | 'falling',
): string {
  const span = weeks === 1 ? 'next week' : `over the next ${weeks} weeks`
  if (signal === 'stable') {
    return `${commodity} at ${market} is expected to stay about the same ${span} (${formatPct(changePct)}).`
  }
  const dir = signal === 'rising' ? 'rise' : 'fall'
  const size = Math.max(1, Math.round(Math.abs(changePct)))
  return `${commodity} at ${market} is expected to ${dir} about ${size}% ${span}.`
}
