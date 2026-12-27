import type { PanelTab } from './panel'

/** Where one stands in the tool panel of a phone, and which of its tabs are in reach. No state here. */

/**
 * What the panel shows on a phone, where one place covers the other: a tab at its list, or one thing
 * opened from it (a file, a turn's changes, an agent's thread).
 */
export interface PanelPlace {
  tab: PanelTab
  /** What is open in the tab; null at its list. Files has one place for its editor, whatever the file. */
  view: string | null
  /** Shown because the tab asked for is not there: not yet, or no more. Never a place to come back to. */
  standIn?: boolean
}

const same = (a: PanelPlace, b: PanelPlace) => a.tab === b.tab && a.view === b.view

/**
 * The places gone through since the panel opened, the one on screen last. Back leads to the one
 * before; from the first, to the conversation. A tab chosen in the strip starts over from its list,
 * and so do one that stands in for another and the one it stood in for.
 */
export function followTrail(trail: PanelPlace[], place: PanelPlace, chosen = false): PanelPlace[] {
  const last = trail.at(-1)
  if (last && !chosen && same(last, place) && !last.standIn === !place.standIn) return trail
  if (chosen || place.standIn || last?.standIn) return place.view === null ? [place] : [{ tab: place.tab, view: null }, place]
  const at = trail.findIndex((past) => same(past, place))
  if (at !== -1) return trail.slice(0, at + 1)
  return [...trail, place]
}

/** Room for one tab: a thumb's width, with air. */
const SLOT_PX = 60

/** The tabs in the strip and those behind « Plus », which takes the last place when they do not all fit. */
export function stripTabs<T>(tabs: readonly T[], width: number): { shown: T[]; more: T[] } {
  const slots = Math.max(2, Math.floor(width / SLOT_PX))
  return tabs.length <= slots ? { shown: [...tabs], more: [] } : { shown: tabs.slice(0, slots - 1), more: tabs.slice(slots - 1) }
}
