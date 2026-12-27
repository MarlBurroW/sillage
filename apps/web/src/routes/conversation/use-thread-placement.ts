import { useEffect, useLayoutEffect, useState } from 'react'
import { recordPerformance } from '../../lib/performance-diagnostics'
import { useThreadScroll, type ThreadScroll } from '../../lib/use-thread-scroll'

/** Distance from the bottom within which scrolling down, or opening there, follows it again. */
const FOLLOW_ZONE_PX = 120

/**
 * Beyond this, journal replay is no longer instant and needs an indicator.
 *
 * Hide the thread while it builds, sufficient for one or two frames. A twenty-thousand-event
 * thread requires roughly forty sequential pages, each cursor derived from the previous page's
 * last `seq`; hiding alone would make the screen look dead. Delay long enough that ordinary
 * conversations open without ever showing it.
 */
const SLOW_REPLAY_MS = 400

export interface ThreadPlacement {
  thread: ThreadScroll
  placed: boolean
  setPlaced: (placed: boolean) => void
  slowReplay: boolean
}

/**
 * Whether the thread is shown yet, and what moves it once it is.
 *
 * Declared before the window and navigation hooks: its layout effects must keep running first,
 * as they did when everything lived in the page.
 */
export function useThreadPlacement(conversationId: string | undefined): ThreadPlacement {
  const thread = useThreadScroll(FOLLOW_ZONE_PX)
  /**
   * The thread is positioned and ready to show.
   *
   * False throughout journal replay: content is built in batches at a meaningless position, and
   * exposing it would show scaffolding. Also false during conversation switches while the
   * previous thread remains mounted.
   */
  const [placed, setPlaced] = useState(false)
  /** Replay has lasted long enough for a hidden thread to look like a dead screen. */
  const [slowReplay, setSlowReplay] = useState(false)

  // Before paint, resetting `placed` on a different conversation: the page is not remounted
  // between threads, so the new ID's first render still contains the old thread at its old
  // position, which would briefly appear under the new title.
  useLayoutEffect(() => {
    setPlaced(false)
    return () => thread.close()
  }, [conversationId, thread])

  // Arm the indicator only after hiding the thread, and disarm when shown:
  // ordinary conversations never reach the timeout, so nothing flashes
  // between threads.
  useEffect(() => {
    setSlowReplay(false)
    if (placed) return
    const timer = setTimeout(() => setSlowReplay(true), SLOW_REPLAY_MS)
    return () => clearTimeout(timer)
  }, [placed, conversationId])

  useEffect(() => {
    if (placed) recordPerformance('thread-visible')
  }, [placed])

  return { thread, placed, setPlaced, slowReplay }
}
