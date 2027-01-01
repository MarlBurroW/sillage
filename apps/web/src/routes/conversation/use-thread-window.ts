import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChatStream } from '../../lib/use-chat-stream'
import type { ChatRow } from '../../lib/tool-rows'
import {
  INITIAL_WINDOW_ROWS,
  WINDOW_STEP_ROWS,
  windowRows,
  windowToReveal,
  type ThreadWindow,
} from '../../lib/thread-window'
import { useThreadEvent, type ThreadScroll } from '../../lib/use-thread-scroll'

interface ThreadWindowState {
  view: ThreadWindow
  reveal: (itemId: string) => boolean
  loadEarlier: () => void
  growWindowTo: (seq: number) => boolean
}

/**
 * Which rows of the thread are mounted, and how earlier ones are brought in: by themselves, well
 * before the reader reaches the first one. See `thread-window`.
 */
export function useThreadWindow({
  conversationId,
  rows,
  findOpen,
  turnsOpen,
  stream,
  thread,
}: {
  conversationId: string | undefined
  rows: ChatRow[]
  findOpen: boolean
  /** The list of turns is open. */
  turnsOpen: boolean
  stream: Pick<ChatStream, 'state' | 'hasMore' | 'loading' | 'loadingOlder' | 'error' | 'loadOlder'>
  thread: ThreadScroll
}): ThreadWindowState {
  const { loadOlder } = stream

  /** Mounted row count, from the end. See `thread-window`. */
  const [windowSize, setWindowSize] = useState(INITIAL_WINDOW_ROWS)

  // A different conversation starts from the end; otherwise it would open with as
  // many expanded rows as the previous one, unrelated to its own length.
  useLayoutEffect(() => {
    setWindowSize(INITIAL_WINDOW_ROWS)
  }, [conversationId])

  // Both look through the whole conversation.
  const whole = findOpen || turnsOpen
  useEffect(() => {
    if (whole && stream.hasMore && !stream.loadingOlder && !stream.error && !stream.loading) void loadOlder()
  }, [whole, stream.hasMore, stream.loadingOlder, stream.error, stream.loading, loadOlder, stream.state.items])

  const view = useMemo(
    // Thread search traverses the DOM: windowing would search truncated content and
    // report too few matches. Keep everything mounted while search
    // is open.
    () => windowRows(rows, findOpen ? Number.POSITIVE_INFINITY : windowSize),
    [rows, windowSize, findOpen],
  )

  /** Mount a row preceding the window. False if absent from the thread. */
  const reveal = useCallback(
    (itemId: string) => {
      const needed = windowToReveal(rows, itemId)
      if (needed === null) return false
      setWindowSize((size) => Math.max(size, needed))
      return true
    },
    [rows],
  )

  /** One step at a time: the next is asked for once the rows of this one are measured. */
  const asked = useRef(false)
  useLayoutEffect(() => { asked.current = false }, [view, stream.loadingOlder])

  const loadEarlier = useCallback(() => {
    if (asked.current || stream.loadingOlder || (view.hidden === 0 && !stream.hasMore)) return
    asked.current = true
    // Room is made before the page arrives: its rows are then mounted in the render that brings
    // them, rather than counted as hidden first and mounted by a second one.
    setWindowSize((size) => size + WINDOW_STEP_ROWS)
    if (view.hidden === 0) void loadOlder()
  }, [view.hidden, stream.hasMore, stream.loadingOlder, loadOlder])

  // Not after a failure: the button in the thread is then the way to try again.
  useThreadEvent(thread, 'nearTop', () => { if (!findOpen && !stream.loading && !stream.error) loadEarlier() })

  /**
   * Mount a message before the window by its `seq`.
   *
   * Return true while a page request or window expansion will produce another render. Both
   * opening paths keep the thread hidden until the requested message can be positioned.
   */
  const growWindowTo = useCallback(
    (seq: number): boolean => {
      const target = stream.state.items.find(
        (item) => item.kind === 'message' && item.seq === seq,
      )
      if (!target) {
        if (stream.hasMore && !stream.error) {
          if (!stream.loadingOlder) void loadOlder()
          return true
        }
        return false
      }
      const needed = windowToReveal(rows, target.id)
      if (needed === null || needed <= windowSize) return false
      setWindowSize(needed)
      return true
    },
    [stream.state.items, rows, windowSize, stream.hasMore, stream.error, stream.loadingOlder, loadOlder],
  )

  return { view, reveal, loadEarlier, growWindowTo }
}
