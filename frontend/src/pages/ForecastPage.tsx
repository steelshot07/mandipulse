// 4-week forecast detail: all horizons, chart with baseline, drivers per week, best mandi.

import { useState } from 'react'
import { useForecast, useWeeklyPrices } from '../api/queries'
import {
  BestMandiCard,
  DriversList,
  ForecastChartCard,
  ForecastUnavailable,
  HorizonTable,
} from '../components/forecast'
import { Card, CardSkeleton, Freshness } from '../components/ui'
import { DISCLAIMER, HEADLINE_HORIZON } from '../lib/copy'
import { formatDateTime, outlookSentence } from '../lib/format'
import { commodityName, useSelection } from '../lib/selection'
import { yearsAgo } from '../lib/series'

export default function ForecastPage() {
  const sel = useSelection()
  const prices = useWeeklyPrices(sel.commodity, sel.market, yearsAgo(2))
  const forecast = useForecast(sel.commodity, sel.market)
  const [driverHorizon, setDriverHorizon] = useState(HEADLINE_HORIZON)
  const name = commodityName(sel.commodity)

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1>
          4-week forecast: {name} at {sel.marketName}
        </h1>
        <p className="label mt-1">{DISCLAIMER}</p>
      </div>
      {prices.data && <Freshness last={prices.data.last_arrival_date} stale={prices.data.stale} />}

      {forecast.isPending ? (
        <CardSkeleton lines={6} />
      ) : forecast.isError ? (
        <ForecastUnavailable error={forecast.error} onRetry={() => void forecast.refetch()} />
      ) : (
        <>
          <Card title="Week by week">
            {(() => {
              const h = forecast.data.horizons.find((x) => x.horizon === 4)
              return h ? (
                <p className="mb-3">
                  {outlookSentence(name, sel.marketName, h.change_pct, 4, h.signal)}
                </p>
              ) : null
            })()}
            <HorizonTable forecast={forecast.data} />
          </Card>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-8">
              {prices.data ? (
                <ForecastChartCard
                  points={prices.data.points}
                  forecast={forecast.data}
                  allowBaseline
                  title="History and forecast"
                />
              ) : (
                <CardSkeleton lines={8} />
              )}
            </div>
            <div className="lg:col-span-4">
              <Card title="Why prices are moving">
                <div role="tablist" aria-label="Forecast week" className="mb-3 flex gap-2">
                  {forecast.data.horizons.map((h) => (
                    <button
                      key={h.horizon}
                      type="button"
                      role="tab"
                      aria-selected={driverHorizon === h.horizon}
                      onClick={() => setDriverHorizon(h.horizon)}
                      className={`min-h-11 flex-1 rounded-lg border px-2 text-[13px] font-medium ${
                        driverHorizon === h.horizon
                          ? 'border-primary bg-primary-soft text-primary'
                          : 'border-line text-muted'
                      }`}
                    >
                      {h.horizon} wk
                    </button>
                  ))}
                </div>
                <DriversList
                  drivers={
                    forecast.data.horizons.find((h) => h.horizon === driverHorizon)?.drivers ?? []
                  }
                  note={forecast.data.drivers_note}
                />
              </Card>
            </div>
          </div>

          <BestMandiCard
            commodity={sel.commodity}
            marketLat={sel.marketInfo?.lat}
            marketLon={sel.marketInfo?.lon}
            horizon={HEADLINE_HORIZON}
            controls
            forecastSearch={sel.search}
          />

          <p className="label">
            Model: average of LightGBM and ETS ({forecast.data.model.members.join(' + ')}), trained{' '}
            {formatDateTime(forecast.data.model.trained_at)}. {forecast.data.disclaimer}
          </p>
        </>
      )}
    </div>
  )
}
