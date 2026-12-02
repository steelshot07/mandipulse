// Price Explorer: history for up to 4 mandis on one chart, with a ledger table (Design.md §6.2).

import { useQueries } from '@tanstack/react-query'
import { Suspense, useState } from 'react'
import { api } from '../api/client'
import type { PriceSeries } from '../api/types'
import { CompareChart } from '../components/lazyCharts'
import { Card, CardSkeleton, ErrorState, Freshness, Skeleton } from '../components/ui'
import { formatDate, formatPct, formatRelative, formatRupee, pctChange } from '../lib/format'
import { commodityName, useSelection } from '../lib/selection'
import { buildCompareRows, COMPARE_COLORS, MAX_COMPARE, yearsAgo } from '../lib/series'

type Range = '6m' | '1y' | '3y' | 'all'
type Freq = 'weekly' | 'daily'
const RANGES: { key: Range; label: string; years: number }[] = [
  { key: '6m', label: '6 months', years: 0.5 },
  { key: '1y', label: '1 year', years: 1 },
  { key: '3y', label: '3 years', years: 3 },
  { key: 'all', label: 'All', years: 8 },
]

function fromDate(range: Range): string {
  const r = RANGES.find((x) => x.key === range) ?? RANGES[1]
  if (r.years >= 1) return yearsAgo(r.years)
  const d = new Date()
  d.setMonth(d.getMonth() - 6)
  return yearsAgo(0, d)
}

