// Page frame (Design.md §6): sticky selector bar, desktop left rail, mobile bottom tab bar.

import type { ReactNode } from 'react'
import { NavLink, useLocation } from 'react-router'
import { useCommodities, useStatus } from '../api/queries'
import { formatDateTime } from '../lib/format'
import { commodityName, useSelection } from '../lib/selection'

interface NavItem {
  to: string
  label: string
  short: string
  icon: string
}

const NAV: NavItem[] = [
  { to: '/', label: 'Overview', short: 'Home', icon: '⌂' },
  { to: '/explore', label: 'Price Explorer', short: 'Explore', icon: '∿' },
  { to: '/forecast', label: '4-Week Forecast', short: 'Forecast', icon: '↗' },
  { to: '/analytics', label: 'Analytics', short: 'Analytics', icon: '▦' },
  { to: '/accuracy', label: 'Model Accuracy', short: 'Accuracy', icon: '◎' },
  { to: '/status', label: 'Ingestion Status', short: 'Status', icon: '●' },
]
const MORE_PATHS = ['/more', '/analytics', '/status']
const TABS: NavItem[] = [
  NAV[0],
  NAV[1],
  NAV[2],
  NAV[4],
  { to: '/more', label: 'More', short: 'More', icon: '⋯' },
]

function railClass(active: boolean): string {
  return `flex min-h-11 items-center gap-3 rounded-lg px-3 font-medium ${
    active ? 'bg-primary-soft text-primary' : 'text-muted hover:text-ink'
  }`
}

function tabActive(to: string, pathname: string): boolean {
  if (to === '/more') return MORE_PATHS.includes(pathname)
  if (to === '/') return pathname === '/'
  return pathname.startsWith(to)
}

const PILL =
  'min-h-11 rounded-lg border border-line bg-surface px-3 font-medium text-ink ' +
  'focus-visible:outline-2 focus-visible:outline-primary'

function Selectors() {
  const sel = useSelection()
  const commodities = useCommodities()
  const options = commodities.data?.map((c) => c.slug) ?? ['onion', 'tomato', 'potato']
  return (
    <div className="flex min-w-0 flex-1 gap-2">
      <label className="sr-only" htmlFor="commodity-select">
        Commodity
      </label>
      <select
        id="commodity-select"
        className={PILL}
        value={sel.commodity}
        onChange={(e) => sel.setCommodity(e.target.value)}
      >
        {options.map((c) => (
          <option key={c} value={c}>
            {commodityName(c)}
          </option>
        ))}
      </select>
      <label className="sr-only" htmlFor="market-select">
        Mandi
      </label>
      <select
        id="market-select"
        className={`${PILL} min-w-0 flex-1 md:max-w-72`}
        value={sel.market}
        onChange={(e) => sel.setMarket(e.target.value)}
      >
        {sel.marketsForCommodity.length === 0 && (
          <option value={sel.market}>{sel.marketName}</option>
        )}
        {sel.marketsForCommodity.map((m) => (
          <option key={m.slug} value={m.slug}>
            {m.name}
          </option>
        ))}
      </select>
    </div>
  )
}

function SyncFooter() {
  const status = useStatus()
  const last = status.data?.runs.find((r) => r.status === 'success' && r.job === 'ingest_daily')
  const failed = status.data?.runs[0]?.status === 'failed'
  let text = 'Data sync status unavailable'
  if (status.isPending) text = 'Checking data sync…'
  else if (last) text = `Last price sync: ${formatDateTime(last.finished_at ?? last.started_at)}`
  return (
    <p className="label">
      {text}
      {failed && <span className="block text-warning">The latest job failed</span>}
    </p>
  )
}

function Brand({ compact = false }: { compact?: boolean }) {
  const { search } = useSelection()
  return (
    <NavLink
      to={{ pathname: '/', search }}
      className="flex min-h-11 items-center gap-2 font-heading font-bold text-ink"
    >
      <img src="/favicon.svg" alt="" width={24} height={24} />
      <span className={compact ? 'sr-only sm:not-sr-only' : ''}>MandiPulse</span>
    </NavLink>
  )
}

export function Layout({ children }: { children: ReactNode }) {
  const { search } = useSelection()
  const { pathname } = useLocation()
  return (
    <div className="min-h-dvh lg:flex">
      <aside className="sticky top-0 hidden h-dvh w-[220px] shrink-0 flex-col border-r border-line bg-surface p-4 lg:flex">
        <Brand />
        <nav aria-label="Main" className="mt-6 flex flex-col gap-1">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={{ pathname: item.to, search }}
              end={item.to === '/'}
              className={({ isActive }) => railClass(isActive)}
            >
              <span aria-hidden="true" className="w-4 text-center">
                {item.icon}
              </span>
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto">
          <SyncFooter />
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-20 border-b border-line bg-bg/95 backdrop-blur">
          <div className="mx-auto flex max-w-[1200px] items-center gap-3 px-4 py-2 md:px-6">
            <div className="lg:hidden">
              <Brand compact />
            </div>
            <Selectors />
          </div>
        </header>
        <main className="mx-auto max-w-[1200px] px-4 pt-4 pb-28 md:px-6 lg:pb-10">{children}</main>
      </div>

      <nav
        aria-label="Main tabs"
        className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        {TABS.map((item) => {
          const active = tabActive(item.to, pathname)
          return (
            <NavLink
              key={item.to}
              to={{ pathname: item.to, search }}
              aria-current={active ? 'page' : undefined}
              className={`flex min-h-14 flex-col items-center justify-center text-[12px] font-medium ${
                active ? 'text-primary' : 'text-muted'
              }`}
            >
              <span aria-hidden="true" className="text-lg leading-5">
                {item.icon}
              </span>
              {item.short}
            </NavLink>
          )
        })}
      </nav>
    </div>
  )
}
