import { useEffect, useState } from 'react'

/**
 * Current time, refreshed every `intervalMs`: often enough for the wall's sliding windows such as
 * `active:30m` by default, every second for a running clock. `ticking` false stops the timer and
 * keeps the last reading, for a clock that only matters while something runs.
 */
export function useNow(intervalMs = 30_000, ticking = true): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!ticking) return
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(timer)
  }, [intervalMs, ticking])
  return now
}
