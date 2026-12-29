import { useEffect } from 'react'
import { persistedMap } from './persisted-map'

/** How many there were the last time, while the answer is on its way: `Count` keeps that much room and draws nothing. */
export interface AwaitedCount { awaited: number }
export type CountValue = number | AwaitedCount

/** What each list held when it was last seen on this device, by account. */
const seen = persistedMap<number>('counts', {
  maxEntries: 100,
  validate: (stored) => typeof stored === 'number' && Number.isInteger(stored) && stored >= 0 ? stored : null,
})

/**
 * `count` is undefined as long as nobody knows. A list that was empty has nothing to keep room for;
 * one never seen has a figure's, unless it is most often empty (`rare`).
 */
export function countShown(count: number | undefined, before: number | undefined, rare = false): CountValue | undefined {
  if (count !== undefined) return count || undefined
  return before === 0 || (rare && before === undefined) ? undefined : { awaited: before ?? 0 }
}

/**
 * How many a page or one of its tabs holds, for `count` of a bar, of tabs, of a segmented choice. A
 * figure that comes after the words beside it would push them: until it is known, its room is kept,
 * as wide as the one the last visit left. Never drawn meanwhile: it may no longer be true.
 */
export function useAwaitedCount(name: string, count: number | undefined, rare?: boolean): CountValue | undefined {
  useEffect(() => { if (count !== undefined && seen.get(name) !== count) seen.set(name, count) }, [name, count])
  return countShown(count, seen.get(name), rare)
}

/** Whether that list was empty the last time: what only stands over lines (its search, its filters) keeps no room for the answer. */
export function wasEmpty(name: string): boolean {
  return seen.get(name) === 0
}

/** The lines to draw in outline until that list comes: as many as it had, within what a page shows at once. */
export function rowsAwaited(name: string, most = 12): number {
  const before = seen.get(name)
  return before === undefined ? 3 : Math.min(most, Math.max(1, before))
}
