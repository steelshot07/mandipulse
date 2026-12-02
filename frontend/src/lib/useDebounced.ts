import { useEffect, useState } from 'react'

/** The value, updated only after it stops changing for `ms` (e.g. while a slider is dragged). */
export function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), ms)
    return () => clearTimeout(id)
  }, [value, ms])
  return debounced
}
