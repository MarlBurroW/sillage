import { and, eq, isNull, or } from 'drizzle-orm'
import { conversations, projects, type Db } from '@sillage/db'
import type { ConversationMetrics, ConversationStatus } from '@sillage/protocol'
import { notFound } from '../errors.js'
import { readableProjectsFilter } from '../projects/access.js'
import type { PriceCatalog } from '../pricing/catalog.js'
import { statusSnapshot } from '../sessions/session-journal.js'

/**
 * Apply after a LEFT JOIN on projects: a personal discussion is visible only to its account, a
 * project conversation to whoever reads its project, archived or not.
 */
export function readableConversationFilter(userId: string) {
  return or(
    and(isNull(conversations.projectId), eq(conversations.userId, userId)),
    readableProjectsFilter(userId, { includeArchived: true }),
  )
}

export function readableConversation(db: Db, id: string, userId: string) {
  const row = db.select({ conversation: conversations }).from(conversations)
    .leftJoin(projects, eq(projects.id, conversations.projectId))
    .where(and(eq(conversations.id, id), readableConversationFilter(userId))).get()
  if (!row) throw notFound('conversation_not_found', 'Conversation not found.')
  return row.conversation
}

/**
 * Same answer as `readableConversation`, for callers that only need a yes or no. It reads no
 * column of the row: the WebSocket hub asks on every pushed update and every subscription.
 */
export function canReadConversation(db: Db, id: string, userId: string): boolean {
  return db.select({ id: conversations.id }).from(conversations)
    .leftJoin(projects, eq(projects.id, conversations.projectId))
    .where(and(eq(conversations.id, id), readableConversationFilter(userId))).get() !== undefined
}

/**
 * Current status and progress for the WebSocket subscription snapshot: the same row-backed part as
 * status pushes, so a snapshot never takes back what a push gave (the cost, with `prices`).
 */
export function readConversationState(
  db: Db,
  conversationId: string,
  prices: PriceCatalog | null = null,
): { status: ConversationStatus; lastSeq: number; lastNotableSeq: number; metrics: ConversationMetrics } | null {
  const row = db
    .select({ status: conversations.status, lastSeq: conversations.lastSeq })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .get()

  if (!row) return null
  return { ...row, ...statusSnapshot(db, conversationId, prices) }
}
