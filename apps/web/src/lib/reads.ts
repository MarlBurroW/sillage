import { useEffect, useRef } from 'react'
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { ConversationDto } from '@sillage/protocol'
import { api } from './api'
import { queryKeys } from './query-keys'

/**
 * Something happened in this thread since the account's last visit. Take the maximum of the REST
 * and socket sequences: the former dates from list loading, the latter covers only subsequent
 * pushes. Neither is complete alone.
 */
export function isUnread(conversation: ConversationDto, pushedSeq: number): boolean {
  return Math.max(conversation.lastNotableSeq, pushedSeq) > conversation.lastReadSeq
}

/**
 * A running turn pushes a `seq` every few dozen milliseconds. Send read cursors at fixed intervals
 * rather than on each change, avoiding one round trip per token in long conversations.
 */
const MARK_INTERVAL_MS = 2000

/**
 * Whether the thread is in view rather than under a panel or a window, which on a phone
 * cover all of it: what arrives meanwhile has not been read.
 */
function inView(): boolean {
  const thread = document.querySelector('[data-thread-scroller]')
  if (!thread) return true
  const { left, top, width, height } = thread.getBoundingClientRect()
  return thread.contains(document.elementFromPoint(left + width / 2, top + height / 2))
}

/**
 * Write the cache rather than invalidate: only a server-confirmed integer changed, and rereading
 * the whole list would flash the sidebar every turn. The partial key matches both global and
 * per-project lists holding the same objects.
 */
function applyReadCursor(
  queryClient: QueryClient,
  conversationId: string,
  lastReadSeq: number,
): void {
  queryClient.setQueriesData<ConversationDto[]>({ queryKey: queryKeys.conversations.root() }, (list) =>
    list?.map((entry) => (entry.id === conversationId ? { ...entry, lastReadSeq } : entry)),
  )
}

/** Marks a session as read from a list, without opening it. */
export function useMarkRead() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, seq }: { id: string; seq: number }) => api.post<{ lastReadSeq: number }>(`/api/conversations/${id}/read`, { seq }),
    onSuccess: ({ lastReadSeq }, { id }) => applyReadCursor(queryClient, id, lastReadSeq),
  })
}

/**
 * Maintain the open thread's read cursor. Deliberately send nothing extra when leaving mid-turn:
 * content arriving afterward occurred while looking elsewhere and must become unread. The last send
 * is at most `MARK_INTERVAL_MS` old, bounding rediscovered content to the few seconds before
 * leaving.
 */
export function useTrackRead(conversationId: string | undefined, lastSeq: number, report?: (through: number) => Promise<void>): void {
  const queryClient = useQueryClient()

  // Keep `seq` in a ref: the interval mounts once per conversation and must read the current value,
  // not the captured initial one.
  const reportRef = useRef(report)
  reportRef.current = report
  const seqRef = useRef(lastSeq)
  seqRef.current = lastSeq

  // Keep the sender in a ref too, so the progress effect invokes the current conversation's sender
  // without remounting on every `seq`.
  const sendRef = useRef<() => void>(() => {})

  useEffect(() => {
    if (!conversationId) return

    let confirmed = 0
    let inFlight = false
    let attemptedAt = 0

    const send = async () => {
      // Background tabs keep ticking. Without this check, leaving Sillage open while an agent works
      // would mark the conversation read continuously, precisely the situation unread tracking must
      // cover.
      if (document.visibilityState !== 'visible') return

      const seq = seqRef.current
      if (inFlight || seq <= confirmed) return
      // Send immediately first, then space subsequent sends: running turns push a `seq` every few
      // dozen milliseconds.
      if (attemptedAt > 0 && Date.now() - attemptedAt < MARK_INTERVAL_MS) return
      if (!inView()) return

      inFlight = true
      attemptedAt = Date.now()
      try {
        if (reportRef.current) {
          await reportRef.current(seq)
          confirmed = seq
          return
        }
        const result = await api.post<{ lastReadSeq: number }>(
          `/api/conversations/${conversationId}/read`,
          { seq },
        )
        // Advance on response rather than send: retry a lost POST on the next tick or the
        // conversation would stay unread for the whole visit.
        confirmed = result.lastReadSeq
        applyReadCursor(queryClient, conversationId, result.lastReadSeq)
      } catch (error) {
        console.warn('[sillage] curseur de lecture non enregistré, nouvel essai :', error)
      } finally {
        inFlight = false
      }
    }

    sendRef.current = () => void send()
    const timer = window.setInterval(() => void send(), MARK_INTERVAL_MS)
    return () => { clearInterval(timer); sendRef.current = () => {} }
  }, [conversationId, queryClient])

  // Opening a thread must clear unread immediately rather than on the next tick: long histories
  // require several pages, and an extra two seconds after the last page left the row bold for no
  // visible reason.
  useEffect(() => {
    sendRef.current()
  }, [conversationId, lastSeq])
}
