import { setTimeout as delay } from 'node:timers/promises'
import { and, asc, eq, gt, isNotNull, isNull, lte, notInArray, sql } from 'drizzle-orm'
import { conversations, events, writeTransaction, type Db } from '@sillage/db'
import { MAX_OUTPUT_BYTES } from '../events/tool-output.js'

/**
 * Storage rules on archived sessions. Lightening keeps a journal readable (messages, tool calls,
 * the beginning of each result) and drops what only a few screens use: full tool outputs beyond
 * the replay size and the CLIs' native lines (exact diffs and Claude forks rely on those).
 * Deleting removes the session outright, through the same path as the interface.
 */

/** Characters of an output kept by lightening: enough for the card's summary and a glance. */
export const LIGHTENED_OUTPUT_CHARS = 2000
const BATCH = 200
const DAY = 24 * 60 * 60 * 1000

/** Statuses during which a session may still write its journal. */
const ACTIVE = ['running', 'awaiting_input'] as const

/** The beginning of a tool output, in a shape its card still renders. Images stay: they are files. */
export function lightenOutput(output: unknown): unknown {
  const cut = (text: string) => text.slice(0, LIGHTENED_OUTPUT_CHARS)
  if (typeof output === 'string') return cut(output)
  if (Array.isArray(output)) {
    return output.map((block: unknown) => {
      if (!block || typeof block !== 'object') return block
      const record = block as Record<string, unknown>
      if (record.type === 'image') return record
      if (record.type === 'text' && typeof record.text === 'string') return { ...record, text: cut(record.text) }
      const json = JSON.stringify(record)
      return json.length > LIGHTENED_OUTPUT_CHARS ? { type: 'text', text: cut(json) } : record
    })
  }
  if (output && typeof output === 'object') return cut(JSON.stringify(output))
  return output
}

/** Archived long enough for a rule of `days`, and not writing anymore. */
function archivedBefore(days: number, now: number) {
  return and(isNotNull(conversations.archivedAt), lte(conversations.archivedAt, now - days * DAY),
    notInArray(conversations.status, [...ACTIVE]))
}

/** Lightens one journal in small transactions. Returns the bytes it no longer holds. */
export async function lightenConversation(db: Db, conversationId: string): Promise<number> {
  let cursor = 0
  let saved = 0
  for (;;) {
    const batch = db.select({ seq: events.seq }).from(events)
      .where(and(eq(events.conversationId, conversationId), gt(events.seq, cursor),
        sql`((${events.raw} is not null and ${events.type} <> 'turn.completed')
          or (${events.type} = 'tool.completed' and octet_length(${events.payload} -> '$.output') > ${MAX_OUTPUT_BYTES}))`))
      .orderBy(asc(events.seq)).limit(BATCH).all()
    if (batch.length === 0) break
    cursor = batch.at(-1)!.seq
    writeTransaction(db, (tx) => {
      for (const { seq } of batch) {
        // One at a time: a row can weigh over ten megabytes, a batch of them more than the daemon's heap.
        const row = tx.select({ type: events.type, payload: events.payload, raw: events.raw }).from(events)
          .where(and(eq(events.conversationId, conversationId), eq(events.seq, seq))).get()
        if (!row) continue
        let payload = row.payload
        if (row.type === 'tool.completed') {
          const event = JSON.parse(row.payload) as { output?: unknown; outputLightened?: number }
          const size = Buffer.byteLength(JSON.stringify(event.output ?? null))
          if (size > MAX_OUTPUT_BYTES) payload = JSON.stringify({ ...event, output: lightenOutput(event.output), outputLightened: size })
        }
        const raw = row.type === 'turn.completed' ? row.raw : null
        saved += Buffer.byteLength(row.payload) - Buffer.byteLength(payload) + (row.raw === null ? 0 : Buffer.byteLength(row.raw)) - (raw === null ? 0 : Buffer.byteLength(raw))
        tx.update(events).set({ payload, raw }).where(and(eq(events.conversationId, conversationId), eq(events.seq, seq))).run()
      }
    })
    // Inside the daemon: let requests through between batches.
    await delay(5)
  }
  db.update(conversations).set({
    journalLightenedAt: Date.now(),
    journalBytes: sql`max(0, ${conversations.journalBytes} - ${saved})`,
  }).where(eq(conversations.id, conversationId)).run()
  return saved
}

/** Lightens every archived session past the delay, largest first. */
export async function lightenArchived(db: Db, days: number, now = Date.now()): Promise<{ sessions: number; bytes: number }> {
  const targets = db.select({ id: conversations.id }).from(conversations)
    .where(and(archivedBefore(days, now), isNull(conversations.journalLightenedAt)))
    .orderBy(sql`${conversations.journalBytes} desc`).all()
  let bytes = 0
  for (const target of targets) bytes += await lightenConversation(db, target.id)
  return { sessions: targets.length, bytes }
}

/**
 * Deletes archived sessions past the delay. The journal goes first, in small deletes, so a
 * multi-gigabyte session never holds the write lock for long; `remove` then runs the interface's
 * own deletion (files, checkpoints, search index, mailbox).
 */
export async function deleteArchived(db: Db, days: number, remove: (id: string) => Promise<void>, now = Date.now()): Promise<{ sessions: number; bytes: number }> {
  const targets = db.select({ id: conversations.id, bytes: conversations.journalBytes }).from(conversations)
    .where(archivedBefore(days, now)).all()
  let bytes = 0
  for (const target of targets) {
    for (;;) {
      const last = db.get<{ seq: number } | undefined>(sql`select seq from ${events} where conversation_id = ${target.id} order by seq limit 1 offset ${BATCH * 5}`)
      if (!last) break
      db.run(sql`delete from ${events} where conversation_id = ${target.id} and seq <= ${last.seq}`)
      await delay(5)
    }
    await remove(target.id)
    bytes += target.bytes
  }
  return { sessions: targets.length, bytes }
}

/** What each delay would do today, from the last measurement (null bytes when unmeasured). */
export function estimates(db: Db, delays: readonly number[], perConversation: Record<string, [number, number]> | null, kind: 'lighten' | 'delete', now = Date.now()) {
  return delays.map((days) => {
    const rows = db.select({ id: conversations.id, bytes: conversations.journalBytes }).from(conversations)
      .where(kind === 'lighten' ? and(archivedBefore(days, now), isNull(conversations.journalLightenedAt)) : archivedBefore(days, now)).all()
    const bytes = kind === 'delete'
      ? rows.reduce((sum, row) => sum + row.bytes, 0)
      : perConversation ? rows.reduce((sum, row) => sum + (perConversation[row.id]?.[1] ?? 0), 0) : null
    return { days, sessions: rows.length, bytes }
  })
}
