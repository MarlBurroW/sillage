import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { MACHINE_ATTACHMENT_PREFIX, type AttachmentDto, type ContentBlock } from '@sillage/protocol'
import { ApiRequestError, outOfReach } from './api'
import type { ChatState, MessageItem, QueuedMessage } from './chat-fold'
import { sendMessage, steerConversation } from './conversations'
import { translate } from './i18n'
import { persistedMap } from './persisted-map'
import { dismissToast, pushToast, unsentKey } from './toasts'
import type { ChatStream } from './use-chat-stream'
import { uuidv4 } from './uuid'
import { wsClient } from './ws-client'

/**
 * Messages on their way to the server. One is in the thread as soon as it is sent, and leaves this
 * box once the journal holds it, which remains the thread's only source: what is shown from here
 * is laid over it, never folded in.
 *
 * Kept on the device until then. A lost network, or the phone closing the app in the middle of a
 * send, costs no message: the server knows it by the ID given here and accepts it once, however
 * often it is sent (invariant I5).
 */
export interface OutgoingMessage {
  /** The client message ID, which the journal reuses for a sent message (`MessageQueue.accept`). */
  id: string
  kind: 'send' | 'steer'
  /** Where it shows: at the end of the thread, or below the activity of a turn that has not read it. */
  place: 'thread' | 'queue'
  /** `sent`: the server has it, its event is on the way. `waiting`: out of the server's reach. */
  state: 'sending' | 'waiting' | 'sent' | 'failed'
  text: string
  /** Remote rows stay in this tab. Their files never resolve against this Sillage's API. */
  linked?: true
  attachments: AttachmentDto[]
  mentions: string[]
  skills: string[]
  /** The thread's last event when it was written: the journal's own copy comes later. */
  after: number
  /** When it was written, or last asked to leave again. */
  at: number
  error?: string
}

/** Past this, a message the server never got waits for its author: the thread may have moved on. */
const STALE_MS = 10 * 60_000
const RETRY_MS = 1_500
const MAX_RETRY_MS = 15_000
/** A message the server has shows within a moment. Not seen by then, the journal words it otherwise. */
const UNSEEN_MS = 10_000
const NONE: OutgoingMessage[] = []

const isRow = (row: unknown): row is OutgoingMessage => {
  const { id, text, state, kind, place, after, at, attachments, mentions, skills } = (row ?? {}) as Partial<OutgoingMessage>
  return typeof id === 'string' && typeof text === 'string' && typeof state === 'string' && (kind === 'send' || kind === 'steer')
    && (place === 'thread' || place === 'queue') && typeof after === 'number' && typeof at === 'number'
    && [attachments, mentions, skills].every(Array.isArray)
}

/** By conversation, in the order they were written. */
const box = persistedMap<OutgoingMessage[]>('outbox', {
  maxEntries: 50,
  maxAge: 30 * 24 * 60 * 60_000,
  validate: (stored) => Array.isArray(stored) ? stored.filter(isRow) : null,
})

/** What a message sent from this page does around its delivery. Lost with the page, unlike the message. */
interface Hooks {
  /** Must have settled before the server reads the message, as a change of model just made. */
  before?: () => Promise<unknown>
  sent?: () => void
}
const hooks = new Map<string, Hooks>()
/** Journal rows already recognized as a message of ours: two messages may say the same thing. */
const claimed = new Set<string>()

/** Conversations on screen, whose thread says by itself what became of a message. */
const onScreen = new Set<string>()

/** What is still on its way in a conversation, in the order it was written. */
export const outgoing = (conversationId: string) => box.get(conversationId) ?? NONE

function store(conversationId: string, rows: OutgoingMessage[]): void {
  if (rows.length) box.set(conversationId, rows)
  else box.delete(conversationId)
}

function change(conversationId: string, id: string, patch: Partial<OutgoingMessage>): void {
  store(conversationId, outgoing(conversationId).map((row) => row.id === id ? { ...row, ...patch } : row))
}

/** A message that will not leave by itself. Its author may have gone elsewhere since. */
function fail(conversationId: string, { id, text }: OutgoingMessage, error: string): void {
  // Given up meanwhile, or its author signed out: the next account must not read it.
  if (!outgoing(conversationId).some((row) => row.id === id)) return
  change(conversationId, id, { state: 'failed', error })
  if (!onScreen.has(conversationId)) pushToast({ kind: 'unsent', conversationId, text })
}

