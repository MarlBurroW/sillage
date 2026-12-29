import { useLayoutEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { LAYOUT_REST_MS, layoutChanging } from './viewport'

/** What stands on the page right now, by key. */
const standing = new Map<string, { value: unknown }>()

/**
 * `useState` that goes from one layout to the other. A phone and a larger screen draw many pages with
 * components of their own: a window made narrow, or a tablet's screen being split, takes one off as it
 * puts the other on, and an open window would close with what was typed in it, a secret shown only
 * once among others. The one that comes is drawn while the one that goes still stands, and starts from
 * what it holds. At any other time it starts from `initial`, as `useState` does: a window closed then
 * opened again, a row that goes from one list to another.
 *
 * `key` says what the value is and of what (`mcp.form:${id}`): two that stand at once have two keys.
 * Where the page can hold its content in both frames, `useKeptContent` moves the content itself.
 */
export function useCarriedState<T>(key: string, initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    // Asked first, always: the first call is what starts to watch the layout.
    const there = layoutChanging() ? standing.get(key) : undefined
    if (there) return there.value as T
    return initial instanceof Function ? initial() : initial
  })
  useLayoutEffect(() => {
    const mine = { value }
    standing.set(key, mine)
    const drop = () => { if (standing.get(key) === mine) standing.delete(key) }
    // Not at once: what a window holds is drawn one pass after the window, once the former is gone.
    // A width that goes over the limit and straight back takes off a window before it has drawn that:
    // meanwhile nobody holds the text, which waits for the page to have come to rest.
    return () => { if (layoutChanging()) setTimeout(drop, LAYOUT_REST_MS); else queueMicrotask(drop) }
  }, [key, value])
  return [value, setValue]
}
