import { and, eq, isNull, sql } from 'drizzle-orm'
import { conversationReads, conversationFavorites, conversations, writeTransaction, type Db } from '@sillage/db'
import { badRequest } from '../errors.js'
import type { AppEvents, ListEvents } from '../events/app-events.js'

/**
 * Manual order of a project's conversations, or of an account's personal discussions. Clients
 * send the complete intended list; rewriting positions together avoids gaps and ties caused by
 * individual moves. The caller has checked the project is readable.
 */
export function reorderConversations(db: Db, events: ListEvents, scope: { projectId: string } | { personalOf: string }, ids: string[]): void {
  const known = new Set(
    db
      .select({ id: conversations.id })
      .from(conversations)
      .where('projectId' in scope ? eq(conversations.projectId, scope.projectId) : and(isNull(conversations.projectId), eq(conversations.userId, scope.personalOf)))
      .all()
      .map((row) => row.id),
  )
  // An ID outside the project would move another project's conversation:
  // reject the whole request rather than apply a partial order.
  const intruder = ids.find((conversationId) => !known.has(conversationId))
  if (intruder) {
    throw badRequest(
      'conversation_not_in_project',
      'Conversation {id} does not belong to this project.',
      { id: intruder },
    )
  }

  writeTransaction(db, (tx) => {
    ids.forEach((conversationId, index) => {
      tx.update(conversations)
        .set({ position: index })
        .where(eq(conversations.id, conversationId))
        .run()
    })
  })
  events.listsChanged('projectId' in scope
    ? { reach: 'shared', kinds: ['conversations'] }
    : { reach: 'personal', userId: scope.personalOf, kinds: ['conversations'] })
}

/**
 * Adds or removes an account's bookmark. Idempotent both ways, so clients need not know the
 * previous state. A bookmark concerns nobody else: only the account's tabs reread.
 */
export function setFavorite(db: Db, events: ListEvents, conversationId: string, userId: string, favorite: boolean): void {
  if (favorite) {
    db.insert(conversationFavorites)
      .values({ conversationId, userId, createdAt: Date.now() })
      .onConflictDoNothing()
      .run()
  } else {
    db.delete(conversationFavorites)
      .where(and(eq(conversationFavorites.conversationId, conversationId), eq(conversationFavorites.userId, userId)))
      .run()
  }
  events.listsChanged({ reach: 'personal', userId, kinds: ['conversations'] })
}

/** Only tell linked views when the marker advances. Reading changes no conversation metadata. */
export function markConversationRead(db: Db, events: Pick<AppEvents, 'read'>, id: string, userId: string, conversation: { lastSeq: number; lastNotableSeq: number }, through: number) {
  // Bound to this conversation's journal: clients following several conversations
  // will eventually send the previous one's `seq`; a cursor beyond existing entries
  // would prematurely mark all future output as read.
  const seq = Math.min(through, conversation.lastSeq)
  const { lastNotableSeq } = conversation
  const mayClear = lastNotableSeq > 0 && seq >= lastNotableSeq && !db.select({ id: conversationReads.conversationId }).from(conversationReads)
    .where(and(eq(conversationReads.conversationId, id), eq(conversationReads.userId, userId), sql`${conversationReads.lastReadSeq} >= ${lastNotableSeq}`)).get()
  const now = Date.now()
  const result = db
    .insert(conversationReads)
    .values({ conversationId: id, userId, lastReadSeq: seq, updatedAt: now })
    .onConflictDoUpdate({
      setWhere: sql`excluded.last_read_seq > ${conversationReads.lastReadSeq}`,
      target: [conversationReads.conversationId, conversationReads.userId],
      // Let the database calculate `max` rather than preread it: concurrent tabs cannot
      // move each other's cursor backward,
      // regardless of arrival order.
      set: {
        lastReadSeq: sql`max(excluded.last_read_seq, ${conversationReads.lastReadSeq})`,
        updatedAt: now,
      },
    })
    .run()

  if (mayClear && result.changes) events.read(id, userId)
}
