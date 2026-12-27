/** The arithmetic of a row that follows the finger sideways (components/phone/SwipeRow.tsx), apart from the DOM. */

/** What stands at each side of the row, in pixels. */
export interface SwipeSides {
  /** Width of the buttons a swipe to the left uncovers; 0 without any. */
  reveal: number
  /** Whether a swipe to the right does something. */
  leads: boolean
}

/** Past this, letting go of a swipe to the right does what it shows. */
export const LEAD_COMMIT = 84
/** Before this, a finger is still pressing, or about to scroll. */
export const SWIPE_SLOP = 10
/** The strip where iOS reads its own way back: a swipe from there is the browser's. */
const EDGE = 24
/** Fast enough to finish the movement by itself, in pixels per millisecond. */
const FLICK = 0.35

/** iOS's own resistance past an end: more and more finger for less and less row. */
const resist = (over: number) => (1 - 1 / (over * 0.55 / 160 + 1)) * 160

/**
 * Whether a finger has set out sideways. `null` until it has moved enough to say; the browser keeps
 * the scroll when it goes up or down (`touch-action: pan-y`).
 */
export function swipeStarts(from: { x: number }, dx: number, dy: number, sides: SwipeSides, open: boolean): boolean | null {
  if (Math.hypot(dx, dy) < SWIPE_SLOP) return null
  if (from.x < EDGE || Math.abs(dx) < Math.abs(dy) * 1.3) return false
  return open || (dx < 0 ? sides.reveal > 0 : sides.leads)
}

/** Where the row stands, from where it was and how far the finger went. */
export function swipeOffset(start: number, dx: number, { reveal, leads }: SwipeSides): number {
  const wanted = start + dx
  if (wanted < -reveal) return -reveal - resist(-reveal - wanted)
  // An open row closes to its place before it could lead anywhere.
  if (wanted > 0 && (!leads || start < 0)) return resist(wanted) / 3
  return wanted > LEAD_COMMIT ? LEAD_COMMIT + resist(wanted - LEAD_COMMIT) : wanted
}

/** What letting go does. `velocity` in pixels per millisecond, to the right when positive. */
export function settleSwipe(offset: number, velocity: number, { reveal, leads }: SwipeSides): 'closed' | 'open' | 'lead' {
  if (offset > 0) return leads && offset >= LEAD_COMMIT && velocity > -FLICK ? 'lead' : 'closed'
  if (reveal === 0 || velocity > FLICK) return 'closed'
  return velocity < -FLICK || offset < -reveal / 2 ? 'open' : 'closed'
}
