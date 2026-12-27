import type { QueryClient } from '@tanstack/react-query'
import type { ChatState } from '@sillage/protocol/chat-state'

/** Conservative retained-size estimate, stopping before oversized values incur a full traversal. */
export function retainedBytes(value: unknown, ceiling: number): number {
  let bytes = 0
  const pending: unknown[] = [value]
  const seen = new Set<object>()
  while (pending.length && bytes <= ceiling) {
    const item = pending.pop()
    if (typeof item === 'string') bytes += 24 + item.length * 2
    else if (item && typeof item === 'object') {
      if (seen.has(item)) continue
      seen.add(item)
      bytes += 64
      if (item instanceof Map) {
        bytes += item.size * 48
        for (const [key, value] of item) pending.push(key, value)
      } else {
        const entries = Object.entries(item)
        bytes += entries.length * 16
        for (const [key, value] of entries) { bytes += key.length * 2; pending.push(value) }
      }
    } else bytes += 8
  }
  return bytes
}

/** Folded threads kept for a return: what they weigh together, on a phone too. */
export const JOURNAL_CACHE_BYTES = 8 * 1024 * 1024

/** A thread as it stood when last followed, with the cursor its next events start from. */
export interface ThreadSnapshot {
  state: ChatState
  cursor: number
  before: number
  hasMore: boolean
  bytes: number
}

const THREADS = 'chat-journal-snapshot-v1'
/** The family of these snapshots in the query cache, which signing out empties. */
export const threadSnapshotKeys = [THREADS] as const
export const threadSnapshotKey = (conversationId: string) => [THREADS, conversationId] as const

/** The fold edits its input object and loop counters; cached cursors must keep their matching state. */
export function copyState(state: ChatState): ChatState {
  return { ...state, loopFires: new Map(state.loopFires) }
}

/**
 * Keeps a thread for the next time it is opened. No lifetime: a thread read this morning opens as
 * fast as one read a minute ago, and its cursor says what to catch up. The weight bounds the lot,
 * dropping those left longest ago first.
 */
export function keepThread(client: QueryClient, conversationId: string, thread: Omit<ThreadSnapshot, 'bytes'>): { bytes: number; retained: number } {
  const bytes = retainedBytes(thread.state, JOURNAL_CACHE_BYTES)
  const queryKey = threadSnapshotKey(conversationId)
  client.setQueryDefaults(threadSnapshotKeys, { gcTime: Infinity })
  if (bytes <= JOURNAL_CACHE_BYTES) client.setQueryData<ThreadSnapshot>(queryKey, { ...thread, state: copyState(thread.state), bytes })
  else client.removeQueries({ queryKey, exact: true })
  let retained = 0
  const kept = client.getQueryCache().findAll({ queryKey: threadSnapshotKeys }).sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)
  for (const old of kept) {
    retained += (old.state.data as ThreadSnapshot | undefined)?.bytes ?? 0
    if (retained > JOURNAL_CACHE_BYTES) client.removeQueries({ queryKey: old.queryKey, exact: true })
  }
  return { bytes, retained: Math.min(retained, JOURNAL_CACHE_BYTES) }
}