export function useOutbox(conversationId: string | undefined): OutgoingMessage[] {
  return useSyncExternalStore(box.subscribe, () => conversationId ? outgoing(conversationId) : NONE)
}

/** One message, wherever it is: what draws it knows only the message. */
export function useOutgoing(id: string): { conversationId: string; message: OutgoingMessage } | null {
  const conversationId = useSyncExternalStore(box.subscribe, () => box.keys().find((key) => outgoing(key).some((row) => row.id === id)))
  const message = useOutbox(conversationId).find((row) => row.id === id)
  return conversationId && message ? { conversationId, message } : null
}

/** Shows a message in the thread and sends it. Resolved delivery is read from the thread, not here. */
export function post(conversationId: string, message: Omit<OutgoingMessage, 'state' | 'at'>, around: Hooks = {}): void {
  hooks.set(message.id, around)
  store(conversationId, [...outgoing(conversationId), { ...message, state: 'sending', at: Date.now() }])
  void deliver(conversationId)
}

/** Shows a message the server already accepted, as the one a conversation was created with. */
export function posted(conversationId: string, message: Omit<OutgoingMessage, 'state' | 'at' | 'place' | 'kind' | 'after'>): void {
  store(conversationId, [...outgoing(conversationId), { ...message, kind: 'send', place: 'thread', after: 0, state: 'sent', at: Date.now() }])
}

/** Sends a failed message again. A turn that ended has nothing left to steer: it starts the next one. */
export function resend(conversationId: string, id: string): void {
  store(conversationId, outgoing(conversationId).map((row) => {
    if (row.id !== id) return row
    // The server ties an ID to the way it was sent.
    const next = row.kind === 'steer' ? { ...row, id: uuidv4(), kind: 'send' as const } : { ...row }
    delete next.error
    return { ...next, state: 'sending', at: Date.now() }
  }))
  void deliver(conversationId)
}

/** Gives a message up, and returns it for its author to rework. */
export function withdraw(conversationId: string, id: string): OutgoingMessage | undefined {
  const rows = outgoing(conversationId)
  store(conversationId, rows.filter((row) => row.id !== id))
  hooks.delete(id)
  return rows.find((row) => row.id === id)
}

/** The server knows a message by its ID: one it may have, or never got, can go again. */
const mayPass = (error: unknown) => outOfReach(error) || (error instanceof ApiRequestError && error.code === 'message_delivery_pending')

const delivering = new Map<string, { failures: number; retry: ReturnType<typeof setTimeout> | null; attempt: AbortController | null }>()

async function send(conversationId: string, row: OutgoingMessage, signal: AbortSignal): Promise<void> {
  await hooks.get(row.id)?.before?.()
  signal.throwIfAborted()
  await (row.kind === 'steer' ? steerConversation : sendMessage)(
    conversationId, row.id, row.text, row.attachments.map((file) => file.id), row.mentions, row.skills, false, signal,
  )
}

/** One at a time in each conversation: the order they were written in is the order they are read in. */
async function deliver(conversationId: string): Promise<void> {
  const run = delivering.get(conversationId) ?? { failures: 0, retry: null, attempt: null }
  delivering.set(conversationId, run)
  if (run.attempt) return
  if (run.retry !== null) clearTimeout(run.retry)
  run.retry = null
  try {
    for (;;) {
      const { signal } = run.attempt = new AbortController()
      const row = outgoing(conversationId).find((entry) => entry.state === 'sending' || entry.state === 'waiting')
      if (!row) break
      if (Date.now() - row.at > STALE_MS) {
        fail(conversationId, row, translate('outbox.stale'))
        continue
      }
      try {
        await Promise.race([send(conversationId, row, signal), new Promise((_, reject) => signal.addEventListener('abort', reject))])
      } catch (error) {
        if (signal.aborted) continue
        if (mayPass(error)) {
          change(conversationId, row.id, { state: 'waiting' })
          wsClient.reportUnreachable()
          run.failures += 1
          run.retry = setTimeout(() => void deliver(conversationId), Math.min(RETRY_MS * 2 ** (run.failures - 1), MAX_RETRY_MS))
          return
        }
        // A steer left unanswered already waits among the queued messages, for its author to decide.
        const queued = error instanceof ApiRequestError && error.code === 'steer_timeout'
        if (queued) change(conversationId, row.id, { state: 'sent' })
        else fail(conversationId, row, error instanceof Error ? error.message : String(error))
        hooks.delete(row.id)
        continue
      }
      run.failures = 0
      hooks.get(row.id)?.sent?.()
      hooks.delete(row.id)
      change(conversationId, row.id, { state: 'sent', at: Date.now() })
    }
  } finally {
    run.attempt = null
    if (run.retry === null) delivering.delete(conversationId)
  }
}

