import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { ConversationDto } from '@sillage/protocol'
import type { ChatStream } from '../../lib/use-chat-stream'
import { readThreadScroll, saveThreadScroll } from '../../lib/thread-scroll'
import { useThreadEvent, type ThreadScroll } from '../../lib/use-thread-scroll'
import type { ThreadPlacement } from './use-thread-placement'

/** Room left above the message a search result opens on. */
const RESULT_OFFSET_PX = 12

/**
 * Where the thread opens: a search result, the saved reading position or the end. What happens
 * next is `ThreadScroll`'s business; this only remembers where the reader is.
 */
export function useThreadPositioning({
  scroller,
  conversationId,
  conversation,
  stream,
  placement,
  growWindowTo,
  setFlashed,
  fromEnd,
}: {
  scroller: RefObject<HTMLDivElement | null>
  conversationId: string | undefined
  conversation: Pick<ConversationDto, 'id'> | undefined
  stream: Pick<ChatStream, 'state' | 'loading'>
  placement: ThreadPlacement
  growWindowTo: (seq: number) => boolean
  setFlashed: (id: string | null) => void
  /** Opens at its end even when left elsewhere, as what it was opened from shows it. */
  fromEnd: boolean
}): () => void {
  const { thread, placed, setPlaced } = placement

  /** Message targeted by a search result, once the thread loads. */
  const [searchParams] = useSearchParams()
  const anchorSeq = Number(searchParams.get('seq'))
  const hasAnchor = Number.isInteger(anchorSeq) && anchorSeq > 0
  const anchored = useRef<number | null>(null)
  useLayoutEffect(() => { anchored.current = null }, [conversationId])

  // Not only at rest: the page may be left, or suspended by the phone, mid-gesture.
  const remember = () => { if (conversationId) rememberPlace(conversationId, thread) }
  useThreadEvent(thread, 'move', remember)
  useThreadEvent(thread, 'rest', remember)

  /**
   * Open at a specific message when arriving from search.
   *
   * Fetch earlier pages and expand the rendering window until the message is mounted. Once per target
   * only, otherwise every received event would reset scrolling for the session's remainder.
   */
  useLayoutEffect(() => {
    const node = scroller.current
    // Depend on `conversation` for the same reason as positioning below: it determines
    // whether the thread is mounted and has a measurable node.
    if (stream.loading || !conversation || !node) return
    if (!hasAnchor || anchored.current === anchorSeq) return
    if (growWindowTo(anchorSeq)) return

    // No more pages can supply this target; do not hide the thread forever if it is absent.
    anchored.current = anchorSeq

    const element = node.querySelector(`[data-seq="${anchorSeq}"]`)
    if (!placed) {
      thread.open(node, element && { element, offset: RESULT_OFFSET_PX })
      setPlaced(true)
    } else if (element) thread.toElement(element, { smooth: false })
    const target = stream.state.items.find(
      (item) => item.kind === 'message' && item.seq === anchorSeq,
    )
    if (element && target) setFlashed(target.id)
  }, [anchorSeq, hasAnchor, placed, stream.loading, stream.state.items, conversation, growWindowTo, scroller, setFlashed, setPlaced, thread])

  /**
   * Position the thread on opening, then reveal it.
   *
   * Once per conversation after the initial view and any pages needed for the saved anchor
   * arrive. Until then, `placed` keeps the changing layout hidden.
   */
  useLayoutEffect(() => {
    const node = scroller.current
    // The conversation, not just its ID: the thread renders only after metadata arrives.
    // If folding finishes first, this effect has no node to measure and would not
    // rerun when the thread mounts.
    if (placed || stream.loading || !conversationId || !conversation || !node) return
    // Search takes precedence: opening from a result must show that result, not a previous
    // reading position. The effect above opens it.
    if (hasAnchor) return

    const saved = readThreadScroll(conversationId)
    const atEnd = fromEnd || saved.atBottom
    // The remembered message may precede the window: bring it in, then resume
    // positioning on the next render while still hidden.
    if (!atEnd && growWindowTo(saved.seq)) return

    // No longer in the thread: compacted, forked or deleted. Bottom remains the right default.
    const element = atEnd ? null : node.querySelector(`[data-seq="${saved.seq}"]`)
    thread.open(node, element && { element, offset: saved.offset })
    setPlaced(true)
  }, [placed, stream.loading, conversationId, conversation, hasAnchor, fromEnd, growWindowTo, scroller, thread, setPlaced])

  // Sending overrides a pending jump to a search result or saved position. The composer can
  // already post while the first page is in flight, before toEnd has a scroller to move.
  return useCallback(() => {
    if (hasAnchor) anchored.current = anchorSeq
    if (placed) thread.toEnd()
    else if (scroller.current) {
      thread.open(scroller.current, null)
      setPlaced(true)
    }
  }, [anchorSeq, hasAnchor, placed, scroller, setPlaced, thread])
}

/**
 * Remember the reading position to reopen where the user left off: the message being read, from
 * the row on the top edge back to the one it answers. Rows above every message count from the first.
 */
function rememberPlace(conversationId: string, thread: ThreadScroll): void {
  if (!awayFromEnd(thread)) {
    saveThreadScroll(conversationId, { atBottom: true, seq: 0, offset: 0 })
    return
  }
  const read = messageInView(thread)
  if (read) saveThreadScroll(conversationId, { atBottom: false, seq: read.seq, offset: thread.offsetOf(read.element) })
}

const awayFromEnd = (thread: ThreadScroll) => !thread.view.following && thread.view.away && thread.rowInView() !== null

/** The message being read above the end of the thread, or null at the end, which is a place of its own. */
export function messageInView(thread: ThreadScroll): { element: Element; seq: number } | null {
  const row = awayFromEnd(thread) ? thread.rowInView()?.element : null
  let element: Element | null = row ?? null
  while (element && !element.hasAttribute('data-seq')) element = element.previousElementSibling
  element ??= row?.parentElement?.querySelector(':scope > [data-seq]') ?? null
  const seq = Number(element?.getAttribute('data-seq'))
  return element && Number.isInteger(seq) ? { element, seq } : null
}
