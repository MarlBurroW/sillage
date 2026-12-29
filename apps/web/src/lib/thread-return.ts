import type { QueryClient } from '@tanstack/react-query'
import type { ConversationStatus } from '@sillage/protocol'
import type { ChatState } from './chat-fold'
import { keepThread, threadSnapshotKey, type ThreadSnapshot } from './cache-budget'
import { currentAccount } from './persisted-map'
import { fetchThreadPage, joinThreadPage } from './thread-pages'

/** A second view can start directly from a thread already followed in this tab. */
export type FollowedThread = Omit<ThreadSnapshot, 'bytes'>
export const followers = new Map<string, Set<() => FollowedThread | null>>()

/** A running turn can have written plenty since the last unread dot. A checkpoint
 * after its final answer, on the other hand, should not hide that answer. */
export function isThreadBehind(state: ChatState, cursor: number, notable: number, status: ConversationStatus): boolean {
  if (notable > cursor) return true
  if (!state.items.length) return false
  return status === 'running' || (status !== 'awaiting_input' && state.turnRunning)
}

// Only the view opening this exact snapshot can join its update. A new account or a
// newer visit cannot pick up the old request, even for the same conversation id.
const preparing = new WeakMap<FollowedThread, Promise<FollowedThread | null>>()

export function pendingThreadUpdate(thread: FollowedThread) {
  return preparing.get(thread)
}

/** The list heard the turn finish. Fetch changed rows for a recent visit without opening
 * the conversation, marking it read or subscribing to the work of every listed session. */
export function prepareThreadReturn(client: QueryClient, id: string, latest: number): void {
  if (followers.has(id)) return
  const key = threadSnapshotKey(id)
  const previous = client.getQueryData<ThreadSnapshot>(key)
  if (!previous || previous.cursor >= latest || preparing.has(previous)) return
  const account = currentAccount()
  if (!account) return
  const update = fetchThreadPage(id, AbortSignal.timeout(5_000), 0, previous.cursor).then((page) => {
    if (page.cursor < latest || account !== currentAccount() || client.getQueryData(key) !== previous) return null
    const thread = {
      cursor: page.cursor,
      state: joinThreadPage(previous.state, page),
      before: page.reset ? page.before : previous.before,
      hasMore: page.reset ? page.hasMore : previous.hasMore,
    }
    if (!followers.has(id)) keepThread(client, id, thread)
    return thread
  }).catch(() => null).finally(() => preparing.delete(previous))
  preparing.set(previous, update)
}
