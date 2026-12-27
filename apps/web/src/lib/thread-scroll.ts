import { persistedMap } from './persisted-map'

/**
 * Reading position per conversation. Conversation pages do not remount when switching threads;
 * without external memory, returning mid-thread opened elsewhere and required manually finding the
 * old position. Anchor to a message rather than height: new content, expanded blocks, and
 * rendering-window changes invalidate saved `scrollTop`. Keep only the nearby offset in pixels.
 * Kept a day on the device, for the app a phone closed in the meantime; older positions no longer
 * reflect the conversation, and reopening at the bottom is then preferable.
 */
interface ThreadScroll {
  /**
   * The thread was following live output. Reopen at the bottom regardless of new content, unlike an
   * anchor on the last known message.
   */
  atBottom: boolean
  /** Topmost displayed message by `seq`. Ignored when `atBottom`. */
  seq: number
  /** Distance from this message's top to the visible area's top. */
  offset: number
}

const AT_BOTTOM: ThreadScroll = { atBottom: true, seq: 0, offset: 0 }

const positions = persistedMap<ThreadScroll>('reading', {
  maxEntries: 128,
  maxAge: 24 * 60 * 60 * 1000,
  validate: (stored) => {
    const position = stored as Partial<ThreadScroll> | null
    return position?.atBottom === false && Number.isInteger(position.seq) && typeof position.offset === 'number' ? position as ThreadScroll : null
  },
})

export function readThreadScroll(conversationId: string): ThreadScroll {
  return positions.get(conversationId) ?? AT_BOTTOM
}

export function saveThreadScroll(conversationId: string, position: ThreadScroll): void {
  // The bottom is where a thread opens anyway: only a place in the middle is worth remembering. Nor
  // is a message still on its way a place: the journal has not given it one.
  if (position.atBottom || !Number.isInteger(position.seq)) positions.delete(conversationId)
  else positions.set(conversationId, position)
}
