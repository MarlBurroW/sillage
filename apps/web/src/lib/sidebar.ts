import { useSyncExternalStore } from 'react'

/**
 * Side navigation state shared outside React. Folding hides the column only: the rail stays, so
 * its current entry reopens the list and no view has to reserve room for a restore button.
 */

const HIDDEN_KEY = 'sillage.sidebarHidden'
const WIDTH_KEY = 'sillage.sidebarWidth'

/**
 * Below this width conversation titles lack useful line space; above it navigation occupies more
 * space than its destinations.
 */
export const MIN_WIDTH = 200
export const MAX_WIDTH = 480

// Written out rather than through `createPreference`, which stores `String(value)`: this flag has
// always been stored as '1' and '0'.
let hidden = localStorage.getItem(HIDDEN_KEY) === '1'
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Whether the column is folded on wide screens. The storage key predates the rail. */
export function useNavColumnFolded(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => hidden,
    () => false,
  )
}

/** Told of each change before React draws it, when asked for as a module loads: the page still stands as it did. */
export const onNavColumnFold = subscribe

/** Folded state outside React, for handlers attached once. */
export function isNavColumnFolded(): boolean {
  return hidden
}

export function setNavColumnFolded(next: boolean): void {
  if (next === hidden) return
  hidden = next
  localStorage.setItem(HIDDEN_KEY, next ? '1' : '0')
  for (const listener of listeners) listener()
}

/**
 * Desktop width published as a CSS variable rather than React state. Dragging emits an event per
 * frame; rerendering the shell and all conversations each time would lag. `persist` is true only on
 * release because `localStorage` writes are synchronous. Returns the actual clamped width.
 */
export function setSidebarWidth(px: number, persist: boolean): number {
  const width = Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, px)))
  document.documentElement.style.setProperty('--sidebar-desktop-width', `${width}px`)
  if (persist) localStorage.setItem(WIDTH_KEY, String(width))
  return width
}

/** Back to the first width, the one of someone who never touched it: it follows the stylesheet again. */
export function resetSidebarWidth(): void {
  document.documentElement.style.removeProperty('--sidebar-desktop-width')
  localStorage.removeItem(WIDTH_KEY)
}

/** Restore chosen width. Without a saved value, write nothing: CSS remains the sole source of the default. */
export function restoreSidebarWidth(): void {
  const stored = Number(localStorage.getItem(WIDTH_KEY))
  if (Number.isFinite(stored) && stored > 0) setSidebarWidth(stored, false)
}
