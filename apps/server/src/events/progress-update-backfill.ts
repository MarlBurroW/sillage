import { setTimeout as delay } from 'node:timers/promises'
import { and, desc, eq, sql } from 'drizzle-orm'
import { appSettings, conversations, events, writeTransaction, type Db } from '@sillage/db'
import type { ContentBlock } from '@sillage/protocol'
import { isNarration, NARRATION_BASE64 } from '../agents/claude/translate.js'
import { indexMessage } from '../search/search-index.js'

const DONE_KEY = 'claudeProgressUpdatesBackfill'

/**
 * Gives threads journaled before Sillage recognized Claude's progress updates the messages they
 * hid inside reasoning, once. The native message kept beside each event still carries the mark;
 * journals lightened by retention no longer do and stay as they are. An aborted `signal` ends it
 * between two journals, not marked done: the next start goes over them again, and those already
 * rewritten have nothing left to change.
 */
export async function backfillProgressUpdates(db: Db, signal?: AbortSignal): Promise<number> {
  if (db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, DONE_KEY)).get()) return 0
  // Latest first: those threads are the likeliest to be opened meanwhile.
  const ids = db.select({ id: conversations.id }).from(conversations)
    .where(eq(conversations.agent, 'claude')).orderBy(desc(conversations.updatedAt)).all()
  let total = 0
  for (const { id } of ids) {
    if (signal?.aborted) return total
    total += backfillConversation(db, id)
    // Inside the daemon: let requests through between journals.
    await delay(5)
  }
  const now = Date.now()
  db.insert(appSettings).values({ key: DONE_KEY, value: '1', updatedAt: now })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: '1', updatedAt: now } }).run()
  return total
}

/** One transaction, so an interrupted pass never leaves the index or the projection behind. */
function backfillConversation(db: Db, conversationId: string): number {
  const found = db.select({ seq: events.seq }).from(events)
    .where(and(eq(events.conversationId, conversationId), eq(events.type, 'message.completed'),
      sql`instr(${events.raw}, ${NARRATION_BASE64}) > 0`))
    .orderBy(events.seq).all()
  if (found.length === 0) return 0
  return writeTransaction(db, (tx) => {
    let changed = 0
    for (const { seq } of found) {
      const at = and(eq(events.conversationId, conversationId), eq(events.seq, seq))
      const row = tx.select({ payload: events.payload, raw: events.raw }).from(events).where(at).get()
      if (!row?.raw) continue
      const event = JSON.parse(row.payload) as { blocks: ContentBlock[] }
      const content = (JSON.parse(row.raw) as { message?: { content?: unknown } }).message?.content
      if (!Array.isArray(content)) continue
      const updates = new Set((content as Record<string, unknown>[]).filter(isNarration).map((block) => block.thinking))
      const blocks = event.blocks.map((block): ContentBlock => block.type === 'thinking' && block.text.trim() && updates.has(block.text)
        ? { type: 'text', text: block.text.trim(), summarized: true }
        : block)
      if (blocks.every((block, index) => block === event.blocks[index])) continue
      tx.update(events).set({ payload: JSON.stringify({ ...event, blocks }) }).where(at).run()
      // The CLI sends each block as its own message: one that already had text is indexed already.
      if (!event.blocks.some((block) => block.type === 'text')) indexMessage(tx, conversationId, seq)
      changed += 1
    }
    // The projection rebuilds from the journal the next time the thread opens.
    if (changed > 0) tx.run(sql`delete from thread_projections where conversation_id = ${conversationId}`)
    return changed
  })
}
