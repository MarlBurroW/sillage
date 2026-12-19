import { eq } from 'drizzle-orm'
import { conversations, type ConversationRow, type Db } from '@sillage/db'
import type { OutgoingAttachment } from '../agents/types.js'
import { conversationChange, type AppEvents } from '../events/app-events.js'
import type { SessionManager } from '../sessions/session-manager.js'
import { bumpConversation } from './bump.js'

/**
 * The one path that writes a message into an existing conversation from outside its CLI: the
 * interface, the public API, an agent through the MCP session tools, and the inter-session relay.
 * Four entries used to apply three archive policies, so an API task archived by the automatic
 * pass resumed work while staying filed under "Archived".
 *
 * Policy, by who writes:
 * - the conversation's owner (`user`, the interface; `api`, their API token) brings an archived
 *   conversation back and moves it to the top of its list: they chose to work in it again, and a
 *   session resuming out of sight would report its activity nowhere;
 * - deliveries Sillage makes on someone else's behalf (`agent`, an agent writing through the MCP
 *   session tools; `relay`, the inter-session mailbox) never revive an archived conversation and
 *   never reorder lists: the owner filed it, and agent traffic would reshuffle the list under the
 *   cursor. They are refused instead, as they always were.
 *
 * Messages Sillage composes itself (board comments, usage-limit resumes, decisions, install
 * reports) still call the session manager directly and stay outside this policy.
 */
export type SendOrigin = 'user' | 'api' | 'agent' | 'relay'

/** Whether `origin` is the conversation's owner writing: only such writes revive and bump. */
export function isOwnerWrite(origin: SendOrigin): boolean {
  return origin === 'user' || origin === 'api'
}

/** Whether a write from `origin` may reach this conversation now; see the module policy. */
export function acceptsDelivery(conversation: Pick<ConversationRow, 'archivedAt'>, origin: SendOrigin): boolean {
  return conversation.archivedAt === null || isOwnerWrite(origin)
}

/** A delivery on someone else's behalf aimed at an archived conversation. */
export class ArchivedConversationError extends Error {
  constructor(readonly conversationId: string) {
    super(`Conversation ${conversationId} is archived: only its owner brings it back.`)
    this.name = 'ArchivedConversationError'
  }
}

export interface OutgoingMessage {
  /** Deduplication key: the manager absorbs a second delivery under the same id. */
  clientMessageId: string
  text: string
  attachments?: OutgoingAttachment[]
  mentions?: string[]
  skills?: string[]
  voice?: boolean
}

export interface SendDeps {
  db: Db
  sessions: Pick<SessionManager, 'sendMessage' | 'steer'>
  events: Pick<AppEvents, 'listsChanged'>
}

/** The conversation as its caller loaded it: the archive state decides whether the write may go in. */
export type SendTarget = Pick<ConversationRow, 'id' | 'archivedAt'>

/**
 * Sends (`send`: starts a turn, or waits behind the running one) or steers (`steer`: into the
 * running turn) a message, applying the module policy. Returns false only for a steer the manager
 * refused, with no turn to steer or a CLI without steering: the caller decides whether to fall
 * back to a send. Throws `ArchivedConversationError` when a delivery on someone else's behalf
 * meets an archived conversation.
 *
 * The conversation comes back and moves only once the manager accepted the message: a refused
 * write (a bad mention, a missed turn) leaves it where its owner filed it. Lists refresh when it
 * came back even without moving: an archived conversation already first in its list would
 * otherwise stay under "Archived" in every other tab, and in every tab for an API write.
 */
export async function deliverMessage(
  deps: SendDeps,
  conversation: SendTarget,
  message: OutgoingMessage,
  { origin, mode }: { origin: SendOrigin; mode: 'send' | 'steer' },
): Promise<boolean> {
  if (!acceptsDelivery(conversation, origin)) throw new ArchivedConversationError(conversation.id)

  const { clientMessageId, text, attachments = [], mentions = [], skills = [], voice = false } = message
  if (mode === 'steer') {
    const steered = await deps.sessions.steer(conversation.id, clientMessageId, text, attachments, mentions, skills, {}, voice)
    if (!steered) return false
  } else {
    await deps.sessions.sendMessage(conversation.id, clientMessageId, text, attachments, mentions, skills, voice)
  }

  if (!isOwnerWrite(origin)) return true
  // Read the row again rather than trust the caller's copy: a send applies a pending move to
  // another project first, which puts the conversation at the top of that project's list, and a
  // bump computed on the old project would drop it back among the new one's rows. The archive
  // state is also the one the message landed in, set meanwhile by the automatic pass or another tab.
  const current = deps.db
    .select({
      id: conversations.id,
      projectId: conversations.projectId,
      userId: conversations.userId,
      position: conversations.position,
      archivedAt: conversations.archivedAt,
    })
    .from(conversations)
    .where(eq(conversations.id, conversation.id))
    .get()
  // Deleted while a steer waited for the CLI: no list to come back to.
  if (!current) return true
  let listsChanged = false
  if (current.archivedAt !== null) {
    deps.db.update(conversations).set({ archivedAt: null }).where(eq(conversations.id, current.id)).run()
    listsChanged = true
  }
  if (bumpConversation(deps.db, current)) listsChanged = true
  if (listsChanged) deps.events.listsChanged(conversationChange(current))
  return true
}
