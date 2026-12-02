// Recharts-based charts (Design.md §8). Loaded lazily so prices render before chart code.

import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  LineChart,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { formatDate, formatDayMonth, formatRupee, formatRupeeCompact } from '../lib/format'
import type { ReplayRow } from '../lib/accuracy'
import type { ChartRow, CompareRow } from '../lib/series'

const AXIS = { fontSize: 12, fill: 'var(--mp-text-muted)' }
const TOOLTIP_STYLE = {
  background: 'var(--mp-surface)',
  border: '1px solid var(--mp-border)',
  borderRadius: 8,
  fontSize: 13,
}

function rupeeTooltip(value: unknown): string {
  if (Array.isArray(value)) return value.map((v) => formatRupee(Number(v))).join(' – ')
  return formatRupee(Number(value))
}

/** 26 weeks actual (solid) + 4 weeks forecast (dashed) + P10–P90 band. */
export function ForecastChart({
  rows,
  origin,
  showBaseline,
  height = 260,
}: {
  rows: ChartRow[]
  origin: string
  showBaseline: boolean
  height?: number
}) {
  const lastActual = [...rows].reverse().find((r) => r.actual !== null)
  const lastForecast = rows[rows.length - 1]
  return (
    <div role="img" aria-label="Weekly price history and forecast range" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 24, right: 52, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--mp-border)" />
          <XAxis
            dataKey="week"
            tick={AXIS}
            tickFormatter={formatDayMonth}
            minTickGap={24}
            tickLine={false}
            axisLine={{ stroke: 'var(--mp-border)' }}
          />
          <YAxis
            tick={AXIS}
            tickFormatter={formatRupeeCompact}
            width={48}
            tickLine={false}
            axisLine={false}
            domain={['auto', 'auto']}
          />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            labelFormatter={(label) => formatDate(String(label))}
            formatter={(value, name) => [rupeeTooltip(value), String(name)]}
          />
          <Area
            dataKey="band"
            name="Likely range (P10–P90)"
            stroke="none"
            fill="var(--mp-band)"
            fillOpacity={1}
            isAnimationActive={false}
            connectNulls
          />
          <Line
            dataKey="actual"
            name="Actual"
            stroke="var(--mp-series-actual)"
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
          />
          <Line
            dataKey="p50"
            name="Forecast (P50)"
            stroke="var(--mp-series-forecast)"
            strokeWidth={2}
            strokeDasharray="6 4"
            dot={{ r: 2 }}
            isAnimationActive={false}
            connectNulls
          />
          {showBaseline && (
            <Line
              dataKey="baseline"
              name="Same week last year"
              stroke="var(--mp-baseline)"
              strokeWidth={2}
              strokeDasharray="2 3"
              dot={false}
              isAnimationActive={false}
              connectNulls
            />
          )}
          <ReferenceLine
            x={origin}
            stroke="var(--mp-text-muted)"
            strokeDasharray="3 3"
            label={{ value: 'Forecast →', position: 'insideTopRight', ...AXIS }}
          />
          {lastActual?.actual != null && (
            <ReferenceDot
              x={lastActual.week}
              y={lastActual.actual}
              r={3}
              fill="var(--mp-series-actual)"
              stroke="none"
              label={{
                value: formatRupee(lastActual.actual),
                position: 'top',
                fontSize: 12,
                fill: 'var(--mp-series-actual)',
              }}
            />
          )}
          {lastForecast?.p50 != null && (
            <ReferenceDot
              x={lastForecast.week}
              y={lastForecast.p50}
              r={3}
              fill="var(--mp-series-forecast)"
              stroke="none"
              label={{
                value: formatRupee(lastForecast.p50),
                position: 'right',
                fontSize: 12,
                fill: 'var(--mp-series-forecast)',
              }}
            />
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}

/** Up to 4 mandis on one shared ₹ axis. */
export function CompareChart({
  rows,
  series,
  height = 280,
}: {
  rows: CompareRow[]
  series: { key: string; name: string; color: string }[]
  height?: number
}) {
  return (
    <div role="img" aria-label="Weekly prices for the selected mandis" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--mp-border)" />
          <XAxis
            dataKey="week"
            tick={AXIS}
            tickFormatter={formatDayMonth}
            minTickGap={32}
            tickLine={false}
            axisLine={{ stroke: 'var(--mp-border)' }}
          />
          <YAxis
            tick={AXIS}
            tickFormatter={formatRupeeCompact}
            width={48}
            tickLine={false}
            axisLine={false}
          />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            labelFormatter={(label) => formatDate(String(label))}
            formatter={(value, name) => [rupeeTooltip(value), String(name)]}
          />
          {series.map((s) => (
            <Line
              key={s.key}
              dataKey={s.key}
              name={s.name}
              stroke={s.color}
              strokeWidth={2}
              dot={false}
              isAnimationActive={false}
              connectNulls={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}

/** Correlation between rainfall deviation and the later price change, by lag. */
export function LagChart({
  lags,
  height = 240,
}: {
  lags: { lag_weeks: number; correlation: number | null; significant: boolean }[]
  height?: number
}) {
  const data = lags.map((l) => ({ ...l, r: l.correlation ?? 0 }))
  return (
    <div
      role="img"
      aria-label="Correlation of rainfall with later price change, by lag"
      style={{ height }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 16, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--mp-border)" />
          <XAxis
            dataKey="lag_weeks"
            tick={AXIS}
            tickLine={false}
            axisLine={{ stroke: 'var(--mp-border)' }}
            label={{ value: 'Weeks after the rain', position: 'insideBottom', offset: -8, ...AXIS }}
          />
          <YAxis
            tick={AXIS}
            width={40}
            tickLine={false}
            axisLine={false}
            domain={[-0.5, 0.5]}
            tickFormatter={(v: number) => v.toFixed(1)}
          />
          <ReferenceLine y={0} stroke="var(--mp-text-muted)" />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            labelFormatter={(lag) => `${lag} weeks later`}
            formatter={(value) => [Number(value).toFixed(2), 'Correlation']}
          />
          <Bar dataKey="r" isAnimationActive={false}>
            {data.map((d) => (
              <Cell
                key={d.lag_weeks}
                fill={d.significant ? 'var(--mp-primary)' : 'var(--mp-baseline)'}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

/** Actual price dot: filled inside the forecast range, a hollow warning ring outside it. */
function ReplayDot(props: { cx?: number; cy?: number; payload?: ReplayRow }) {
  const { cx, cy, payload } = props
  if (cx === undefined || cy === undefined || !payload) return null
  return payload.inside === false ? (
    <circle
      cx={cx}
      cy={cy}
      r={4}
      fill="var(--mp-surface)"
      stroke="var(--mp-warning)"
      strokeWidth={2}
    />
  ) : (
    <circle cx={cx} cy={cy} r={2.5} fill="var(--mp-series-actual)" />
  )
}

/** Past P10–P90 ranges with the forecast middle and the actual price that followed. */
export function ReplayChart({
  rows,
  liveFrom,
  height = 280,
}: {
  rows: ReplayRow[]
  liveFrom: string | null
  height?: number
}) {
  return (
    <div
      role="img"
      aria-label="Past forecast ranges compared with the actual prices that followed"
      style={{ height }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 24, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--mp-border)" />
          <XAxis
            dataKey="week"
            tick={AXIS}
            tickFormatter={formatDayMonth}
            minTickGap={24}
            tickLine={false}
            axisLine={{ stroke: 'var(--mp-border)' }}
          />
          <YAxis
            tick={AXIS}
            tickFormatter={formatRupeeCompact}
            width={48}
            tickLine={false}
            axisLine={false}
            domain={['auto', 'auto']}
          />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            labelFormatter={(label) => `Week of ${formatDate(String(label))}`}
            formatter={(value, name) => [rupeeTooltip(value), String(name)]}
          />
          <Area
            dataKey="band"
            name="Forecast range (P10–P90)"
            stroke="none"
            fill="var(--mp-band)"
            fillOpacity={1}
            isAnimationActive={false}
            connectNulls
          />
          <Line
            dataKey="p50"
            name="Forecast (P50)"
            stroke="var(--mp-series-forecast)"
            strokeWidth={1.5}
            strokeDasharray="6 4"
            dot={false}
            isAnimationActive={false}
          />
          <Line
            dataKey="actual"
            name="Actual"
            stroke="var(--mp-series-actual)"
            strokeWidth={2}
            dot={<ReplayDot />}
            activeDot={{ r: 4 }}
            isAnimationActive={false}
          />
          {liveFrom && (
            <ReferenceLine
              x={liveFrom}
              stroke="var(--mp-text-muted)"
              strokeDasharray="3 3"
              label={{ value: 'Live →', position: 'insideTopRight', ...AXIS }}
            />
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}
