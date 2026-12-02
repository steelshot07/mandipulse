// Global commodity + market selection, kept in the URL query (?commodity=onion&market=lasalgaon)
// so every page link is shareable (Design.md §6). Never in the path.

import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router'
import { useMarkets } from '../api/queries'
import type { Market } from '../api/types'

export const DEFAULT_COMMODITY = 'onion'
export const DEFAULT_MARKET: Record<string, string> = {
  onion: 'lasalgaon',
  tomato: 'kolar',
  potato: 'agra',
}
const SLUG = /^[a-z0-9-]{1,64}$/

/** Pick a valid market for the commodity: the requested one if it trades it, else the default. */
export function resolveMarket(
  commodity: string,
  requested: string | null,
  markets: Market[] | undefined,
): string {
  const fallback = DEFAULT_MARKET[commodity] ?? DEFAULT_MARKET[DEFAULT_COMMODITY]
  if (!markets) return requested && SLUG.test(requested) ? requested : fallback
  const trading = markets.filter((m) => m.commodities.includes(commodity))
  if (requested && trading.some((m) => m.slug === requested)) return requested
  return trading.some((m) => m.slug === fallback) ? fallback : (trading[0]?.slug ?? fallback)
}

export function resolveCommodity(requested: string | null): string {
  return requested && requested in DEFAULT_MARKET ? requested : DEFAULT_COMMODITY
}

export function useSelection() {
  const [params, setParams] = useSearchParams()
  const markets = useMarkets()
  const commodity = resolveCommodity(params.get('commodity'))
  const market = resolveMarket(commodity, params.get('market'), markets.data)

  const marketsForCommodity = useMemo(
    () => (markets.data ?? []).filter((m) => m.commodities.includes(commodity)),
    [markets.data, commodity],
  )
  const marketInfo = markets.data?.find((m) => m.slug === market)

  const update = useCallback(
    (next: { commodity?: string; market?: string }) => {
      setParams(
        (prev) => {
          const out = new URLSearchParams(prev)
          const c = next.commodity ?? commodity
          out.set('commodity', c)
          out.set('market', next.market ?? resolveMarket(c, prev.get('market'), markets.data))
          return out
        },
        { replace: false },
      )
    },
    [setParams, commodity, markets.data],
  )

  return {
    commodity,
    market,
    marketName: marketInfo?.name ?? market,
    marketInfo,
    marketsForCommodity,
    allMarkets: markets.data ?? [],
    setCommodity: (c: string) => update({ commodity: c, market: DEFAULT_MARKET[c] }),
    setMarket: (m: string) => update({ market: m }),
    /** Query string to carry the selection onto another page's link. */
    search: `?commodity=${commodity}&market=${market}`,
  }
}

export function commodityName(slug: string): string {
  return slug.charAt(0).toUpperCase() + slug.slice(1)
}
