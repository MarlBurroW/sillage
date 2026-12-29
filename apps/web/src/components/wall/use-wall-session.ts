import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { announceWall, closeOverWall, openOverWall } from '../../lib/activity'
import { UNDER_WAY_MS } from './window-motion'

/** A window in front of the wall, and the session it shows. */
export interface WallWindow {
  /** Tells it from the others: it may show several sessions in a row. */
  key: number
  id: string
  /** `left` once back on the wall: its card is remembered, so it can stay where the eye left it. */
  phase: 'opening' | 'open' | 'leaving' | 'left'
}

/** Whether a window is in front of the wall, or on its way there. */
export const isAhead = (one: WallWindow | undefined): one is WallWindow & { phase: 'opening' | 'open' } => one?.phase === 'opening' || one?.phase === 'open'

export const isMoving = ({ phase }: WallWindow): boolean => phase === 'opening' || phase === 'leaving'

/**
 * Brings a session to the front. The window already there shows it instead of another one, or turns
 * back if it was returning to this very card. On its way to another one, it goes on: each session
 * comes out of its own card.
 */
function show(windows: WallWindow[], id: string): WallWindow[] {
  const front = windows.at(-1)
  if (isAhead(front)) return front.id === id ? windows : [...windows.slice(0, -1), { ...front, id }]
  if (front?.phase === 'leaving' && front.id === id) return [...windows.slice(0, -1), { ...front, phase: 'opening' }]
  return [...windows.filter((one) => one.phase === 'leaving'), { key: (front?.key ?? 0) + 1, id, phase: 'opening' }]
}

function send(windows: WallWindow[]): WallWindow[] {
  const front = windows.at(-1)
  return isAhead(front) ? [...windows.slice(0, -1), { ...front, phase: 'leaving' }] : windows
}

/**
 * The sessions in the foreground of the wall: one, the last of the list, and for a moment those on
 * their way back when it opens. The address names it (`tile`), so the list beside the wall, a link
 * and the Back button all reach it. What is on screen lives here instead: the window answers a click
 * before the address has changed, and outlives it on the way back to its card.
 */
export function useWallSession() {
  const asked = useSearchParams()[0].get('tile')
  // Its identity changes with the address, which would draw every card again.
  const navigateNow = useNavigate()
  const navigate = useRef(navigateNow)
  navigate.current = navigateNow
  const [windows, setWindows] = useState<WallWindow[]>(asked ? show([], asked) : [])
  const [followed, setFollowed] = useState(asked)
  /** Sessions opened here, which the address has still to name. */
  const [announced, setAnnounced] = useState<string[]>([])
  if (asked !== followed) {
    setFollowed(asked)
    // It comes late on a busy page: a window closed meanwhile must not open again with it.
    const echo = asked === null ? -1 : announced.indexOf(asked)
    setAnnounced(echo < 0 ? [] : announced.slice(echo + 1))
    if (echo < 0) setWindows((current) => asked ? show(current, asked) : send(current))
  }

  // Going back draws the whole page again: not before the window is on its way. Once only, or it
  // would leave the wall itself.
  const front = windows.at(-1)
  const closed = asked !== null && front !== undefined && !isAhead(front)
  useEffect(() => {
    if (!closed) return
    const timer = setTimeout(() => closeOverWall(navigate.current), UNDER_WAY_MS)
    return () => clearTimeout(timer)
  }, [closed])

  const open = useCallback((id: string) => {
    setWindows((current) => show(current, id))
    setAnnounced((ids) => [...ids, id])
    openOverWall(id, navigate.current)
  }, [])

  // The list beside the wall lights the row of the session in front, and opens another one, as fast as the wall itself.
  const ahead = isAhead(front) ? front.id : null
  useLayoutEffect(() => announceWall(ahead, open), [ahead, open])

  const arrived = useCallback((key: number) => setWindows((current) =>
    current.map((one) => one.key === key && one.phase === 'opening' ? { ...one, phase: 'open' } : one)), [])

  const close = useCallback(() => setWindows(send), [])

  const left = useCallback((key: number) => setWindows((current) => current.at(-1)?.key === key
    ? [...current.slice(0, -1), { ...current.at(-1)!, phase: 'left' }]
    : current.filter((one) => one.key !== key)), [])

  return { windows, open, arrived, close, left }
}
