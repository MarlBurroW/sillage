import { deserializeChatState, type ChatItem, type ChatState, type ThreadPage } from '@sillage/protocol/chat-state'
import { api } from './api'
import { translate } from './i18n'

export async function fetchThreadPage(id: string, signal: AbortSignal, before?: number, after?: number) {
  const query = new URLSearchParams()
  if (before !== undefined) query.set('before', String(before))
  if (after !== undefined) query.set('after', String(after))
  const started = performance.now()
  for (;;) {
    const page = await api.get<ThreadPage>(`/api/conversations/${id}/thread?${query}`, signal)
    if (!page.building) return { ...page, state: deserializeChatState(page.state) }
    if (page.unavailable) throw new Error(translate('journal.content.error'))
    if (performance.now() - started > 60_000) throw new Error(translate('journal.content.error'))
    await new Promise<void>((resolve, reject) => {
      const abort = () => { clearTimeout(timer); reject(signal.reason) }
      const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve() }, 150)
      signal.addEventListener('abort', abort, { once: true })
      if (signal.aborted) abort()
    })
  }
}

/**
 * The rows the fold looks up by ID before creating one, so a thread holds one per ID: messages, and
 * notices a CLI keeps up to date (Copilot's retries).
 */
const ONE_PER_ID = new Set<ChatItem['kind']>(['message', 'notice'])
const rowKey = (item: ChatItem) => `${item.kind}:${item.id}`

/** Page and patches describe one exact cursor, including edits to previously loaded rows. A live event for a message or notice omitted from the loaded pages creates a row at its own position; the server's row for that ID, at the original position, replaces it here. */
export function mergeThreadPage(current: ChatState, page: ChatState): ChatState {
  const known = new Map(page.items.flatMap((item) => (ONE_PER_ID.has(item.kind) ? [[rowKey(item), item.position]] : [])))
  const items = new Map(current.items
    .filter((item) => !ONE_PER_ID.has(item.kind) || known.get(rowKey(item)) === undefined || known.get(rowKey(item)) === item.position)
    .map((item) => [item.position, item]))
  for (const item of page.items) items.set(item.position, item)
  const checkpoints = new Map(current.checkpoints.map((item) => [item.key, item]))
  for (const item of page.checkpoints) checkpoints.set(item.key, item)
  const edits = new Map(current.editTurns.map((item) => [item.id, item]))
  for (const item of page.editTurns) edits.set(item.id, item)
  return { ...page, items: [...items.values()].sort((a,b) => a.position! - b.position!),
    tasks: new Map([...current.tasks, ...page.tasks]),
    checkpoints: [...checkpoints.values()].sort((a,b) => a.seq-b.seq),
    editTurns: [...edits.values()].sort((a,b) => (a.seq ?? a.ts)-(b.seq ?? b.ts)) }
}

/**
 * An older page joins the rows already loaded, unless the server reset the window: the reader was
 * ahead of its projection or too far behind to be sent updates, and the page then holds the
 * thread's latest end, read anew.
 */
export function joinThreadPage(current: ChatState, page: { state: ChatState; reset: boolean }): ChatState {
  return page.reset ? page.state : mergeThreadPage(current, page.state)
}
