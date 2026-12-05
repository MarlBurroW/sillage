import { count, sql } from 'drizzle-orm'
import { conversations, type Db } from '@sillage/db'

/**
 * Sessions still at work across the instance: a turn running or waiting on someone, or background
 * jobs and loops alive between turns. A restart cuts every one of them, which is why release
 * activation and storage conversions wait for none, and the update confirmation counts them.
 */
export function workingSessions(db: Db): number {
  return db
    .select({ total: count() })
    .from(conversations)
    .where(sql`${conversations.status} in ('running', 'awaiting_input') or ${conversations.backgroundCount} > 0 or ${conversations.loopCount} > 0`)
    .get()?.total ?? 0
}
