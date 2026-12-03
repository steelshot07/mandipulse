// Model accuracy (Design.md §6.3): model-vs-baseline scorecard, then a forecast-vs-actual replay.

import { Suspense, useState } from 'react'
import { useAccuracyReplay, useAccuracyScorecard, useWeeklyPrices } from '../api/queries'
import type { AccuracyResponse } from '../api/types'
import { ReplayChart } from '../components/lazyCharts'
import { Card, CardSkeleton, EmptyState, ErrorState, Freshness, Skeleton } from '../components/ui'
import {
  BASELINES,
  MIN_LIVE_WEEKS,
  TARGET_COVERAGE,
  buildReplayRows,
  compareCells,
  defaultSource,
  modelsFor,
  replayStats,
  windowStart,
  type Metric,
  type ScoreSource,
} from '../lib/accuracy'
import { formatDate, formatRatio, formatShare } from '../lib/format'
import { commodityName, useSelection } from '../lib/selection'
import { yearsAgo } from '../lib/series'

const HORIZONS = [1, 2, 3, 4]

function Toggle<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: { value: T; label: string; disabled?: boolean }[]
  value: T
  onChange: (v: T) => void
}) {
  return (
    <div role="group" aria-label={label} className="flex gap-2">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          aria-pressed={value === o.value}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={`min-h-11 flex-1 rounded-lg border px-3 text-[13px] font-medium disabled:opacity-40 ${
            value === o.value
              ? 'border-primary bg-primary-soft text-primary'
              : 'border-line text-muted'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

function scopeLine(r: AccuracyResponse, source: ScoreSource, total: number): string {
  if (source === 'live') {
    if (!r.live.first_week || !r.live.last_week) return 'No live forecasts scored yet.'
    const weeks = r.live.weeks === 1 ? '1 week' : `${r.live.weeks} weeks`
    return `Live: ${total} forecasts made over ${weeks}, ${formatDate(r.live.first_week)} – ${formatDate(r.live.last_week)}.`
  }
  if (!r.backtest) return 'No backtest available.'
  const start = windowStart(r.backtest.window_end_week, r.backtest.weeks)
  return `Backtest: ${total} forecasts for the ${r.backtest.weeks} weeks ${formatDate(start)} – ${formatDate(r.backtest.window_end_week)}, made only from data available at the time.`
}

function Scorecard({ commodity }: { commodity: string }) {
  const results = useAccuracyScorecard(commodity)
  const [chosen, setChosen] = useState<ScoreSource | null>(null)
  const [metric, setMetric] = useState<Metric>('mape')
  const name = commodityName(commodity)

  const failed = results.find((r) => r.isError)
  if (failed) {
    return (
      <Card title="Scorecard">
        <ErrorState error={failed.error} onRetry={() => results.forEach((r) => void r.refetch())} />
      </Card>
    )
  }
  const data = results.map((r) => r.data)
  if (data.some((d) => d === undefined)) return <CardSkeleton lines={7} />
  const rows = data as AccuracyResponse[]
  const first = rows[0]
  const source = chosen ?? defaultSource(first)
  const model = first.model
  const total = rows.reduce((sum, r) => sum + (modelsFor(r, source)[model]?.n ?? 0), 0)

  return (
    <Card title={`Scorecard: all ${name} mandis`}>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Toggle
          label="Which forecasts"
          value={source}
          onChange={setChosen}
          options={[
            { value: 'live', label: 'Live', disabled: first.live.weeks === 0 },
            { value: 'backtest', label: 'Backtest', disabled: !first.backtest },
          ]}
        />
        <Toggle
          label="Error measure"
          value={metric}
          onChange={setMetric}
          options={[
            { value: 'mape', label: 'Average % error' },
            { value: 'mase', label: 'vs last year (MASE)' },
          ]}
        />
      </div>

      {first.live.weeks < MIN_LIVE_WEEKS && (
        <p
          role="status"
          className="mt-3 rounded-lg border border-line bg-primary-soft/40 px-3 py-2 text-[13px]"
        >
          {first.live.weeks === 0
            ? 'No live forecast has been scored yet: each is scored one week after the week it forecast.'
            : `Only ${first.live.weeks} week${first.live.weeks === 1 ? '' : 's'} of live forecasts scored so far (the page needs ${MIN_LIVE_WEEKS}).`}{' '}
          {first.backtest &&
            'Until then the scorecard shows backtest results, labelled as backtest.'}
        </p>
      )}

      <p className="label mt-3">{scopeLine(first, source, total)}</p>

      <div className="-mx-4 mt-2 overflow-x-auto px-4">
        <table className="num w-full text-left text-[13px] sm:text-[14px]">
          <thead>
            <tr className="label border-b border-line align-bottom">
              <th className="py-2 pr-1.5 sm:pr-2 font-medium">Weeks ahead</th>
              <th className="py-2 pr-1.5 sm:pr-2 text-right font-medium">MandiPulse</th>
              {BASELINES.map((b) => (
                <th key={b.key} className="py-2 pr-1.5 sm:pr-2 text-right font-medium">
                  {b.label}
                </th>
              ))}
              <th className="py-2 text-right font-medium">In range</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const models = modelsFor(r, source)
              const cells = compareCells(models, model, metric)
              return (
                <tr key={HORIZONS[i]} className="border-b border-line last:border-0">
                  <td className="py-2 pr-1.5 sm:pr-2">
                    {HORIZONS[i]} wk
                    <span className="label block text-[12px]">n = {models[model]?.n ?? 0}</span>
                  </td>
                  {cells.map((c) => (
                    <td
                      key={c.key}
                      className={`py-2 pr-1.5 sm:pr-2 text-right ${c.best ? 'font-bold text-ink' : 'text-muted'}`}
                    >
                      {metric === 'mape' ? formatShare(c.value) : formatRatio(c.value)}
                      {c.best && <span className="sr-only"> (best)</span>}
                    </td>
                  ))}
                  <td className="py-2 text-right">{formatShare(models[model]?.coverage, 0)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <p className="label mt-3">
        Lower error is better; the best value in each row is in bold. Baselines: “last week&apos;s
        price” assumes nothing changes; “same week last year” repeats last year&apos;s price.{' '}
        {metric === 'mase'
          ? 'MASE divides the error by the “same week last year” error, so below 1.00 beats it.'
          : 'Average % error is how far the middle forecast was from the actual price.'}{' '}
        “In range” is how often the actual price fell inside the forecast range (P10–P90); the
        target is {formatShare(TARGET_COVERAGE, 0)}.
      </p>
    </Card>
  )
}

function Replay({
  commodity,
  market,
  marketName,
}: {
  commodity: string
  market: string
  marketName: string
}) {
  const [horizon, setHorizon] = useState(1)
  const replay = useAccuracyReplay(commodity, market, horizon)
  const rows = replay.data ? buildReplayRows(replay.data.points) : []
  const stats = replayStats(rows)

  return (
    <Card title={`Forecast vs actual: ${marketName}`}>
      <Toggle
        label="Weeks ahead"
        value={horizon}
        onChange={setHorizon}
        options={HORIZONS.map((h) => ({ value: h, label: `${h} wk` }))}
      />
      <div className="mt-3 min-h-[340px]">
        {replay.isPending ? (
          <Skeleton className="h-[280px]" />
        ) : replay.isError ? (
          <ErrorState error={replay.error} onRetry={() => void replay.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState>No scored forecasts for this mandi yet.</EmptyState>
        ) : (
          <>
            <p className="mb-2">
              The actual price fell inside the forecast range in{' '}
              <strong className="num">
                {stats.inside} of {stats.withBand}
              </strong>{' '}
              weeks ({formatShare(stats.withBand ? stats.inside / stats.withBand : null, 0)}).
            </p>
            <Suspense fallback={<Skeleton className="h-[280px]" />}>
              <ReplayChart rows={rows} liveFrom={stats.liveFrom} />
            </Suspense>
            <p className="label mt-2">
              Each point is the forecast made {horizon} week{horizon === 1 ? '' : 's'} earlier.
              Shaded: forecast range; dashed: middle forecast; line: actual price; hollow rings:
              weeks the actual fell outside the range. {stats.backtest} backtest
              {stats.live > 0 ? ` and ${stats.live} live` : ''} weeks, {formatDate(stats.first)} –{' '}
              {formatDate(stats.last)}
              {stats.live === 0 ? '; live forecasts are added as they are scored' : ''}.
            </p>
          </>
        )}
      </div>
    </Card>
  )
}

export default function AccuracyPage() {
  const sel = useSelection()
  const prices = useWeeklyPrices(sel.commodity, sel.market, yearsAgo(2))
  const name = commodityName(sel.commodity)

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1>Model accuracy: {name}</h1>
        <p className="label mt-1">
          How past forecasts compare with what prices actually did, next to two simple baselines.
        </p>
      </div>
      {/* Reserved heights (measured: scorecard 779 px at 375 wide, 598 at 768, 562 desktop) so
          nothing below jumps when the data arrives (Lighthouse CLS). */}
      <div className="min-h-[18px]">
        {prices.data && (
          <Freshness last={prices.data.last_arrival_date} stale={prices.data.stale} />
        )}
      </div>
      <div className="min-h-[760px] sm:min-h-[580px] lg:min-h-[550px]">
        <Scorecard key={sel.commodity} commodity={sel.commodity} />
      </div>
      <Replay commodity={sel.commodity} market={sel.market} marketName={sel.marketName} />
    </div>
  )
}
