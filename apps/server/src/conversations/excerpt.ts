import { eq, isNull, sql } from 'drizzle-orm'
import { appSettings, conversations, writeTransaction, type Db } from '@sillage/db'
import type { SillageEvent } from '@sillage/protocol'

/** Enough for two lines of the session list at its widest; the list clamps what it shows. */
export const EXCERPT_CHARS = 240

type MessageCompleted = Extract<SillageEvent, { type: 'message.completed' }>

/**
 * Start of a main-thread message as plain text, for the session list to quote without reading the
 * journal: its text blocks only (no reasoning, images or tools). Null for messages of sub-agents
 * and for messages without text, which leave the previous excerpt in place.
 */
export function messageExcerpt(event: MessageCompleted): string | null {
  if (event.parentToolCallId) return null
  return plainExcerpt(event.blocks.filter((block) => block.type === 'text').map((block) => block.text).join('\n'))
}

/** Markdown reduced to its words, whitespace collapsed, cut to `EXCERPT_CHARS`; null when nothing is left. */
export function plainExcerpt(text: string): string | null {
  const plain = text
    // Fenced code says little in two lines: keep a marker, drop the body.
    .replace(/```[\s\S]*?(```|$)/g, ' … ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])([*_])(\S(?:.*?\S)?)\2(?=[\s).,;:!?]|$)/g, '$1$3')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  if (!plain) return null
  return plain.length > EXCERPT_CHARS ? `${plain.slice(0, EXCERPT_CHARS - 1).trimEnd()}…` : plain
}

const BACKFILL_KEY = 'sessionExcerptsBackfill'

/**
 * Gives conversations journaled before excerpts existed the start of their latest message, once.
 * Reads the full-text index, which already holds every main-thread message's text, rather than the
 * journals: one grouped scan instead of a read per conversation.
 */
export function backfillExcerpts(db: Db): number {
  if (db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, BACKFILL_KEY)).get()) return 0
  // SQLite returns the other columns of the row holding `max(seq)`: each conversation's latest message.
  const latest = db.all<{ conversationId: string; text: string; role: string }>(sql`
    SELECT conversation_id AS conversationId, text, role, max(seq)
    FROM search_messages
    WHERE conversation_id IN (SELECT id FROM conversations WHERE last_excerpt IS NULL)
    GROUP BY conversation_id`)
  let filled = 0
  writeTransaction(db, (tx) => {
    for (const row of latest) {
      const excerpt = plainExcerpt(row.text ?? '')
      if (excerpt === null || (row.role !== 'user' && row.role !== 'assistant')) continue
      tx.update(conversations)
        .set({ lastExcerpt: excerpt, lastExcerptRole: row.role })
        .where(sql`${conversations.id} = ${row.conversationId} AND ${isNull(conversations.lastExcerpt)}`)
        .run()
      filled += 1
    }
    const now = Date.now()
    tx.insert(appSettings).values({ key: BACKFILL_KEY, value: '1', updatedAt: now })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: '1', updatedAt: now } }).run()
  })
  return filled
}
