// Small shared building blocks (Design.md §7 and §9).

import type { ReactNode } from 'react'
import type { Signal } from '../api/types'
import { formatRelative } from '../lib/format'

export function Card({
  title,
  action,
  children,
  className = '',
}: {
  title?: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section
      className={`rounded-xl border border-line bg-surface p-4 shadow-sm md:p-6 ${className}`}
    >
      {(title || action) && (
        <div className="mb-3 flex items-start justify-between gap-3">
          {title && <h2>{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  )
}

export function Skeleton({ className = 'h-24' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-lg bg-line/60 motion-reduce:animate-none ${className}`}
    />
  )
}

/** Loading placeholder. Pass `className="h-full"` inside a sized wrapper to avoid layout shift. */
export function CardSkeleton({
  lines = 3,
  className = '',
}: {
  lines?: number
  className?: string
}) {
  return (
    <div
      role="status"
      aria-label="Loading"
      className={`rounded-xl border border-line bg-surface p-4 md:p-6 ${className}`}
    >
      <Skeleton className="mb-3 h-5 w-1/3" />
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className="mb-2 h-4" />
      ))}
    </div>
  )
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message =
    error instanceof Error && error.name === 'ApiError'
      ? error.message
      : 'Something went wrong while loading this.'
  return (
    <div role="alert" className="rounded-lg border border-line p-4">
      <p className="text-error">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-2 min-h-11 rounded-lg border border-line px-4 font-medium text-primary"
        >
          Try again
        </button>
      )}
    </div>
  )
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-dashed border-line p-4 text-muted">{children}</p>
}

/** Shows the stale warning OR the normal "Updated" line, never both (Design.md §6.1). */
export function Freshness({ last, stale }: { last: string | null; stale: boolean }) {
  if (stale) {
    return (
      <p
        role="status"
        className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-[13px] font-medium text-warning"
      >
        No new prices since {formatRelative(last)}. Figures may be out of date.
      </p>
    )
  }
  return <p className="label">Updated {formatRelative(last)}</p>
}

const SIGNALS: Record<Signal, { label: string; icon: string; className: string }> = {
  rising: { label: 'Rising', icon: '↗', className: 'text-rising border-rising/40' },
  stable: { label: 'Stable', icon: '→', className: 'text-stable border-stable/40' },
  falling: { label: 'Falling', icon: '↘', className: 'text-falling border-falling/40' },
}

/** Forecast direction: icon + text, never colour alone. Neutral colours (Design.md §1). */
export function SignalBadge({ signal, note }: { signal: Signal; note?: string }) {
  const s = SIGNALS[signal]
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[13px] font-semibold ${s.className}`}
    >
      <span aria-hidden="true">{s.icon}</span>
      {s.label}
      {note && <span className="font-normal text-muted">· {note}</span>}
    </span>
  )
}
