import { and, eq, isNull } from 'drizzle-orm'
import { conversations, sessionMessages, sessionWatches, turnUsage, writeTransaction, type Db } from '@sillage/db'
import type { AttachmentStore } from '../attachments/store.js'
import { dropConversation } from '../search/search-index.js'
import { conversationChange, type ListEvents } from '../events/app-events.js'
import { subsystemLogger } from '../logging/logger.js'
import { deleteReviewRefs, reviewDirectory } from '../review-guides/change.js'
import type { SessionManager } from '../sessions/session-manager.js'

/**
 * Removes a conversation and everything the database cascade cannot reach. Shared by the
 * interface route, benchmark deletion and the storage rules: a second copy would forget a step
 * the first learned.
 */
export async function deleteConversation(
  { db, sessions, attachments, events }: {
    db: Db
    sessions: Pick<SessionManager, 'terminate' | 'dropCheckpoints'>
    attachments: Pick<AttachmentStore, 'removeForConversations'>
    events: ListEvents
  },
  id: string,
): Promise<void> {
  const row = db.select().from(conversations).where(eq(conversations.id, id)).get()
  await sessions.terminate(id)
  // Remove git snapshots first while the row still identifies the repository.
  await sessions.dropCheckpoints(id)
  if (row?.projectId) await deleteReviewRefs(reviewDirectory(db, row), id).catch((err: unknown) => subsystemLogger('review-guides', { conversationId: id }).warn({ err }, 'could not clean up'))
  // Remove files first: database cascades only delete rows.
  await attachments.removeForConversations([id])
  // The search index is a virtual table, unreachable by cascades.
  dropConversation(db, id)
  settleMailbox(db, id)
  db.delete(conversations).where(eq(conversations.id, id)).run()
  if (row) events.listsChanged(conversationChange(row))
}

/**
 * Removes a conversation whose first import failed (a Claude transcript, an adopted session's
 * history) along with what the partial replay wrote. The journal cascades; the search index and
 * the turn usage do not. Usage outlives a deleted conversation because Sillage ran those turns:
 * these ran elsewhere and were never adopted, so the consumption page must not count them.
 */
export function discardFailedImport(db: Db, id: string): void {
  writeTransaction(db, (tx) => {
    dropConversation(tx, id)
    tx.delete(turnUsage).where(eq(turnUsage.conversationId, id)).run()
    tx.delete(conversations).where(eq(conversations.id, id)).run()
  })
}

/**
 * Mailbox rows name conversations without a foreign key: the MCP server writes them from another
 * process. Left open, the relay would keep trying to journal into a thread that no longer exists.
 * Messages to the deleted session end as failed deliveries, still readable by their senders;
 * watches it held are closed. Watches on it stay open: the relay tells their watchers it is gone.
 */
function settleMailbox(db: Db, id: string): void {
  const now = Date.now()
  db.update(sessionMessages)
    .set({ heldAt: null })
    .where(eq(sessionMessages.toConversationId, id))
    .run()
  db.update(sessionMessages)
    .set({ deliveredAt: now, deliveredVia: 'failed' })
    .where(and(eq(sessionMessages.toConversationId, id), isNull(sessionMessages.deliveredAt)))
    .run()
  db.update(sessionWatches)
    .set({ firedAt: now })
    .where(and(eq(sessionWatches.watcherConversationId, id), isNull(sessionWatches.firedAt)))
    .run()
}