/** Everything still to send, as soon as the server is there, including what an earlier run left. */
function deliverAll(): void {
  for (const conversationId of box.keys()) {
    if (!outgoing(conversationId).some((row) => row.state === 'sending' || row.state === 'waiting')) continue
    // A request made before the cut may stay unanswered for a minute. The same message can go again.
    delivering.get(conversationId)?.attempt?.abort()
    void deliver(conversationId)
  }
}
wsClient.onConnection((connected) => { if (connected) deliverAll() })

const textOf = (item: MessageItem) => item.blocks.find((block) => block.type === 'text')?.text ?? ''

/**
 * The journal's copy of each outgoing message, by outgoing ID. A sent message has the ID given here;
 * a steered one is announced by its CLI, under an ID of its own, and older servers give every
 * message another: those are known by their words, among what came after they were written.
 */
export function landed(state: ChatState, rows: OutgoingMessage[], alreadyShown: ReadonlySet<string> = claimed): Map<string, string> {
  const found = new Map<string, string>()
  const taken = new Set<string>()
  const ids = new Set(rows.map((row) => row.id))
  for (const row of rows) {
    if (state.queued.some((entry) => entry.queueId === row.id) || state.items.some((item) => item.kind === 'message' && item.id === row.id)) found.set(row.id, row.id)
  }
  const free = (id: string) => !ids.has(id) && !taken.has(id) && !alreadyShown.has(id)
  for (const row of rows) {
    if (found.has(row.id) || row.state === 'failed') continue
    const words = row.text.trim()
    const copy = state.items.find((item) => item.kind === 'message' && item.role === 'user' && !item.parentToolCallId
      && item.seq > row.after && free(item.id) && textOf(item as MessageItem).trim() === words)?.id
      // An earlier queued copy is not the steer. A timed-out steer returns with its own ID.
      ?? state.queued.find((entry) => row.kind === 'send' && free(entry.queueId) && entry.text.trim() === words && entry.attachmentCount === row.attachments.length)?.queueId
    if (!copy) continue
    taken.add(copy)
    found.set(row.id, copy)
  }
  return found
}

/** Linked messages have a separate store and share the same acknowledgement rules. */
export function unconfirmed<T extends OutgoingMessage>(rows: T[], found: Map<string, string>, seen: Set<string>, now = Date.now()): T[] {
  return rows.filter((row) => {
    const copy = found.get(row.id)
    // Found by its words alone, a message may still be another's: only the server's answer settles it.
    const settled = copy === row.id || (row.state === 'sent' && (copy !== undefined || now - row.at > UNSEEN_MS))
    if (settled && copy) seen.add(copy)
    return !settled
  })
}

/** Forgets the messages the journal now holds, and those it must hold in other words. */
export function settle(conversationId: string, found: Map<string, string>, now = Date.now()): void {
  const rows = outgoing(conversationId)
  const left = unconfirmed(rows, found, claimed, now)
  if (left.length !== rows.length) store(conversationId, left)
}

/** When a sent message not seen in the thread is given up on, or null while there is none. */
export function unseenAt(rows: OutgoingMessage[]): number | null {
  const times = rows.filter((row) => row.state === 'sent').map((row) => row.at + UNSEEN_MS)
  return times.length ? Math.min(...times) : null
}

/** A thread row laid over the journal: it can be neither forked nor searched for by position. */
export type OutgoingItem = MessageItem & { outgoing: true }
export type OutgoingQueued = QueuedMessage & { outgoing: true }
export const isOutgoing = (entry: object): boolean => 'outgoing' in entry

