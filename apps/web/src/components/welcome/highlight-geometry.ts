import type { TourAnchor } from '../tour/anchors'

// Finding an anchor on screen and placing a bubble beside it, for the agent's highlights
// (`InterfaceHighlight`). Apart from the anchors themselves, which a server test reads without a DOM.

export interface Box {
  top: number
  left: number
  width: number
  height: number
}

/** Room left between the highlighted element and the frame drawn around it. */
export const HALO = 6
/** Gap between that frame and the bubble. */
const GAP = 12
const MARGIN = 12

/** The element an anchor marks, when it is really on screen: rendered, in view, and not inert. */
export function anchorOf(id: TourAnchor): HTMLElement | null {
  for (const node of document.querySelectorAll<HTMLElement>(`[data-tour="${id}"]`)) {
    const rect = node.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) continue
    // A side layer keeps its content mounted for a moment, slid off its edge.
    if (rect.right <= 0 || rect.left >= window.innerWidth) continue
    if (node.closest('[inert]')) continue
    return node
  }
  return null
}

export function boxOf(node: HTMLElement): Box {
  const rect = node.getBoundingClientRect()
  return { top: rect.top, left: rect.left, width: rect.width, height: rect.height }
}

export const sameBox = (a: Box | null, b: Box | null) =>
  a === b || (a !== null && b !== null && a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height)

/**
 * Beside the element when there is room (the rail and the column sit on the left), otherwise
 * under it, otherwise above; kept inside the window in every case. Without an element, centred.
 */
export function bubblePlace(frame: Box | null, size: { width: number; height: number }): { top: number; left: number } {
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const clampLeft = (left: number) => Math.max(MARGIN, Math.min(left, viewport.width - size.width - MARGIN))
  const clampTop = (top: number) => Math.max(MARGIN, Math.min(top, viewport.height - size.height - MARGIN))
  if (!frame) return { top: clampTop((viewport.height - size.height) / 2), left: clampLeft((viewport.width - size.width) / 2) }

  const right = frame.left + frame.width + GAP
  if (right + size.width + MARGIN <= viewport.width && frame.width < viewport.width / 2) {
    return { top: clampTop(frame.top), left: right }
  }
  const leftSide = frame.left - GAP - size.width
  if (leftSide >= MARGIN && frame.width < viewport.width / 2) return { top: clampTop(frame.top), left: leftSide }
  const below = frame.top + frame.height + GAP
  const centred = clampLeft(frame.left + frame.width / 2 - size.width / 2)
  if (below + size.height + MARGIN <= viewport.height) return { top: below, left: centred }
  const above = frame.top - GAP - size.height
  if (above >= MARGIN) return { top: above, left: centred }
  // Taller than the window allows on either side: over the element's lower part, still readable.
  return { top: clampTop(viewport.height - size.height - MARGIN), left: centred }
}
