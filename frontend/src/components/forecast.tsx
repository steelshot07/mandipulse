// Forecast building blocks shared by Home and Forecast (Design.md §7).

import { Suspense, useState } from 'react'
import { Link } from 'react-router'
import { isUnavailable } from '../api/client'
import { useBestMandi, useDistricts } from '../api/queries'
import type { Driver, ForecastResponse, HorizonForecast, PricePoint } from '../api/types'
import {
  formatDayMonth,
  formatKm,
  formatPct,
  formatPricePerQuintal,
  formatRupee,
  formatWeek,
  pctChange,
} from '../lib/format'
import { buildForecastRows, latestWeeks, nearestDistrict } from '../lib/series'
import { useDebounced } from '../lib/useDebounced'
import { ForecastChart } from './lazyCharts'
import { Card, ErrorState, Freshness, SignalBadge, Skeleton } from './ui'

/** Forecast missing: a calm notice for 503 (stale/none yet), an error with retry otherwise. */
export function ForecastUnavailable({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <Card title="Forecast">
      {isUnavailable(error) ? (
        <p className="text-muted">{error.message} Forecasts are refreshed every Monday morning.</p>
      ) : (
        <ErrorState error={error} onRetry={onRetry} />
      )}
    </Card>
  )
}

/** Hero card: latest weekly price, past week-on-week change, and the forecast signal. */
export function PriceCard({
  title,
  points,
  lastArrival,
  stale,
  forecastHorizon,
}: {
  title: string
  points: PricePoint[]
  lastArrival: string | null
  stale: boolean
  forecastHorizon?: HorizonForecast
}) {
  const weeks = latestWeeks(points)
  return (
    <Card>
      <p className="label tracking-wide uppercase">{title}</p>
      {weeks ? (
        <>
          <p className="num mt-1 font-heading text-[32px] leading-10 font-bold">
            {formatRupee(weeks.latest.price)}{' '}
            <span className="text-[15px] font-normal text-muted">/quintal</span>
          </p>
          <p className="label num">
            {formatWeek(weeks.latest.week)}
            {weeks.previous &&
              ` · ${formatPct(pctChange(weeks.previous.price, weeks.latest.price))} vs the week before`}
          </p>
        </>
      ) : (
        <p className="mt-2 text-muted">No prices reported yet.</p>
      )}
      {forecastHorizon && (
        <div className="mt-3">
          <SignalBadge
            signal={forecastHorizon.signal}
            note={`forecast, next ${forecastHorizon.horizon} weeks`}
          />
        </div>
      )}
      <div className="mt-3">
        <Freshness last={lastArrival} stale={stale} />
      </div>
    </Card>
  )
}

/** Chart card: history + forecast band, with an optional "same week last year" line. */
export function ForecastChartCard({
  points,
  forecast,
  allowBaseline = false,
  title = '4-week outlook',
  children,
}: {
  points: PricePoint[]
  forecast: ForecastResponse
  allowBaseline?: boolean
  title?: string
  children?: React.ReactNode
}) {
  const [showBaseline, setShowBaseline] = useState(false)
  const rows = buildForecastRows(points, forecast)
  return (
    <Card
      title={title}
      action={
        allowBaseline && (
          <label className="flex min-h-11 items-center gap-2 text-[13px] font-medium text-muted">
            <input
              type="checkbox"
              className="size-4 accent-[var(--mp-primary)]"
              checked={showBaseline}
              onChange={(e) => setShowBaseline(e.target.checked)}
            />
            Same week last year
          </label>
        )
      }
    >
      {children}
      <Suspense fallback={<Skeleton className="h-[260px]" />}>
        <ForecastChart rows={rows} origin={forecast.made_on_week} showBaseline={showBaseline} />
      </Suspense>
      <p className="label mt-2">
        ₹/quintal, weekly. Solid: actual price. Dashed: forecast middle (P50). Shaded: likely range
        (P10–P90). Forecast made from the week of {formatDayMonth(forecast.made_on_week)}.
      </p>
    </Card>
  )
}

