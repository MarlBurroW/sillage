import { readdir, stat, statfs, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { and, desc, eq, gt, sql } from 'drizzle-orm'
import { conversations, events, journalMedia, writeTransaction, type Db } from '@sillage/db'
import { subsystemLogger, type Logger } from '../logging/logger.js'
import type { JournalMedia } from './journal-media.js'

/**
 * Moves images already in journals to the media store, and removes files nobody references.
 *
 * The move writes files before SQLite frees anything, and freed pages stay inside the database
 * file until a VACUUM: disk use grows by the images' size while it runs. It therefore pauses
 * below a free-space floor rather than fill the disk the database itself needs.
 */

/** Free space kept on the data directory's disk while moving images: the disk margin Resources shows (5 %, at least 10 GiB). */
export function moveFreeFloor(totalBytes: number): number {
  return Math.max(10 * 1024 ** 3, totalBytes * 0.05)
}
/**
 * Rows moved per transaction. They are read one at a time: a row can hold over ten megabytes of
 * base64, twice that once decoded by V8, and twenty of them together exceed the daemon's heap.
 */
const BATCH = 20
/** A file younger than this may belong to an event whose transaction has not committed yet. */
const COLLECT_MIN_AGE_MS = 24 * 60 * 60 * 1000

export interface MoveProgress {
  conversations: number
  events: number
  /** Bytes the moved rows lost in the database. */
  bytes: number
  paused: boolean
}

export class JournalMediaMaintenance {
  private running = false

  constructor(
    private readonly db: Db,
    private readonly media: JournalMedia,
    /** Free space under the floor, positive when there is room to move images. */
    private readonly room: () => Promise<number> = async () => {
      const fs = await statfs(media.dir).catch(() => statfs(join(media.dir, '..')))
      return fs.bavail * fs.bsize - moveFreeFloor(fs.blocks * fs.bsize)
    },
    private readonly logger: Logger = subsystemLogger('journal-media'),
  ) {}

  /**
   * Moves one conversation's inline images, a few rows per transaction. Rows without images are
   * not rewritten: reading them is the cost, writing only happens where bytes move. An aborted
   * `signal` ends it between two transactions, the conversation left to finish next time: rows
   * already moved hold no image any more, and the next pass skips them.
   */
  async moveConversation(conversationId: string, signal?: AbortSignal): Promise<{ events: number; bytes: number; done: boolean }> {
    let cursor = 0
    let moved = 0
    let saved = 0
    for (;;) {
      const room = await this.room()
      if (signal?.aborted || room <= 0) return { events: moved, bytes: saved, done: false }
      const batch = this.db.select({ seq: events.seq }).from(events)
        .where(and(eq(events.conversationId, conversationId), gt(events.seq, cursor),
          sql`(instr(${events.payload}, '"base64"') > 0 or instr(${events.payload}, ';base64,') > 0
            or instr(coalesce(${events.raw}, ''), '"base64"') > 0 or instr(coalesce(${events.raw}, ''), ';base64,') > 0)`))
        .orderBy(events.seq).limit(BATCH).all()
      if (batch.length === 0) break
      cursor = batch.at(-1)!.seq
      writeTransaction(this.db, (tx) => {
        for (const { seq } of batch) {
          const row = tx.select({ payload: events.payload, raw: events.raw }).from(events)
            .where(and(eq(events.conversationId, conversationId), eq(events.seq, seq))).get()
          if (!row) continue
          const stored = this.media.externalize({ payload: JSON.parse(row.payload) as unknown, raw: row.raw === null ? null : JSON.parse(row.raw) as unknown })
          if (stored.hashes.length === 0) continue
          const payload = JSON.stringify(stored.value.payload)
          const raw = row.raw === null ? null : JSON.stringify(stored.value.raw)
          for (const hash of stored.hashes) tx.insert(journalMedia).values({ conversationId, hash }).onConflictDoNothing().run()
          tx.update(events).set({ payload, raw }).where(and(eq(events.conversationId, conversationId), eq(events.seq, seq))).run()
          const before = Buffer.byteLength(row.payload) + (row.raw === null ? 0 : Buffer.byteLength(row.raw))
          const after = Buffer.byteLength(payload) + (raw === null ? 0 : Buffer.byteLength(raw))
          saved += before - after
          moved += 1
        }
      })
      // Let requests through between batches: this runs inside the daemon.
      await delay(5)
    }
    writeTransaction(this.db, (tx) => {
      tx.update(conversations).set({
        journalMediaMoved: true,
        journalBytes: sql`max(0, ${conversations.journalBytes} - ${saved})`,
      }).where(eq(conversations.id, conversationId)).run()
    })
    return { events: moved, bytes: saved, done: true }
  }

  /** Moves every journal still holding inline images, largest first, until done, short of space or stopped (`signal`). */
  async moveAll(signal?: AbortSignal): Promise<MoveProgress> {
    const progress: MoveProgress = { conversations: 0, events: 0, bytes: 0, paused: false }
    if (this.running) return progress
    this.running = true
    try {
      for (;;) {
        const next = this.db.select({ id: conversations.id }).from(conversations)
          .where(eq(conversations.journalMediaMoved, false)).orderBy(desc(conversations.journalBytes)).limit(1).get()
        if (!next || signal?.aborted) break
        const result = await this.moveConversation(next.id, signal)
        progress.events += result.events
        progress.bytes += result.bytes
        // Stopped rather than short of space: nothing to warn about.
        if (signal?.aborted) break
        if (!result.done) { progress.paused = true; break }
        progress.conversations += 1
        if (result.events) this.logger.info({ conversationId: next.id, events: result.events, bytes: result.bytes }, 'journal images moved to the media store')
      }
    } finally {
      this.running = false
    }
    if (progress.paused) this.logger.warn('journal image move paused: free disk space below the disk margin')
    return progress
  }

  /** Deletes stored images no conversation references, once they are old enough to be settled. */
  async collect(now = Date.now()): Promise<number> {
    let removed = 0
    const shards = await readdir(this.media.dir).catch(() => [] as string[])
    for (const shard of shards) {
      if (!/^[0-9a-f]{2}$/.test(shard)) continue
      for (const name of await readdir(join(this.media.dir, shard)).catch(() => [] as string[])) {
        const file = join(this.media.dir, shard, name)
        const info = await stat(file).catch(() => null)
        if (!info || now - info.mtimeMs < COLLECT_MIN_AGE_MS) continue
        // Interrupted writes leave `.tmp` files; only full hashes are referenced.
        const referenced = /^[0-9a-f]{64}$/.test(name)
          && this.db.select({ hash: journalMedia.hash }).from(journalMedia).where(eq(journalMedia.hash, name)).limit(1).get()
        if (referenced) continue
        await unlink(file).catch(() => undefined)
        removed += 1
      }
    }
    return removed
  }
}
