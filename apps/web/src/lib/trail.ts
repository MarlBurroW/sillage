import { useLayoutEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { attempt } from './persisted-map'

/**
 * The addresses of this window's own history, by their place in it (React Router's `idx`): the
 * browser keeps them to itself, and « back to the list » must know whether the list is right behind.
 * For the session, like the history: a reload keeps both, a new window has neither.
 */

const KEY = 'sillage.trail'

function stored(): (string | null)[] {
  const trail = attempt(() => JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as unknown)
  return Array.isArray(trail) ? trail.map((entry) => typeof entry === 'string' ? entry : null) : []
}

let trail = typeof window === 'undefined' ? [] : stored()

const place = (): number | null => {
  const idx = (window.history.state as { idx?: unknown } | null)?.idx
  return typeof idx === 'number' ? idx : null
}

/** What stands behind an address at `index`, whatever comes after it having been left. */
export function recordPlace(entries: readonly (string | null)[], index: number, path: string): (string | null)[] {
  return [...Array.from({ length: index }, (_, position) => entries[position] ?? null), path]
}

/** Whether `path` is the page `to` leads to: a list keeps its own filters, unless `to` names some. */
export function leadsTo(path: string | null | undefined, to: string): boolean {
  if (!path) return false
  return to.includes('?') ? path === to : path.split('?', 1)[0] === to
}

export function useTrail(): void {
  const { pathname, search } = useLocation()
  useLayoutEffect(() => {
    const index = place()
    if (index === null) return
    trail = recordPlace(trail, index, pathname + search)
    attempt(() => sessionStorage.setItem(KEY, JSON.stringify(trail)))
  }, [pathname, search])
}

/** Says what stands at the bottom of the history, for a page laid there before the router reads it. */
export function rememberFirst(path: string): void {
  trail = recordPlace([], 0, path)
}

/** The page behind this one, the one Back shows; null at the start, and where it is not known. */
export function pageBehind(): string | null {
  const index = place()
  return index !== null && index > 0 ? trail[index - 1] ?? null : null
}

/** Whether the page behind this one is `to`. */
export function isBehind(to: string): boolean {
  return leadsTo(pageBehind(), to)
}