function blocksOf({ text, mentions, skills, attachments, linked }: OutgoingMessage): ContentBlock[] {
  return [
    ...(text ? [{ type: 'text' as const, text, ...(mentions.length ? { mentions } : {}), ...(skills.length ? { skills } : {}) }] : []),
    ...attachments.map((file): ContentBlock => linked
      ? { type: 'file', name: file.filename, mimeType: file.mimeType, sizeBytes: file.sizeBytes, url: MACHINE_ATTACHMENT_PREFIX + file.id }
      : file.inlineImage
      ? { type: 'image', mimeType: file.mimeType, url: `/api/attachments/${file.id}` }
      : { type: 'file', name: file.filename, mimeType: file.mimeType, sizeBytes: file.sizeBytes, url: `/api/attachments/${file.id}` }),
  ]
}

/** One object per state of a message: a row of the thread redraws when its own changes. */
const items = new WeakMap<OutgoingMessage, OutgoingItem>()
function itemOf(row: OutgoingMessage): OutgoingItem {
  let item = items.get(row)
  if (!item) {
    // Between two events, hence never a place to return to nor a point to fork from.
    item = { kind: 'message', id: row.id, role: 'user', ts: row.at, seq: row.after + 0.5, blocks: blocksOf(row),
      streamingText: '', streamingThinking: '', parentToolCallId: null, outgoing: true }
    items.set(row, item)
  }
  return item
}

/** The row of a message whose conversation is still being created: the one the conversation then opens with. */
export const outgoingRow = (message: Pick<OutgoingMessage, 'id' | 'text' | 'attachments' | 'mentions' | 'skills'>): OutgoingItem =>
  itemOf({ ...message, kind: 'send', place: 'thread', after: 0, state: 'sent', at: Date.now() })

/** A conversation's stream with the messages on their way laid over it, forgotten as they land. */
export function useWithOutbox(conversationId: string | undefined, stream: ChatStream): ChatStream {
  const rows = useOutbox(conversationId)
  const found = useMemo(() => landed(stream.state, rows), [stream.state, rows])
  const state = useMemo(() => withOutbox(stream.state, rows, found), [stream.state, rows, found])

  useEffect(() => {
    if (!conversationId) return
    onScreen.add(conversationId)
    dismissToast(unsentKey(conversationId))
    return () => void onScreen.delete(conversationId)
  }, [conversationId])

  // A thread kept from an earlier visit says nothing of a message sent since.
  const current = stream.confirmed && stream.connected
  useEffect(() => {
    if (!conversationId || !current || rows.length === 0) return
    settle(conversationId, found)
    const at = unseenAt(rows)
    if (at === null) return
    const timer = setTimeout(() => settle(conversationId, found), Math.max(0, at - Date.now()) + 1)
    return () => clearTimeout(timer)
  }, [conversationId, current, rows, found])

  return state === stream.state ? stream : { ...stream, state }
}

/**
 * What waits below the thread. A message handed to its CLI is in the thread at once, and leaves the
 * journal's queue only when the CLI has it: drawn in both places, it made the thread jump as it left.
 * One the server gave back (`recovery`) awaits its author there, wherever else it stands.
 */
function waiting({ items, queued }: ChatState): QueuedMessage[] {
  const left = queued.filter((entry) => entry.recovery || !items.some((item) => item.kind === 'message' && item.id === entry.queueId))
  return left.length === queued.length ? queued : left
}

/** The thread with what is on its way, each message at the place the journal is about to give it. */
export function withOutbox(journal: ChatState, rows: OutgoingMessage[], found: Map<string, string>): ChatState {
  const left = waiting(journal)
  const state = left === journal.queued ? journal : { ...journal, queued: left }
  const shown = rows.filter((row) => !found.has(row.id))
  if (shown.length === 0) return state
  const queued = shown.filter((row) => row.place === 'queue').map((row): OutgoingQueued =>
    ({ queueId: row.id, text: row.text, attachmentCount: row.attachments.length, outgoing: true }))
  return {
    ...state,
    items: [...state.items, ...shown.filter((row) => row.place === 'thread').map(itemOf)],
    queued: queued.length ? [...state.queued, ...queued] : state.queued,
  }
}
