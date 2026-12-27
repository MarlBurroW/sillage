import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { persistedMap } from './persisted-map'

/**
 * What a list was left like: the text it was filtered by, the column or tab shown, what was
 * unfolded. Given back when one returns to it, even after the system closed the app. Its scroll
 * position is `useScrollMemory`'s, which knows when to start at the top instead.
 */

export type ViewValue = string | number | boolean | null | readonly string[]
type View = Record<string, ViewValue>

const isValue = (value: unknown): value is ViewValue => value === null || ['string', 'number', 'boolean'].includes(typeof value)
  || (Array.isArray(value) && value.every((entry) => typeof entry === 'string'))

const views = persistedMap<View>('views', {
  maxEntries: 100,
  // Within a day it is where one was; later, a list that hides half of itself is a puzzle.
  maxAge: 24 * 60 * 60 * 1000,
  validate: (stored) => stored !== null && typeof stored === 'object' && !Array.isArray(stored) && Object.values(stored).every(isValue)
    ? stored as View : null,
})

const kindOf = (value: ViewValue) => Array.isArray(value) ? 'list' : value === null ? 'null' : typeof value
const same = (one: ViewValue, other: ViewValue) => Array.isArray(one) && Array.isArray(other)
  ? one.length === other.length && one.every((entry, position) => entry === other[position])
  : one === other

/** The kept view over the initial one; a value of another kind comes from an older build. */
export function readView<T extends { [K in keyof T]: ViewValue }>(kept: View | undefined, initial: T): T {
  const view = { ...initial }
  for (const name of Object.keys(initial) as (keyof T & string)[]) {
    const value = kept?.[name]
    if (value !== undefined && (initial[name] === null || value === null || kindOf(value) === kindOf(initial[name]))) view[name] = value as T[typeof name]
  }
  return view
}

/**
 * `const [view, setView] = useViewMemory('board:x', { query: '', tags: [] as string[] })`, where
 * `setView` changes the names it is given. `initial` is read on the first render of each `key`.
 */
export function useViewMemory<T extends { [K in keyof T]: ViewValue }>(key: string, initial: T): [T, (change: Partial<T>) => void] {
  const kept = useSyncExternalStore(views.subscribe, () => views.get(key), () => undefined)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const first = useMemo(() => initial, [key])
  const view = useMemo(() => readView(kept, first), [kept, first])
  const change = useCallback((next: Partial<T>) => {
    const changed = { ...readView(views.get(key), first), ...next }
    // Back to its initial state, it takes no room.
    if ((Object.keys(first) as (keyof T)[]).every((name) => same(changed[name], first[name]))) views.delete(key)
    else views.set(key, changed as unknown as View)
  }, [key, first])
  return [view, change]
}
