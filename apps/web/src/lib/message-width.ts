import { PANEL_LEAST, standardWidth, widthOver } from './panel-width'

/**
 * How wide a message is beside the list it was opened from, in a page `page` wide. The list keeps
 * room for its tabs and its keys, so that nothing in it moves when a message opens: that is more
 * than a page needs beside the tool panel. With less, the message lies over the list, which stays
 * as it was. Pixels here are those of a root of 16 (lib/root-scale.ts).
 */
export const LIST_LEAST = 656

export interface MessageWidth {
  /** Beside the list rather than over it. */
  beside: boolean
  width: number
  min: number
  max: number
}

export function messageWidth(page: number, wanted: number | null): MessageWidth {
  const max = page - LIST_LEAST
  if (max < PANEL_LEAST) return { beside: false, ...widthOver(page, wanted) }
  return { beside: true, width: Math.min(max, Math.max(PANEL_LEAST, wanted ?? standardWidth(page))), min: PANEL_LEAST, max }
}

const KEY = 'sillage.message.width'

/** The width this device was left with; the standard one until someone moves the edge. */
export function storedMessageWidth(): number | null {
  const width = Number(localStorage.getItem(KEY))
  return width > 0 ? width : null
}

export function storeMessageWidth(width: number | null): void {
  if (width === null) localStorage.removeItem(KEY)
  else localStorage.setItem(KEY, String(width))
}