function Chip({
  active,
  color,
  onClick,
  children,
  disabled = false,
}: {
  active: boolean
  color?: string
  onClick: () => void
  children: React.ReactNode
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-[13px] font-medium disabled:opacity-40 ${
        active ? 'border-primary bg-primary-soft text-ink' : 'border-line text-muted'
      }`}
    >
      {color && (
        <span
          aria-hidden="true"
          className="size-3 rounded-full"
          style={{ background: active ? color : 'transparent', border: `2px solid ${color}` }}
        />
      )}
      {children}
    </button>
  )
}

function stats(series: PriceSeries) {
  const observed = series.points.filter((p) => p.modal_price !== null && !p.is_gap)
  const values = observed.map((p) => p.modal_price as number)
  const last = observed[observed.length - 1]
  const prev = observed[observed.length - 2]
  return {
    last: last?.modal_price ?? null,
    change: last && prev ? pctChange(prev.modal_price as number, last.modal_price as number) : null,
    low: values.length ? Math.min(...values) : null,
    high: values.length ? Math.max(...values) : null,
  }
}

function Explorer({ commodity, market }: { commodity: string; market: string }) {
  const sel = useSelection()
  const [selected, setSelected] = useState<string[]>([market])
  const [range, setRange] = useState<Range>('1y')
  const [freq, setFreq] = useState<Freq>('weekly')
  const from = fromDate(freq === 'daily' && range === 'all' ? '3y' : range)

  const queries = useQueries({
    queries: selected.map((m) => ({
      queryKey: ['prices', freq, commodity, m, from],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.prices({ commodity, market: m, freq, from }, { signal }),
      staleTime: 5 * 60_000,
    })),
  })

  const nameOf = (slug: string) => sel.allMarkets.find((m) => m.slug === slug)?.name ?? slug
  const colorOf = (slug: string) => COMPARE_COLORS[selected.indexOf(slug) % COMPARE_COLORS.length]
  const loaded = queries.every((q) => q.isSuccess)
  const failed = queries.find((q) => q.isError)
  const series = selected.flatMap((m, i) => {
    const data = queries[i]?.data
    return data ? [{ key: m, data }] : []
  })
  const rows = buildCompareRows(series.map((s) => ({ key: s.key, points: s.data.points })))
  const primary = queries[0]?.data

  function toggle(slug: string) {
    setSelected((prev) => {
      if (prev.includes(slug)) return prev.length > 1 ? prev.filter((s) => s !== slug) : prev
      return prev.length < MAX_COMPARE ? [...prev, slug] : prev
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1>Price explorer: {commodityName(commodity)}</h1>
        <p className="label mt-1">
          Modal price in ₹/quintal. Compare up to {MAX_COMPARE} mandis on the same scale.
        </p>
      </div>
      {primary && <Freshness last={primary.last_arrival_date} stale={primary.stale} />}

      <Card>
        <fieldset>
          <legend className="label mb-2">Mandis (up to {MAX_COMPARE})</legend>
          <div className="flex flex-wrap gap-2">
            {sel.marketsForCommodity.map((m) => {
              const active = selected.includes(m.slug)
              return (
                <Chip
                  key={m.slug}
                  active={active}
                  color={active ? colorOf(m.slug) : 'var(--mp-border)'}
                  disabled={!active && selected.length >= MAX_COMPARE}
                  onClick={() => toggle(m.slug)}
                >
                  {m.name}
                </Chip>
              )
            })}
          </div>
        </fieldset>
        <div className="mt-3 flex flex-wrap gap-4">
          <fieldset className="flex flex-wrap gap-2">
            <legend className="label mb-2 w-full">Period</legend>
            {RANGES.map((r) => (
              <Chip
                key={r.key}
                active={range === r.key}
                disabled={freq === 'daily' && r.key === 'all'}
                onClick={() => setRange(r.key)}
              >
                {r.label}
              </Chip>
            ))}
          </fieldset>
          <fieldset className="flex flex-wrap gap-2">
            <legend className="label mb-2 w-full">Prices</legend>
            <Chip active={freq === 'weekly'} onClick={() => setFreq('weekly')}>
              Weekly
            </Chip>
            <Chip
              active={freq === 'daily'}
              onClick={() => {
                setFreq('daily')
                if (range === 'all') setRange('3y')
              }}
            >
              Daily
            </Chip>
          </fieldset>
        </div>
      </Card>

      <Card title="Price history">
        {failed ? (
          <ErrorState error={failed.error} onRetry={() => void failed.refetch()} />
        ) : !loaded ? (
          <Skeleton className="h-[280px]" />
        ) : rows.length === 0 ? (
          <p className="text-muted">No prices in this period.</p>
        ) : (
          <Suspense fallback={<Skeleton className="h-[280px]" />}>
            <CompareChart
              rows={rows}
              series={selected.map((m) => ({ key: m, name: nameOf(m), color: colorOf(m) }))}
            />
          </Suspense>
        )}
        {rows.length > 0 && (
          <p className="label mt-2">
            {freq === 'weekly' ? 'Weekly median' : 'Daily'} modal price, {formatDate(rows[0].week)}{' '}
            – {formatDate(rows[rows.length - 1].week)}. Breaks in a line are weeks with no reports.
          </p>
        )}
      </Card>

      <Card title="Summary">
        {!loaded ? (
          <Skeleton className="h-32" />
        ) : (
          <div className="-mx-4 overflow-x-auto px-4">
            <table className="num w-full min-w-[520px] text-left [&_td]:whitespace-nowrap">
              <thead className="sticky top-0">
                <tr className="label border-b border-line">
                  <th className="sticky left-0 bg-surface py-2 pr-3 font-medium">Mandi</th>
                  <th className="py-2 pr-3 text-right font-medium">Latest</th>
                  <th className="py-2 pr-3 text-right font-medium">
                    vs {freq === 'weekly' ? 'week' : 'day'} before
                  </th>
                  <th className="py-2 pr-3 text-right font-medium">Period low</th>
                  <th className="py-2 pr-3 text-right font-medium">Period high</th>
                  <th className="py-2 text-right font-medium">Last report</th>
                </tr>
              </thead>
              <tbody>
                {series.map((s) => {
                  const st = stats(s.data)
                  return (
                    <tr key={s.key} className="border-b border-line last:border-0">
                      <td className="sticky left-0 bg-surface py-2 pr-3">
                        <span
                          aria-hidden="true"
                          className="mr-2 inline-block size-2.5 rounded-full"
                          style={{ background: colorOf(s.key) }}
                        />
                        {nameOf(s.key)}
                      </td>
                      <td className="py-2 pr-3 text-right font-semibold">{formatRupee(st.last)}</td>
                      <td className="py-2 pr-3 text-right">{formatPct(st.change)}</td>
                      <td className="py-2 pr-3 text-right">{formatRupee(st.low)}</td>
                      <td className="py-2 pr-3 text-right">{formatRupee(st.high)}</td>
                      <td className="py-2 text-right">
                        {formatRelative(s.data.last_arrival_date).split(' (')[0]}
                        {s.data.stale && <span className="label block text-warning">Stale</span>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}

export default function ExplorerPage() {
  const sel = useSelection()
  if (sel.allMarkets.length === 0) return <CardSkeleton lines={8} />
  // Re-mount when the global selection changes, so the compare list starts from it.
  return (
    <Explorer
      key={`${sel.commodity}-${sel.market}`}
      commodity={sel.commodity}
      market={sel.market}
    />
  )
}
