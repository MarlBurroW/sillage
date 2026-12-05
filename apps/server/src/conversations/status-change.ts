import { sql } from 'drizzle-orm'
import { conversations } from '@sillage/db'
import type { ConversationStatus } from '@sillage/protocol'

/**
 * Row patch for a new status. `statusChangedAt` moves only when the status really changes, so a
 * `running` written again mid-turn keeps the time the turn started. SQLite evaluates the CASE
 * against the row as it was before the update.
 */
export function statusPatch(status: ConversationStatus, now = Date.now()) {
  return {
    status,
    statusChangedAt: sql<number>`case when ${conversations.status} = ${status} and ${conversations.statusChangedAt} is not null then ${conversations.statusChangedAt} else ${now} end`,
  }
}
