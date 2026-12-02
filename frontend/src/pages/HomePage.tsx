// Overview (Design.md §6.1 mobile order; §6.2 desktop grid).

import { Link } from 'react-router'
import { useForecast, useWeeklyPrices } from '../api/queries'
import type { ForecastResponse } from '../api/types'
import {
  BestMandiCard,
  DriversList,
  ForecastChartCard,
  ForecastUnavailable,
  PriceCard,
} from '../components/forecast'
import { Card, CardSkeleton, ErrorState } from '../components/ui'
import { DISCLAIMER, HEADLINE_HORIZON } from '../lib/copy'
import { formatPct, formatRupee, outlookSentence } from '../lib/format'
import { commodityName, useSelection } from '../lib/selection'
import { yearsAgo } from '../lib/series'

function TwoWeekCard({ forecast }: { forecast: ForecastResponse }) {
  const h = forecast.horizons.find((x) => x.horizon === HEADLINE_HORIZON) ?? forecast.horizons[0]
  return (
    <Card>
      <p className="label">Forecast in {h.horizon} weeks (middle estimate)</p>
      <p className="num mt-1 font-heading text-[32px] leading-10 font-bold">
        {formatRupee(h.p50)} <span className="text-[15px] font-normal text-muted">/quintal</span>
      </p>
      <p className="label num">
        Likely {formatRupee(h.p10)} – {formatRupee(h.p90)} (P10–P90) · {formatPct(h.change_pct)} vs
        now
      </p>
      <p className="label mt-3">{DISCLAIMER}</p>
    </Card>
  )
}

export default function HomePage() {
  const sel = useSelection()
  const prices = useWeeklyPrices(sel.commodity, sel.market, yearsAgo(2))
  const forecast = useForecast(sel.commodity, sel.market)
  const name = commodityName(sel.commodity)
  const headline = forecast.data?.horizons.find((h) => h.horizon === HEADLINE_HORIZON)

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <h1 className="sr-only">
        {name} at {sel.marketName}: overview
      </h1>

      <div className="order-1 min-h-[184px] lg:col-span-4 [&>*]:h-full">
        {prices.isPending ? (
          <CardSkeleton />
        ) : prices.isError ? (
          <Card>
            <ErrorState error={prices.error} onRetry={() => void prices.refetch()} />
          </Card>
        ) : (
          <PriceCard
            title={`${sel.marketName} · ${name}`}
            points={prices.data.points}
            lastArrival={prices.data.last_arrival_date}
            stale={prices.data.stale}
            forecastHorizon={headline}
          />
        )}
      </div>

      <div className="order-2 min-h-[163px] lg:col-span-4 [&>*]:h-full">
        {forecast.isPending ? (
          <CardSkeleton />
        ) : forecast.isError ? (
          <ForecastUnavailable error={forecast.error} onRetry={() => void forecast.refetch()} />
        ) : (
          <TwoWeekCard forecast={forecast.data} />
        )}
      </div>

      <div className="order-5 min-h-[300px] lg:order-3 lg:col-span-4 [&>*]:h-full">
        <BestMandiCard
          commodity={sel.commodity}
          marketLat={sel.marketInfo?.lat}
          marketLon={sel.marketInfo?.lon}
          horizon={HEADLINE_HORIZON}
          forecastSearch={sel.search}
        />
      </div>

      <div
        className={`order-3 lg:order-4 lg:col-span-8 [&>*]:h-full ${forecast.isError ? '' : 'min-h-[468px]'}`}
      >
        {forecast.data && prices.data ? (
          <ForecastChartCard points={prices.data.points} forecast={forecast.data}>
            {headline && (
              <p className="mb-3">
                {outlookSentence(
                  name,
                  sel.marketName,
                  headline.change_pct,
                  headline.horizon,
                  headline.signal,
                )}
              </p>
            )}
          </ForecastChartCard>
        ) : forecast.isError ? null : (
          <CardSkeleton lines={8} />
        )}
      </div>

      <div
        className={`order-4 lg:order-5 lg:col-span-4 [&>*]:h-full ${forecast.isError ? '' : 'min-h-[451px]'}`}
      >
        {headline && forecast.data ? (
          <Card title="Why prices are moving">
            <DriversList drivers={headline.drivers} note={forecast.data.drivers_note} />
            <Link
              to={{ pathname: '/forecast', search: sel.search }}
              className="mt-2 inline-flex min-h-11 items-center font-medium text-primary"
            >
              See all 4 weeks →
            </Link>
          </Card>
        ) : forecast.isError ? null : (
          <CardSkeleton />
        )}
      </div>
    </div>
  )
}
