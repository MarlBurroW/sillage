import { and, eq, inArray, isNull } from 'drizzle-orm'
import { conversations, decisions, projects, restartResumes, type Db } from '@sillage/db'
import { BASELINE_DECISION_SOURCES } from '@sillage/protocol'
import { readableConversationFilter } from '../conversations/access.js'

/**
 * Everything that waits for this account, for the installed app's icon: sessions blocked on an
 * answer, pending decisions, and one for the sessions a restart cut. The web counts the same things
 * for its rail and its menu button (`lib/awaiting.ts`) and corrects the icon while it is open; a
 * closed app only has the number the last notification brought.
 */
export function waitingCount(db: Db, userId: string): number {
  // Scheduled runs show on their own page; benchmark runs stall their measurement and do count.
  const sessions = db.select({ id: conversations.id }).from(conversations)
    .leftJoin(projects, eq(projects.id, conversations.projectId))
    .where(and(eq(conversations.status, 'awaiting_input'), isNull(conversations.scheduleId), readableConversationFilter(userId)))
    .all().length
  const pending = db.select({ id: decisions.id }).from(decisions)
    .where(and(eq(decisions.userId, userId), eq(decisions.status, 'pending'), inArray(decisions.sourceKind, [...BASELINE_DECISION_SOURCES])))
    .all().length
  // One question, however many sessions the restart cut.
  const cut = db.select({ id: restartResumes.id }).from(restartResumes)
    .innerJoin(conversations, eq(conversations.id, restartResumes.conversationId))
    .where(and(eq(conversations.userId, userId), eq(restartResumes.status, 'offered'), eq(conversations.status, 'interrupted'), isNull(conversations.archivedAt)))
    .limit(1).get()
  return sessions + pending + (cut ? 1 : 0)
}
