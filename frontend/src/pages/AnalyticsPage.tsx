// Analytics (Design.md §6.3): seasonality heatmap, rainfall lag chart, volatility, findings.

import { Suspense } from 'react'
import { useRainfallImpact, useSeasonality, useVolatility } from '../api/queries'
import type { SeasonalityCell } from '../api/types'
import { LagChart } from '../components/lazyCharts'
import { Card, CardSkeleton, EmptyState, ErrorState, Skeleton } from '../components/ui'
import { formatPct, formatRupee, monthName } from '../lib/format'
import { commodityName, useSelection } from '../lib/selection'

// Refreshed by hand each release from docs/Findings.md (PRD F3).
const FINDINGS: Record<string, string[]> = {
  onion: [
    'Prices swing about 3× within a typical year: lowest in April after the rabi harvest, highest in November before the kharif crop arrives.',
    'The Nashik-belt mandis move almost as one (correlation 0.80 between their weekly changes), so price differences between them are usually small.',
    'Above-normal rain near Nashik-belt mandis has been followed by higher prices about 4 weeks later. This is a correlation, not proof of cause.',
  ],
  tomato: [
    'Tomato is the most volatile of the three: the price moves 17% in a typical week, and by more than 25% in about 1 week in 5.',
    'Prices swing about 3× within a year: lowest in March, highest in July.',
    'Local rainfall shows no clear link with later tomato prices.',
  ],
  potato: [
    'Potato is the calmest: about 5% in a typical week, and rarely more than 25%.',
    'Agra, Delhi (Azadpur) and Kolkata barely move together (correlation 0.25), because they draw on different supply chains.',
    'Prices are lowest around February and highest around November (about 2× apart).',
  ],
}

function heatColor(index: number | null, min: number, max: number): string {
  if (index === null) return 'transparent'
  const t = max > min ? (index - min) / (max - min) : 0.5
  const pct = Math.round(8 + t * 82)
  return `color-mix(in srgb, var(--mp-primary) ${pct}%, var(--mp-surface))`
}

function Heatmap({ cells }: { cells: SeasonalityCell[] }) {
  const years = [...new Set(cells.map((c) => c.year))].sort()
  const byKey = new Map(cells.map((c) => [`${c.year}-${c.month}`, c]))
  const indices = cells.flatMap((c) => (c.index_vs_year_avg === null ? [] : [c.index_vs_year_avg]))
  const min = Math.min(...indices)
  const max = Math.max(...indices)
  return (
    <div className="-mx-4 overflow-x-auto px-4">
      <table className="num w-full min-w-[520px] border-separate border-spacing-0.5 text-center text-[12px]">
        <thead>
          <tr className="label">
            <th className="sticky left-0 bg-surface pr-2 text-left font-medium">Year</th>
            {Array.from({ length: 12 }, (_, i) => (
              <th key={i} className="font-medium">
                {monthName(i + 1)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {years.map((y) => (
            <tr key={y}>
              <th className="label sticky left-0 bg-surface pr-2 text-left font-medium">{y}</th>
              {Array.from({ length: 12 }, (_, i) => {
                const c = byKey.get(`${y}-${i + 1}`)
                const idx = c?.index_vs_year_avg ?? null
                const dark = idx !== null && max > min && (idx - min) / (max - min) > 0.55
                return (
                  <td
                    key={i}
                    title={
                      c
                        ? `${monthName(i + 1)} ${y}: ${formatRupee(c.avg_price)} average` +
                          (idx !== null ? `, ${formatPct((idx - 1) * 100, 0)} vs that year` : '')
                        : `${monthName(i + 1)} ${y}: no data`
                    }
                    className={`h-8 rounded ${dark ? 'text-white' : 'text-ink'}`}
                    style={{ background: heatColor(idx, min, max) }}
                  >
                    {idx === null ? '' : idx.toFixed(1)}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function AnalyticsPage() {
  const sel = useSelection()
  const name = commodityName(sel.commodity)
  const seasonality = useSeasonality(sel.commodity, sel.market)
  const rain = useRainfallImpact(sel.commodity, sel.market)
  const volatility = useVolatility(sel.commodity)

  return (
    <div className="flex flex-col gap-4">
      <h1>
        Analytics: {name} at {sel.marketName}
      </h1>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Seasonality">
          {seasonality.isPending ? (
            <Skeleton className="h-64" />
          ) : seasonality.isError ? (
            <ErrorState error={seasonality.error} onRetry={() => void seasonality.refetch()} />
          ) : seasonality.data.cells.length === 0 ? (
            <EmptyState>Not enough history for a seasonal pattern yet.</EmptyState>
          ) : (
            <>
              <Heatmap cells={seasonality.data.cells} />
              <p className="label mt-2">
                Each cell is that month's average price divided by the year's average: 1.5 means 50%
                above the year's average. Stronger green = pricier.
              </p>
            </>
          )}
        </Card>

        <Card title="Rainfall and later prices">
          {rain.isPending ? (
            <Skeleton className="h-60" />
          ) : rain.isError ? (
            <ErrorState error={rain.error} onRetry={() => void rain.refetch()} />
          ) : rain.data.lags.every((l) => l.correlation === null) ? (
            <EmptyState>Not enough rainfall and price data for this mandi.</EmptyState>
          ) : (
            <>
              <Suspense fallback={<Skeleton className="h-60" />}>
                <LagChart lags={rain.data.lags} />
              </Suspense>
              <p className="label mt-2">
                Correlation between {rain.data.rainfall_measure} and {rain.data.price_measure}, for
                each delay. Green bars are statistically significant (about 95%); grey ones could be
                chance. Correlation isn't proof of cause.
              </p>
            </>
          )}
        </Card>
      </div>

      <Card title={`Key findings: ${name}`}>
        <ul className="flex list-disc flex-col gap-2 pl-5">
          {(FINDINGS[sel.commodity] ?? []).map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      </Card>

      <Card title={`Volatility: ${name} mandis`}>
        {volatility.isPending ? (
          <CardSkeleton />
        ) : volatility.isError ? (
          <ErrorState error={volatility.error} onRetry={() => void volatility.refetch()} />
        ) : (
          <div className="-mx-4 overflow-x-auto px-4">
            <table className="num w-full min-w-[440px] text-left [&_td]:whitespace-nowrap">
              <thead>
                <tr className="label border-b border-line">
                  <th className="sticky left-0 bg-surface py-2 pr-3 font-medium">Mandi</th>
                  <th className="py-2 pr-3 text-right font-medium">Typical weekly move</th>
                  <th className="py-2 text-right font-medium">Spread over the year</th>
                </tr>
              </thead>
              <tbody>
                {volatility.data.markets.map((m) => (
                  <tr
                    key={m.market}
                    className={`border-b border-line last:border-0 ${m.market === sel.market ? 'font-semibold' : ''}`}
                  >
                    <td className="sticky left-0 bg-surface py-2 pr-3">{m.market_name}</td>
                    <td className="py-2 pr-3 text-right">
                      {m.mean_abs_weekly_change_52w === null
                        ? '–'
                        : `${(m.mean_abs_weekly_change_52w * 100).toFixed(1)}%`}
                    </td>
                    <td className="py-2 text-right">
                      {m.cv_52w === null ? '–' : `${(m.cv_52w * 100).toFixed(0)}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="label mt-2">
              Last 52 weeks. Typical weekly move = average size of the week-on-week change. Spread =
              standard deviation as a share of the average price.
            </p>
          </div>
        )}
      </Card>
    </div>
  )
}
