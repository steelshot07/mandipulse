// Chart components loaded on demand, so the price numbers render before Recharts arrives.

import { lazy } from 'react'

export const ForecastChart = lazy(() =>
  import('./charts').then((m) => ({ default: m.ForecastChart })),
)
export const CompareChart = lazy(() =>
  import('./charts').then((m) => ({ default: m.CompareChart })),
)
export const LagChart = lazy(() => import('./charts').then((m) => ({ default: m.LagChart })))
export const ReplayChart = lazy(() => import('./charts').then((m) => ({ default: m.ReplayChart })))
