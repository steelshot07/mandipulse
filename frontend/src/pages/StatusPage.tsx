// Ingestion status (Design.md §6.3): last runs and per-series freshness.

import { useStatus } from '../api/queries'
import { Card, CardSkeleton, ErrorState } from '../components/ui'
import { formatDateTime, formatRelative } from '../lib/format'
import { commodityName } from '../lib/selection'

const JOB_NAMES: Record<string, string> = {
  ingest_daily: 'Daily prices',
  ingest_rainfall: 'Rainfall',
  weekly_forecast: 'Weekly forecast',
  backfill: 'Backfill',
}

const STATUS_STYLE: Record<string, string> = {
  success: 'text-primary',
  running: 'text-muted',
  failed: 'text-error font-semibold',
}

export default function StatusPage() {
  const status = useStatus()
  if (status.isPending) return <CardSkeleton lines={10} />
  if (status.isError) {
    return (
      <Card title="Ingestion status">
        <ErrorState error={status.error} onRetry={() => void status.refetch()} />
      </Card>
    )
  }
  const { runs, series, stale_after_days, last_success_at } = status.data
  const staleCount = series.filter((s) => s.stale).length
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1>Ingestion status</h1>
        <p className="label mt-1">
          Last successful job: {formatDateTime(last_success_at)}.{' '}
          {staleCount === 0
            ? `All ${series.length} series have prices from the last ${stale_after_days} days.`
            : `${staleCount} of ${series.length} series have no prices in over ${stale_after_days} days.`}
        </p>
      </div>

      <Card title="Recent runs">
        <div className="-mx-4 overflow-x-auto px-4">
          <table className="num w-full min-w-[560px] text-left">
            <thead>
              <tr className="label border-b border-line">
                <th className="sticky left-0 bg-surface py-2 pr-3 font-medium">Started</th>
                <th className="py-2 pr-3 font-medium">Job</th>
                <th className="py-2 pr-3 font-medium">Status</th>
                <th className="py-2 pr-3 text-right font-medium">Fetched</th>
                <th className="py-2 text-right font-medium">New rows</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id} className="border-b border-line last:border-0">
                  <td className="sticky left-0 bg-surface py-2 pr-3">
                    {formatDateTime(r.started_at)}
                  </td>
                  <td className="py-2 pr-3">{JOB_NAMES[r.job] ?? r.job}</td>
                  <td className={`py-2 pr-3 capitalize ${STATUS_STYLE[r.status] ?? ''}`}>
                    {r.status}
                  </td>
                  <td className="py-2 pr-3 text-right">{r.rows_fetched.toLocaleString('en-IN')}</td>
                  <td className="py-2 text-right">{r.rows_inserted.toLocaleString('en-IN')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Data freshness by series">
        <div className="-mx-4 overflow-x-auto px-4">
          <table className="num w-full min-w-[420px] text-left">
            <thead>
              <tr className="label border-b border-line">
                <th className="sticky left-0 bg-surface py-2 pr-3 font-medium">Mandi</th>
                <th className="py-2 pr-3 font-medium">Commodity</th>
                <th className="py-2 text-right font-medium">Latest price</th>
              </tr>
            </thead>
            <tbody>
              {series.map((s) => (
                <tr
                  key={`${s.commodity}-${s.market}`}
                  className="border-b border-line last:border-0"
                >
                  <td className="sticky left-0 bg-surface py-2 pr-3">{s.market_name}</td>
                  <td className="py-2 pr-3">{commodityName(s.commodity)}</td>
                  <td className={`py-2 text-right ${s.stale ? 'font-semibold text-warning' : ''}`}>
                    {formatRelative(s.last_arrival_date)}
                    {s.stale && <span className="block text-[12px]">Stale</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}
