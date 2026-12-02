// TanStack Query hooks: one per endpoint, with cache times matched to how often data changes.

import { useQueries, useQuery } from '@tanstack/react-query'
import { ApiError, api } from './client'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

export function shouldRetry(failureCount: number, error: unknown): boolean {
  // Client errors and "unavailable" won't fix themselves; network blips might.
  if (error instanceof ApiError && error.status >= 400 && error.status < 600) {
    return error.status >= 500 && error.status !== 503 && failureCount < 2
  }
  return failureCount < 2
}

export function useCommodities() {
  return useQuery({
    queryKey: ['commodities'],
    queryFn: ({ signal }) => api.commodities({ signal }),
    staleTime: HOUR,
  })
}

export function useMarkets() {
  return useQuery({
    queryKey: ['markets'],
    queryFn: ({ signal }) => api.markets({ signal }),
    staleTime: HOUR,
  })
}

export function useDistricts() {
  return useQuery({
    queryKey: ['districts'],
    queryFn: ({ signal }) => api.districts({ signal }),
    staleTime: HOUR,
  })
}

export function weeklyPricesQuery(commodity: string, market: string, from?: string) {
  return {
    queryKey: ['prices', 'weekly', commodity, market, from ?? 'default'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.prices({ commodity, market, freq: 'weekly', from }, { signal }),
    staleTime: 5 * MINUTE,
  }
}

export function useWeeklyPrices(commodity: string, market: string, from?: string) {
  return useQuery(weeklyPricesQuery(commodity, market, from))
}

export function useDailyPrices(commodity: string, market: string, from: string) {
  return useQuery({
    queryKey: ['prices', 'daily', commodity, market, from],
    queryFn: ({ signal }) => api.prices({ commodity, market, freq: 'daily', from }, { signal }),
    staleTime: 5 * MINUTE,
  })
}

export function forecastQuery(commodity: string, market: string) {
  return {
    queryKey: ['forecast', commodity, market],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.forecast({ commodity, market }, { signal }),
    staleTime: 15 * MINUTE,
  }
}

export function useForecast(commodity: string, market: string) {
  return useQuery(forecastQuery(commodity, market))
}

export function useBestMandi(
  commodity: string,
  district: string | undefined,
  horizon: number,
  costPerKm: number,
) {
  return useQuery({
    queryKey: ['best-mandi', commodity, district, horizon, costPerKm],
    queryFn: ({ signal }) =>
      api.bestMandi(
        { commodity, district: district ?? '', horizon, cost_per_km: costPerKm },
        { signal },
      ),
    enabled: district !== undefined,
    staleTime: 15 * MINUTE,
    placeholderData: (previous) => previous,
  })
}

export function useVolatility(commodity: string) {
  return useQuery({
    queryKey: ['volatility', commodity],
    queryFn: ({ signal }) => api.volatility({ commodity }, { signal }),
    staleTime: HOUR,
  })
}

export function useSeasonality(commodity: string, market: string) {
  return useQuery({
    queryKey: ['seasonality', commodity, market],
    queryFn: ({ signal }) => api.seasonality({ commodity, market }, { signal }),
    staleTime: HOUR,
  })
}

export function useRainfallImpact(commodity: string, market: string) {
  return useQuery({
    queryKey: ['rainfall-impact', commodity, market],
    queryFn: ({ signal }) => api.rainfallImpact({ commodity, market }, { signal }),
    staleTime: HOUR,
  })
}

export function useStatus() {
  return useQuery({
    queryKey: ['status'],
    queryFn: ({ signal }) => api.status({ signal }),
    staleTime: 5 * MINUTE,
  })
}

function accuracyQuery(commodity: string, horizon: number, market?: string) {
  return {
    queryKey: ['accuracy', commodity, horizon, market ?? null],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.accuracy({ commodity, horizon, market }, { signal }),
    staleTime: HOUR, // scores change once a week
  }
}

/** Commodity-wide scores for horizons 1–4 (four small requests, cached together). */
export function useAccuracyScorecard(commodity: string) {
  return useQueries({ queries: [1, 2, 3, 4].map((h) => accuracyQuery(commodity, h)) })
}

/** Scores and forecast-vs-actual points for one mandi at one horizon. */
export function useAccuracyReplay(commodity: string, market: string, horizon: number) {
  return useQuery(accuracyQuery(commodity, horizon, market))
}