function driverSentence(d: Driver): string {
  const size = Math.abs(d.effect_pct)
  if (size < 0.5) return `${d.label} has little effect right now.`
  const dir = d.effect_pct > 0 ? 'up' : 'down'
  return `${d.label} is pushing the price ${dir} by about ${size.toFixed(size < 10 ? 1 : 0)}%.`
}

/** Top drivers as plain sentences with impact bars (Design.md §7). */
export function DriversList({ drivers, note }: { drivers: Driver[]; note: string }) {
  const max = Math.max(...drivers.map((d) => Math.abs(d.effect_pct)), 1)
  return (
    <div>
      <ul className="flex flex-col gap-3">
        {drivers.map((d) => (
          <li key={d.key}>
            <p>{driverSentence(d)}</p>
            <div className="mt-1 flex items-center gap-2">
              <div className="h-2 flex-1 rounded-full bg-line/60" aria-hidden="true">
                <div
                  className={`h-2 rounded-full ${d.effect_pct >= 0 ? 'bg-rising' : 'bg-falling'}`}
                  style={{ width: `${(Math.abs(d.effect_pct) / max) * 100}%` }}
                />
              </div>
              <span className="num w-16 text-right text-[13px] font-medium">
                {formatPct(d.effect_pct)}
              </span>
            </div>
          </li>
        ))}
      </ul>
      <p className="label mt-3">{note}</p>
    </div>
  )
}

