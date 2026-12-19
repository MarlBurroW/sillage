import { and, eq, isNull, lte, min, ne } from 'drizzle-orm'
import { conversations, type ConversationRow, type Db } from '@sillage/db'

/**
 * Moves a conversation to the top of its list when its user writes in it, so the sessions in
 * current use stay at the top without dragging an old one back by hand. Only the owner's writes
 * call this, from the interface or their API token (`deliverMessage` in send.ts): agent activity
 * would reshuffle the list under the cursor. There is no "near the top" threshold, because any
 * row count would depend on the screen size; a conversation already first does not move.
 * Returns whether the order changed, so callers only refresh lists then.
 */
export function bumpConversation(db: Db, conversation: Pick<ConversationRow, 'id' | 'projectId' | 'userId' | 'position'>): boolean {
  // Same scope as creation: the project's list, or the owner's personal discussions.
  const scope = conversation.projectId
    ? eq(conversations.projectId, conversation.projectId)
    : and(isNull(conversations.projectId), eq(conversations.userId, conversation.userId))

  const ahead = db
    .select({ id: conversations.id })
    .from(conversations)
    .where(and(scope, ne(conversations.id, conversation.id), lte(conversations.position, conversation.position)))
    .limit(1)
    .get()
  if (!ahead) return false

  const [lowest] = db.select({ min: min(conversations.position) }).from(conversations).where(scope).all()
  db.update(conversations)
    .set({ position: (lowest?.min ?? 0) - 1 })
    .where(eq(conversations.id, conversation.id))
    .run()
  return true
}
