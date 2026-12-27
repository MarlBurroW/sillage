import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { ChatRow } from '../../lib/tool-rows'
import type { TurnMarker } from '../../lib/turns'
import { useThreadEvent, type ThreadScroll } from '../../lib/use-thread-scroll'

/** Must cover the `sg-flash-turn` animation, otherwise the ring cuts off abruptly. */
const FLASH_DURATION_MS = 1500

type TurnAnchors = RefObject<Map<string, HTMLElement>>

interface TurnNavigation {
  /** Each turn's position in the thread, populated from user messages. */
  turnAnchors: TurnAnchors
  /** Last turn reached by a jump, highlighted briefly for orientation. */
  flashed: string | null
  setFlashed: (id: string | null) => void
  jumpToTurn: (id: string) => void
  /** The turn being read, null above the first one. */
  currentTurn: () => string | null
  step: (direction: -1 | 1) => void
}

/** Turns in the DOM, in thread order. */
function mountedTurns(turns: TurnMarker[], anchors: Map<string, HTMLElement>): HTMLElement[] {
  return turns.flatMap((turn) => anchors.get(turn.id) ?? [])
}

/** Index of the first turn that starts below a line, by halves: measuring them all would cost a layout read each. */
function firstBelow(anchors: HTMLElement[], thread: ThreadScroll, line: number): number {
  let low = 0
  let high = anchors.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (thread.offsetOf(anchors[middle]!) > line) high = middle
    else low = middle + 1
  }
  return low
}

/** Jumps to a turn, and the previous/next arrows. */
export function useTurnNavigation({
  thread,
  turns,
  view,
  reveal,
  loadEarlier,
  hasMore,
}: {
  thread: ThreadScroll
  turns: TurnMarker[]
  view: { rows: ChatRow[]; hidden: number }
  reveal: (itemId: string) => boolean
  loadEarlier: () => void
  /** The server holds turns before the first of `turns`, and did not just fail to give them. */
  hasMore: boolean
}): TurnNavigation {
  const turnAnchors = useRef(new Map<string, HTMLElement>())
  /** Last turn reached by a jump, highlighted briefly for orientation. */
  const [flashed, setFlashed] = useState<string | null>(null)
  /** A turn not there yet, or the one before the first loaded: jump once it is mounted, unless the reader moved on. */
  const pendingJump = useRef<({ id: string } | { before: string | undefined }) & { from: number } | null>(null)

  const jumpToTurn = useCallback(
    (id: string) => {
      const anchor = turnAnchors.current.get(id)
      // The ruler lists all turns, including those before the window: mount them, then
      // resume the jump from the layout effect once the anchor exists.
      if (!anchor) {
        if (reveal(id)) pendingJump.current = { id, from: thread.position }
        return
      }
      pendingJump.current = null
      thread.toElement(anchor)
      // In dense threads, landing without knowing where is little better than not moving:
      // highlight the destination message.
      setFlashed(id)
    },
    [reveal, thread],
  )

  const currentTurn = useCallback(() => {
    const mounted = turns.filter((turn) => turnAnchors.current.has(turn.id))
    return mounted[firstBelow(mountedTurns(turns, turnAnchors.current), thread, thread.boxHeight / 3) - 1]?.id ?? null
  }, [turns, thread])

  // Before paint: the thread sets off from where the reader was, not from where the new rows
  // pushed them.
  useLayoutEffect(() => {
    const jump = pendingJump.current
    if (!jump) return
    if (Math.abs(thread.position - jump.from) > 2) {
      pendingJump.current = null
      return
    }
    if ('id' in jump) {
      if (turnAnchors.current.has(jump.id)) jumpToTurn(jump.id)
      return
    }
    const previous = turns[turns.findIndex((turn) => turn.id === jump.before) - 1]
    if (previous) jumpToTurn(previous.id)
    // A page may hold a single long turn without its question.
    else if (hasMore) loadEarlier()
    else pendingJump.current = null
  }, [view.rows, turns, hasMore, loadEarlier, jumpToTurn, thread])

  // The ring clears itself; otherwise it would remain on a long-abandoned message
  // and stop meaning “you just arrived here”.
  useEffect(() => {
    if (!flashed) return
    const timer = setTimeout(() => setFlashed(null), FLASH_DURATION_MS)
    return () => clearTimeout(timer)
  }, [flashed])

  /**
   * Next or previous turn from the scroll position.
   *
   * Deliberately not from the visible turns: after a jump, the preceding turn remains visible
   * because its region extends to the next message. Taking the first visible turn repeatedly
   * returned to the same place, preventing the next arrow from descending.
   */
  const step = useCallback(
    (direction: -1 | 1) => {
      const anchors = mountedTurns(turns, turnAnchors.current)
      // Pressed again on the way: from the turn it was heading to, or fast presses would count for one.
      const heading = anchors.findIndex((anchor) => anchor === thread.heading)
      // Tolerance: jumps land 12 px above a turn, and positions are rounded. Without it, the
      // just-reached turn appears “below” itself, leaving the arrow stuck in place.
      const index = heading >= 0 ? heading + direction
        : direction === 1 ? firstBelow(anchors, thread, 16) : firstBelow(anchors, thread, 7) - 1
      const anchor = anchors[index]
      const target = anchor && turns.find((turn) => turnAnchors.current.get(turn.id) === anchor)
      if (target) {
        jumpToTurn(target.id)
        return
      }
      if (direction === 1) return

      // Nothing mounted above, but the conversation continues before the window, or on the server:
      // without this fallback, the arrow would stop at the first displayed turn as if it began there.
      const first = turns.findIndex((turn) => turnAnchors.current.has(turn.id))
      const previous = turns[(first < 0 ? turns.length : first) - 1]
      if (previous) jumpToTurn(previous.id)
      else if (hasMore) {
        pendingJump.current = { before: turns[0]?.id, from: thread.position }
        loadEarlier()
      } else thread.toTop()
    },
    [jumpToTurn, turns, hasMore, loadEarlier, thread],
  )

  return { turnAnchors, flashed, setFlashed, jumpToTurn, currentTurn, step }
}

/**
 * Turns whose regions intersect the viewport. A turn spans from its user message to the next,
 * keeping long turns highlighted while reading anywhere within them. For the component that shows
 * them alone: they change with the scroll, and the page must not be rendered for it.
 */
export function useVisibleTurns(thread: ThreadScroll, turns: TurnMarker[], turnAnchors: TurnAnchors): Set<string> {
  const [visible, setVisible] = useState<Set<string>>(() => new Set())
  const sync = () => {
    const anchors = mountedTurns(turns, turnAnchors.current)
    const from = Math.max(0, firstBelow(anchors, thread, 0) - 1)
    const to = firstBelow(anchors, thread, thread.boxHeight - 1)
    const inView = new Set(anchors.slice(from, to))
    const next = turns.filter((turn) => inView.has(turnAnchors.current.get(turn.id)!)).map((turn) => turn.id)
    // A new set on every scroll event would continuously redraw the ruler:
    // replace state only when it actually changes.
    setVisible((current) => current.size === next.length && next.every((id) => current.has(id)) ? current : new Set(next))
  }
  useThreadEvent(thread, 'move', sync)
  // Mounted once the thread is placed: nothing else tells it where the reader is.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Later changes come with `move`.
  useLayoutEffect(sync, [thread])
  return visible
}