/** Best nearby mandi net of transport (F6), with district, horizon and cost controls. */
export function BestMandiCard({
  commodity,
  marketLat,
  marketLon,
  horizon,
  controls = false,
  forecastSearch,
}: {
  commodity: string
  marketLat?: number
  marketLon?: number
  horizon: number
  controls?: boolean
  forecastSearch: string
}) {
  const districts = useDistricts()
  const nearest =
    marketLat !== undefined && marketLon !== undefined && districts.data
      ? nearestDistrict(marketLat, marketLon, districts.data)?.slug
      : undefined
  const [districtChoice, setDistrictChoice] = useState<string | undefined>(undefined)
  const [h, setH] = useState(horizon)
  const [cost, setCost] = useState(0.4)
  const district = districtChoice ?? nearest
  const debouncedCost = useDebounced(cost, 300)
  const best = useBestMandi(commodity, district, controls ? h : horizon, debouncedCost)

  return (
    <Card title="Best nearby mandi">
      {controls && (
        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1">
            <span className="label">Selling from</span>
            <select
              className="min-h-11 rounded-lg border border-line bg-surface px-3"
              value={district ?? ''}
              onChange={(e) => setDistrictChoice(e.target.value)}
            >
              {(districts.data ?? []).map((d) => (
                <option key={d.slug} value={d.slug}>
                  {d.name}, {d.state}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="label">Selling in</span>
            <select
              className="min-h-11 rounded-lg border border-line bg-surface px-3"
              value={h}
              onChange={(e) => setH(Number(e.target.value))}
            >
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n} week{n > 1 ? 's' : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="label num">Transport: ₹{cost.toFixed(2)} per quintal per km</span>
            <input
              type="range"
              min={0}
              max={2}
              step={0.05}
              value={cost}
              onChange={(e) => setCost(Number(e.target.value))}
              className="min-h-11 accent-[var(--mp-primary)]"
            />
          </label>
        </div>
      )}
      {best.isPending ? (
        <Skeleton className="h-28" />
      ) : best.isError ? (
        <ErrorState error={best.error} onRetry={() => void best.refetch()} />
      ) : best.data.mandis.length === 0 ? (
        <p className="text-muted">
          No tracked mandi within {formatKm(best.data.assumptions.max_distance_km)} of{' '}
          {best.data.district_name} has a forecast for this commodity.
        </p>
      ) : (
        <>
          <MandiLedger best={best.data} limit={controls ? undefined : 3} />
          <p className="label mt-3">
            From {best.data.district_name}, selling in{' '}
            {best.data.horizon === 1 ? '1 week' : `${best.data.horizon} weeks`}. Net = forecast
            price (P50) minus transport at ₹{best.data.assumptions.cost_per_quintal_km.toFixed(2)}
            /quintal/km. {best.data.assumptions.note}
          </p>
          {!controls && (
            <Link
              to={{ pathname: '/forecast', search: forecastSearch }}
              className="mt-2 inline-flex min-h-11 items-center font-medium text-primary"
            >
              Change district or transport cost →
            </Link>
          )}
        </>
      )}
    </Card>
  )
}

function MandiLedger({
  best,
  limit,
}: {
  best: NonNullable<ReturnType<typeof useBestMandi>['data']>
  limit?: number
}) {
  const rows = limit ? best.mandis.slice(0, limit) : best.mandis
  const top = best.mandis[0]
  return (
    <div className="-mx-4 overflow-x-auto px-4">
      <table className="num w-full min-w-[420px] text-left [&_td]:whitespace-nowrap">
        <thead>
          <tr className="label border-b border-line">
            <th className="sticky left-0 bg-surface py-2 pr-3 font-medium">Mandi</th>
            <th className="py-2 pr-3 text-right font-medium">Distance</th>
            <th className="py-2 pr-3 text-right font-medium">Forecast</th>
            <th className="py-2 pr-3 text-right font-medium">Transport</th>
            <th className="py-2 text-right font-medium">Net</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.market} className="border-b border-line last:border-0">
              <td className="sticky left-0 bg-surface py-2 pr-3">
                {m.market_name}
                {m.rank === 1 && <span className="label block">Best net price</span>}
              </td>
              <td className="py-2 pr-3 text-right">{formatKm(m.distance_km)}</td>
              <td className="py-2 pr-3 text-right">{formatRupee(m.p50)}</td>
              <td className="py-2 pr-3 text-right">{formatRupee(-m.transport_cost)}</td>
              <td className="py-2 text-right font-semibold">
                {formatRupee(m.net_price)}
                {m.rank > 1 && top && (
                  <span className="label block">{formatRupee(m.net_price - top.net_price)}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function HorizonTable({ forecast }: { forecast: ForecastResponse }) {
  return (
    <div className="-mx-4 overflow-x-auto px-4">
      <table className="num w-full min-w-[460px] text-left [&_td]:whitespace-nowrap">
        <thead>
          <tr className="label border-b border-line">
            <th className="sticky left-0 bg-surface py-2 pr-3 font-medium">Week</th>
            <th className="py-2 pr-3 text-right font-medium">Likely range</th>
            <th className="py-2 pr-3 text-right font-medium">Middle (P50)</th>
            <th className="py-2 pr-3 text-right font-medium">Change</th>
            <th className="py-2 text-right font-medium">Signal</th>
          </tr>
        </thead>
        <tbody>
          {forecast.horizons.map((h) => (
            <tr key={h.horizon} className="border-b border-line last:border-0">
              <td className="sticky left-0 bg-surface py-2 pr-3">
                {formatWeek(h.target_week)}
                <span className="label block">
                  {h.horizon} week{h.horizon > 1 ? 's' : ''} ahead
                </span>
              </td>
              <td className="py-2 pr-3 text-right">
                {formatRupee(h.p10)} – {formatRupee(h.p90)}
              </td>
              <td className="py-2 pr-3 text-right font-semibold">{formatRupee(h.p50)}</td>
              <td className="py-2 pr-3 text-right">{formatPct(h.change_pct)}</td>
              <td className="py-2 text-right">
                <SignalBadge signal={h.signal} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="label mt-2">
        Compared with {formatPricePerQuintal(forecast.current_price)} in the week of{' '}
        {formatDayMonth(forecast.made_on_week)}. Rising/Falling means the middle forecast is more
        than {forecast.signal_threshold_pct}% above/below that.
      </p>
    </div>
  )
}
