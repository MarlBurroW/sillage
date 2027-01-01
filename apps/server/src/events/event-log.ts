import { ThreadProjection } from './thread-projection.js'
import { EventEmitter } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { and, asc, desc, eq, gt, inArray, like, lte, notInArray, sql } from 'drizzle-orm'
import type { SQLiteUpdateSetSource } from 'drizzle-orm/sqlite-core'
import {
  LIFECYCLE_EVENT_TYPES, appSettings, conversationPaths, conversations, events, journalMedia, lifecycleEvents, withoutForeignKeys, writeTransaction,
  type Db, type Tx,
} from '@sillage/db'
import {
  sillageEventSchema,
  type BackgroundTask,
  type JournalEntry,
  type SillageEvent,
} from '@sillage/protocol'
import { dropConversation, indexMessage, indexRange } from '../search/search-index.js'
import { DomainError, conflict } from '../errors.js'
import { settlesWithin, STOP_WAIT_MS } from '../lifecycle/registry.js'
import {
  advanceIndex,
  emptySupersessionIndex,
  INDEXED_TYPES,
  isSuperseded,
  type SupersessionIndex,
} from './superseded.js'
import { bodyPayload, bodyWeight, prepareBodyPayload } from './event-bodies.js'
import { replayPayload, replayWeight } from './tool-output.js'
import { touchedPaths } from './touched-paths.js'
import { MEDIA_MARKER, restoreMedia, type JournalMedia } from './journal-media.js'
import { messageExcerpt, plainExcerpt } from '../conversations/excerpt.js'

/** Journal (spec invariant I2). Persist all agent output before broadcasting so clients never receive unpersisted events; reconnect replay from cursors prevents network loss. Stored `seq` runs from 1 without gaps: every write below takes `lastSeq + 1` onward in the transaction that inserts the rows (a fork's copy numbers its slices from 1 before its row exists, which appears with their count), and nothing deletes a single event. Replay pages may skip numbers (superseded events left out, deltas merged), so readers ask for `seq > cursor` and never assume increments. */
function isLifecycle(type: string): boolean {
  return (LIFECYCLE_EVENT_TYPES as readonly string[]).includes(type)
}

/**
 * Events of the given lifecycle types in one conversation, through `idx_events_lifecycle`. Named
 * explicitly: without statistics SQLite prefers the primary key, which here contains every
 * column, and walks the whole journal of the conversation. The condition repeats the index's own,
 * or SQLite would refuse to use a partial index.
 */
function lifecycleRows(conversationId: string, types: string[]) {
  return sql`SELECT seq, type, payload FROM events INDEXED BY idx_events_lifecycle
    WHERE conversation_id = ${conversationId} AND type IN (${sql.join(types.map((type) => sql`${type}`), sql`, `)})
      AND ${lifecycleEvents(sql`type`)}
    ORDER BY seq`
}

/** Three blocking interaction types indexed by their opening events. */
const PROMPT_KINDS: Record<string, PromptKind | undefined> = {
  'permission.requested': 'permission',
  'question.requested': 'question',
  'plan.review_requested': 'plan',
  'elicitation.requested': 'elicitation',
}

const RESOLUTIONS: Record<PromptKind, string> = {
  permission: 'permission.resolved',
  question: 'question.resolved',
  plan: 'plan.review_resolved',
  elicitation: 'elicitation.resolved',
}

export type PromptKind = 'permission' | 'question' | 'plan' | 'elicitation'

/** Main-conversation turn count from journals. One per user message, matching web `buildTurns` markers; counting agent messages would count tool steps instead. Message-based rather than `turn.started`: turns may start without user input (resume, loops, plan continuation), while steering adds messages without new turns. Nearly half measured conversations differed. Displayed counts must match navigable markers, not runner lifecycle. Count distinct `messageId` because responses span multiple `message.completed`; exclude subagents with `parentToolCallId`. Recount at turn end rather than maintain extra state detecting first completions: one query suffices. It walks every row of the conversation, yet measured on copies of marldev's journals (19 Dec 2026, warm cache) it took 0.3 ms on a median journal and about 30 ms on the largest (222,400 rows), once per turn: not enough to justify counting incrementally (card:201). */
const TURN_COUNT = sql<number>`(
  select count(distinct ${events.payload} ->> '$.messageId')
  from ${events}
  where ${events.conversationId} = ${conversations.id}
    and ${events.type} = 'message.completed'
    and ${events.payload} ->> '$.role' = 'user'
    and coalesce(${events.payload} ->> '$.parentToolCallId', '') = ''
)`

/** Events worth highlighting to readers. Mirrors session-manager `NOTIFIABLE`: agent decision requests and turn endings, plus errors relevant when revisiting. Use an explicit allowlist: service events such as `session.ended` and `usage.updated` otherwise marked 57 of 80 conversations unread after everyone left. Closed lists are auditable and do not become wrong when new service types appear. */
export const NOTABLE: ReadonlySet<SillageEvent['type']> = new Set<SillageEvent['type']>([
  'turn.completed',
  'error',
  'permission.requested',
  'question.requested',
  'elicitation.requested',
  'plan.review_requested',
  'mcp_install.requested',
  'skill_install.requested',
  'user_browser.offered',
  'browser.signin_requested',
  'git.access_requested',
  'welcome.card_requested',
  // Held session messages await human delivery or dismissal.
  'session_message.held',
])

/** Row columns a message gives the session list: its plain-text start and author, or nothing. */
function excerptOf(event: SillageEvent): { lastExcerpt?: string; lastExcerptRole?: 'user' | 'assistant' } {
  if (event.type !== 'message.completed') return {}
  const excerpt = messageExcerpt(event)
  return excerpt === null ? {} : { lastExcerpt: excerpt, lastExcerptRole: event.role }
}

/**
 * The excerpt of a copied journal: its latest main-thread message with words in it, as `append`
 * would have left it. Reads the copy's last messages through the journal's own index rather than
 * the search table, whose conversation column is not indexed, and only their text blocks, joined
 * as `messageExcerpt` joins them.
 */
function copiedExcerpt(run: Pick<Tx, 'all'>, conversationId: string): { lastExcerpt: string | null; lastExcerptRole: 'user' | 'assistant' | null } {
  const latest = run.all<{ text: string | null; role: string | null }>(sql`
    SELECT group_concat(block.value ->> '$.text', char(10)) AS text, message.payload ->> '$.role' AS role
    FROM (SELECT seq, payload FROM ${events}
          WHERE conversation_id = ${conversationId} AND type = 'message.completed'
          ORDER BY seq DESC LIMIT 20) AS message,
         json_each(message.payload ->> '$.blocks') AS block
    WHERE block.value ->> '$.type' = 'text' AND coalesce(message.payload ->> '$.parentToolCallId', '') = ''
    GROUP BY message.seq
    ORDER BY message.seq DESC`)
  for (const row of latest) {
    const excerpt = plainExcerpt(row.text ?? '')
    if (excerpt !== null && (row.role === 'user' || row.role === 'assistant')) return { lastExcerpt: excerpt, lastExcerptRole: row.role }
  }
  return { lastExcerpt: null, lastExcerptRole: null }
}

/** Disk entry weight in bytes rather than characters: accents and emoji weigh more than `String.length` suggests. */
function byteSize(payload: string, raw: string | null): number {
  return Buffer.byteLength(payload) + (raw === null ? 0 : Buffer.byteLength(raw))
}

/** In-memory replay indexes for recently opened conversations. */
const SUPERSESSION_INDEX_BYTES = 16 * 1024 * 1024

export class EventLog {
  readonly thread: ThreadProjection
  private readonly bus = new EventEmitter()
  private readonly indexWeights = new WeakMap<SupersessionIndex, { seq: number; bytes: number }>()
  private readonly supersession = new Map<string, SupersessionIndex>()
  /** Fork copies in progress, which a stop waits for (`stopCopies`). */
  private readonly copies = new Set<Promise<number>>()
  private readonly stopping = new AbortController()

  /** Without `media`, images stay inline: tests and one-off tools read and write journals as stored. */
  constructor(private readonly db: Db, readonly media?: JournalMedia) {
    // Popular conversations with several mobile/desktop tabs quickly exceed
    // the default ten-listener limit.
    this.bus.setMaxListeners(200)
    this.thread = new ThreadProjection(db, this)
  }

  /** Stored forms of an event and its native line, images moved to the media store and referenced for this conversation. */
  private serialize(tx: Tx, conversationId: string, event: SillageEvent, raw: unknown): { payload: string; storedRaw: string | null } {
    if (!this.media) return { payload: JSON.stringify(event), storedRaw: raw === undefined ? null : JSON.stringify(raw) }
    const stored = this.media.externalize({ event, raw })
    for (const hash of stored.hashes) tx.insert(journalMedia).values({ conversationId, hash }).onConflictDoNothing().run()
    return { payload: JSON.stringify(stored.value.event), storedRaw: raw === undefined ? null : JSON.stringify(stored.value.raw) }
  }

  /** Stored JSON as written by the CLI, base64 images back in place. */
  private restore(json: string): string {
    return restoreMedia(this.media, json)
  }

  /** Increment `seq` and insert events in one transaction so concurrent writes cannot receive identical numbers. */
  append(
    conversationId: string,
    event: SillageEvent,
    raw?: unknown,
    rawFormat?: string,
    checkpoint?: (tx: Tx) => void,
  ): JournalEntry {
    const ts = Date.now()

    const entry = writeTransaction(this.db, (tx): JournalEntry => {
      const row = tx
        .select({ lastSeq: conversations.lastSeq })
        .from(conversations)
        .where(eq(conversations.id, conversationId))
        .get()

      if (!row) throw new Error(`Conversation inconnue : ${conversationId}`)
      const seq = row.lastSeq + 1

      const { payload, storedRaw } = this.serialize(tx, conversationId, event, raw)

      tx.insert(events)
        .values({
          conversationId,
          seq,
          ts,
          type: event.type,
          payload,
          raw: storedRaw,
          rawFormat: raw === undefined ? null : (rawFormat ?? null),
        })
        .run()

      const excerpt = excerptOf(event)
      tx.update(conversations)
        .set({
          lastSeq: seq,
          ...(NOTABLE.has(event.type) ? { lastNotableSeq: seq } : {}),
          ...excerpt,
          updatedAt: ts,
          journalBytes: sql`${conversations.journalBytes} + ${byteSize(payload, storedRaw)}`,
        })
        .where(eq(conversations.id, conversationId))
        .run()

      // Same transaction as journal writes: indexes cannot contain absent messages
      // or omit committed ones.
      if (event.type === 'message.completed') indexMessage(tx, conversationId, seq)
      recordTouchedPaths(tx, conversationId, event, ts)
      projectConversationRow(tx, conversationId, event, { recountTurns: true })
      checkpoint?.(tx)

      return { conversationId, seq, ts, event }
    })

    this.bus.emit(conversationId, entry)
    this.bus.emit(ALL_EVENTS, entry)
    this.thread.schedule(conversationId)
    return entry
  }

  /**
   * Appends translated CLI transcript events (imports/resynchronization) with original dates in one transaction. Hundreds of individual transactions would multiply fsyncs and partial failure would silently truncate history. Broadcast per event like `append` so subscribed tabs see resynchronization live. Also the way in for the history of an adopted native session (`sessions/history-import.ts`), for the reasons below.
   *
   * Never on the cross-conversation channel (`subscribeAll`), and with no "historical" flag for
   * its listeners to check instead: an imported turn happened elsewhere, earlier, and every one of
   * them reacts to the present. Webhooks would report days-old turns as `task.completed` and arm
   * reply deadlines on requests nobody can answer; the usage-limit resume would resume a turn a
   * rejected quota once stopped; the quota board would take an old rate limit for the current
   * one; the mockup store would freeze today's file under a message written before it changed;
   * worktree status would schedule a refresh for each imported turn. A flag would have to be
   * honoured by each of them, and by every later listener: leaving imports out keeps the safe
   * answer the default.
   */
  appendBatch(
    conversationId: string,
    batch: { ts: number; event: SillageEvent; raw?: unknown }[],
    /** Shared `raw` provenance for batches from one source. */
    rawFormat?: string,
    /** Persist a transcript cursor in the same commit as its translated events. */
    checkpoint?: (tx: Tx, lastSeq: number) => void,
    /** Streaming imports recount once on completion, not once per small batch. */
    recountTurns = true,
  ): number {
    if (batch.length === 0 && !checkpoint) return 0

    const entries = writeTransaction(this.db, (tx): JournalEntry[] => {
      const row = tx
        .select({ lastSeq: conversations.lastSeq })
        .from(conversations)
        .where(eq(conversations.id, conversationId))
        .get()
      if (!row) throw new Error(`Conversation inconnue : ${conversationId}`)

      let bytes = 0
      let notableSeq = 0
      let excerpt: ReturnType<typeof excerptOf> = {}
      const appended = batch.map((item, index): JournalEntry => {
        const seq = row.lastSeq + index + 1
        if (NOTABLE.has(item.event.type)) notableSeq = seq
        excerpt = { ...excerpt, ...excerptOf(item.event) }
        const { payload, storedRaw } = this.serialize(tx, conversationId, item.event, item.raw)
        bytes += byteSize(payload, storedRaw)

        tx.insert(events)
          .values({
            conversationId,
            seq,
            ts: item.ts,
            type: item.event.type,
            payload,
            raw: storedRaw,
            rawFormat: item.raw === undefined ? null : (rawFormat ?? null),
          })
          .run()
        if (item.event.type === 'message.completed') indexMessage(tx, conversationId, seq)
        recordTouchedPaths(tx, conversationId, item.event, item.ts)
        // Turns are recounted once below, for the whole batch.
        projectConversationRow(tx, conversationId, item.event, { recountTurns: false })
        return { conversationId, seq, ts: item.ts, event: item.event }
      })

      checkpoint?.(tx, row.lastSeq + batch.length)

      // Repeated full-journal counts would make a bounded streaming import quadratic.
      if (batch.length || recountTurns) tx.update(conversations)
        .set({
          lastSeq: row.lastSeq + batch.length,
          ...(notableSeq > 0 ? { lastNotableSeq: notableSeq } : {}),
          ...excerpt,
          updatedAt: Date.now(),
          journalBytes: sql`${conversations.journalBytes} + ${bytes}`,
          ...(recountTurns ? { turnCount: TURN_COUNT } : {}),
        })
        .where(eq(conversations.id, conversationId))
        .run()

      return appended
    })

    for (const entry of entries) this.bus.emit(conversationId, entry)
    if (entries.length) this.thread.schedule(conversationId)
    return entries.at(-1)?.seq ?? 0
  }

  /** Markers aligning journals with CLI transcripts. `uuids` are known transcript IDs retained in live/import `raw` fields; the latest shared ID identifies resumption. `startedToolCallIds` and `completedToolCallIds` prevent duplicate tools whose transcript entries lie after that point following interrupted turns. `subAgentIds` distinguishes already journaled children from new files when a child has no matching UUID. Claude contract: only Claude Code writes transcript `raw.uuid`; Codex raw payloads lack it, making reads harmless elsewhere but meaningful only to Claude adapters. */
  importAnchors(conversationId: string): {
    uuids: Set<string>
    startedToolCallIds: Set<string>
    completedToolCallIds: Set<string>
    subAgentIds: Set<string>
  } {
    // Only identifiers cross into JS: native raw and normalized bodies can each
    // exceed the daemon heap on long conversations.
    const rows = this.db
      .select({
        type: events.type,
        uuid: sql<string | null>`case when json_valid(${events.raw}) and json_type(${events.raw}, '$.uuid') = 'text' then ${events.raw} ->> '$.uuid' end`,
        toolCallId: sql<string | null>`case when json_type(${events.payload}, '$.toolCallId') = 'text' then ${events.payload} ->> '$.toolCallId' end`,
        parentToolCallId: sql<string | null>`case when json_type(${events.payload}, '$.parentToolCallId') = 'text' then ${events.payload} ->> '$.parentToolCallId' end`,
      })
      .from(events)
      .where(eq(events.conversationId, conversationId))
      .all()

    const uuids = new Set<string>()
    const startedToolCallIds = new Set<string>()
    const completedToolCallIds = new Set<string>()
    const subAgentIds = new Set<string>()
    for (const row of rows) {
      if (typeof row.uuid === 'string') uuids.add(row.uuid)
      if (row.type === 'tool.started' && typeof row.toolCallId === 'string') startedToolCallIds.add(row.toolCallId)
      if (row.type === 'tool.completed' && typeof row.toolCallId === 'string') completedToolCallIds.add(row.toolCallId)
      if (typeof row.parentToolCallId === 'string') subAgentIds.add(row.parentToolCallId)
    }
    return { uuids, startedToolCallIds, completedToolCallIds, subAgentIds }
  }

  /** Bounded by rows only: callers keep `limit` small. Never reads `raw`, which only native readers need. */
  read(conversationId: string, afterSeq: number, limit: number): JournalEntry[] {
    const rows = this.db
      .select({ seq: events.seq, ts: events.ts, payload: events.payload })
      .from(events)
      .where(and(eq(events.conversationId, conversationId), gt(events.seq, afterSeq)))
      .orderBy(asc(events.seq))
      .limit(limit)
      .all()

    return rows.map((row) => ({
      conversationId,
      seq: row.seq,
      ts: row.ts,
      event: this.parseStored(row.seq, row.payload),
    }))
  }

  /** History replay pages exclude superseded entries (`superseded.ts`) and large tool outputs (`tool-output.ts`), bounded by both bytes and rows. First list rows without contents (`octet_length` avoids loading payloads), then read and validate retained rows only: discarded patches never leave disk. Byte bounds protect daemon heaps: two thousand consecutive rows can weigh 141 MB although most pages occupy hundreds of KB. Always retain at least one event so oversized events can progress. `nextAfter` is the last examined sequence whether retained or not. */
  readForReplay(
    conversationId: string,
    afterSeq: number,
    limits: {
      rows: number
      bytes: number
      bodies?: boolean
      /** Stored payloads, untouched: for callers whose contract promises complete events, such as the public API. Pages stay bounded in bytes. */
      stored?: boolean
      unfiltered?: boolean
      throughSeq?: number
      onlyTypes?: string[]
      exceptTypes?: string[]
      maxEventBytes?: number
    },
  ): { entries: JournalEntry[]; nextAfter: number; cut: boolean } {
    // Returning to an unchanged projected thread needs no historical supersession index.
    const lastSeq = this.db.select({ seq: conversations.lastSeq }).from(conversations).where(eq(conversations.id, conversationId)).get()?.seq ?? 0
    if (afterSeq >= lastSeq) return { entries: [], nextAfter: afterSeq, cut: false }
    const payload = limits.stored ? events.payload : limits.bodies ? bodyPayload : replayPayload
    const weight = limits.stored ? sql<number>`octet_length(${events.payload})` : limits.bodies ? bodyWeight : replayWeight
    const index = limits.unfiltered ? null : this.supersessionIndex(conversationId)
    const listed = this.db
      .select({
        seq: events.seq,
        type: events.type,
        bytes: weight,
        toolCallId: sql<string | null>`case when ${events.type} = 'tool.output_delta'
          then ${events.payload} ->> '$.toolCallId' end`,
      })
      .from(events)
      .where(and(eq(events.conversationId, conversationId), gt(events.seq, afterSeq),
        limits.throughSeq === undefined ? undefined : lte(events.seq, limits.throughSeq),
        limits.onlyTypes ? inArray(events.type, limits.onlyTypes) : undefined,
        limits.exceptTypes ? notInArray(events.type, limits.exceptTypes) : undefined))
      .orderBy(asc(events.seq))
      .limit(limits.rows)
      .all()

    const kept: number[] = []
    let bytes = 0
    let nextAfter = afterSeq
    let cut = false
    for (const row of listed) {
      if (!index || !isSuperseded(index, row)) {
        if (kept.length > 0 && bytes + row.bytes > limits.bytes) {
          cut = true
          break
        }
        // Export must fail explicitly before a giant message crosses into the daemon heap.
        // Large image/tool rows can still be small after the body projection.
        if (limits.maxEventBytes && row.bytes > limits.maxEventBytes) {
          const projected = this.db.select({ bytes: sql<number>`octet_length(${payload})` })
            .from(events).where(and(eq(events.conversationId, conversationId), eq(events.seq, row.seq))).get()!.bytes
          if (projected > limits.maxEventBytes) throw new RangeError('Replay event exceeds the byte limit.')
        }
        kept.push(row.seq)
        bytes += row.bytes
      }
      nextAfter = row.seq
    }

    if (kept.length === 0) return { entries: [], nextAfter, cut }

    const rows = this.db
      .select({ seq: events.seq, ts: events.ts, payload })
      .from(events)
      .where(and(eq(events.conversationId, conversationId), inArray(events.seq, kept)))
      .orderBy(asc(events.seq))
      .all()

    return {
      entries: rows.map((row) => ({
        conversationId,
        seq: row.seq,
        ts: row.ts,
        event: this.parseStored(row.seq, row.payload, limits.bodies && !limits.stored),
      })),
      nextAfter,
      cut,
    }
  }

  /**
   * A socket needs every sequence in the gap or a paginated REST reload (null). Journals are
   * contiguous, so the head alone rules out long replays. For shorter ones, measure before
   * fetching payloads. Current tabs pay for tool references, older tabs for inline outputs.
   */
  readForSocket(
    conversationId: string,
    afterSeq: number,
    throughSeq: number,
    limits: { rows: number; bytes: number; bodies: boolean },
  ): JournalEntry[] | null {
    const count = throughSeq - afterSeq
    if (count <= 0) return []
    if (count > limits.rows) return null
    const gap = and(eq(events.conversationId, conversationId), gt(events.seq, afterSeq), lte(events.seq, throughSeq))
    const weight = limits.bodies ? bodyWeight : sql<number>`octet_length(${events.payload})`
    const size = this.db.select({ bytes: sql<number>`sum(${weight})` }).from(events).where(gap).get()
    if (!size || size.bytes > limits.bytes) return null
    // Old clients expect base64 inline. Its size is unknown until restored, so leave those
    // gaps to REST. Only scan the payloads once their stored size is known to fit.
    if (!limits.bodies && this.media && this.db.select({ seq: events.seq }).from(events)
      .where(and(gap, sql`instr(${events.payload}, ${MEDIA_MARKER}) > 0`)).limit(1).get()) return null
    return limits.bodies
      ? this.readWithBodies(conversationId, afterSeq, count)
      : this.read(conversationId, afterSeq, count)
  }

  /** Socket catch-up keeps all sequence numbers but shares REST's lightweight representation. */
  readWithBodies(conversationId: string, afterSeq: number, limit: number): JournalEntry[] {
    return this.db.select({ seq: events.seq, ts: events.ts, payload: bodyPayload })
      .from(events).where(and(eq(events.conversationId, conversationId), gt(events.seq, afterSeq)))
      .orderBy(asc(events.seq)).limit(limit).all().map((row) => ({
        conversationId, seq: row.seq, ts: row.ts,
        event: this.parseStored(row.seq, row.payload, true),
      }))
  }

  /** Live events were persisted before broadcasting; project that exact row, never a later call. */
  withBodies(entry: JournalEntry): JournalEntry {
    if (!['message.completed', 'tool.started', 'tool.input_updated', 'tool.completed', 'diff.updated'].includes(entry.event.type)) return entry
    return this.readWithBodies(entry.conversationId, entry.seq - 1, 1)[0] ?? entry
  }

  eventBody(conversationId: string, seq: number, field: 'input' | 'output' | 'patch', block?: number,
    preview?: { maxBytes: number }): { value: unknown } | null {
    const path = block === undefined ? `$.${field}` : `$.blocks[${block}].${field}`
    const row = this.db.select({ value: sql<string | null>`${events.payload} -> ${path}`,
      type: events.type, blockType: sql<string | null>`${events.payload} ->> ${block === undefined ? '$.type' : `$.blocks[${block}].type`}` })
      .from(events).where(and(eq(events.conversationId, conversationId), eq(events.seq, seq),
        preview && sql`octet_length(${events.payload} -> ${path}) <= ${preview.maxBytes}`)).get()
    if (!row || row.value === null) return null
    const allowed = block === undefined
      ? (field === 'input' && ['tool.started', 'tool.input_updated'].includes(row.type)) || (field === 'output' && row.type === 'tool.completed') || (field === 'patch' && row.type === 'diff.updated')
      : row.type === 'message.completed' && ((field === 'input' && row.blockType === 'tool_use') || (field === 'output' && row.blockType === 'tool_result'))
    // A linked preview must neither allocate a multi-megabyte attachment nor forward its contents.
    return allowed ? { value: JSON.parse(preview ? row.value : this.restore(row.value)) } : null
  }

  eventImage(conversationId: string, seq: number, block: number): string | null {
    const row = this.db.select({ url: sql<string | null>`${events.payload} ->> ${`$.blocks[${block}].url`}` })
      .from(events).where(and(eq(events.conversationId, conversationId), eq(events.seq, seq),
        eq(events.type, 'message.completed'), sql`${events.payload} ->> ${`$.blocks[${block}].type`} = 'image'`)).get()
    return row?.url ? this.restore(row.url) : null
  }

  /** Conversation supersession index current through its latest `seq`. Build once (44 ms on the largest conversation), then advance each page using only new events; rescanning later history per page would erase savings. */
  private supersessionIndex(conversationId: string): SupersessionIndex {
    const lastSeq =
      this.db
        .select({ lastSeq: conversations.lastSeq })
        .from(conversations)
        .where(eq(conversations.id, conversationId))
        .get()?.lastSeq ?? 0

    let index = this.supersession.get(conversationId)
    // Journals shrink only through out-of-daemon resets: restart indexes from scratch
    // instead of filtering against nonexistent history.
    if (!index || index.seq > lastSeq) index = emptySupersessionIndex()

    if (lastSeq > index.seq) {
      const rows = this.db
        .select({
          seq: events.seq,
          type: events.type,
          toolCallId: sql<string | null>`case when ${events.type} = 'tool.completed'
            then ${events.payload} ->> '$.toolCallId' end`,
        })
        .from(events)
        .where(
          and(
            eq(events.conversationId, conversationId),
            gt(events.seq, index.seq),
            lte(events.seq, lastSeq),
            inArray(events.type, INDEXED_TYPES),
          ),
        )
        .orderBy(asc(events.seq))
        .all()
      advanceIndex(index, rows, lastSeq)
    }

    // Reinsert to move to the end: `Map` preserves insertion order,
    // so the first key is least recently read.
    this.supersession.delete(conversationId)
    this.supersession.set(conversationId, index)
    if (this.indexWeights.get(index)?.seq !== index.seq) {
      let weight = 128 + conversationId.length * 2 + index.diffTurn.size * 48 + index.turnDiffs.size * 80
      for (const key of index.completed.keys()) weight += 64 + key.length * 2
      this.indexWeights.set(index, { seq: index.seq, bytes: weight })
    }
    let bytes = 0
    for (const [id, cached] of [...this.supersession].reverse()) {
      bytes += this.indexWeights.get(cached)?.bytes ?? 0
      if (bytes > SUPERSESSION_INDEX_BYTES) this.supersession.delete(id)
    }
    return index
  }

  /** Latest events of selected types, newest first. Replaying entire journals to report present state would pay full-history costs on every call. Recent entries suffice, bounded by `limit`. */
  /** `bodies` serves the lazy projection: images become URLs and large tool bodies previews, for readers that only need the shape of recent events. Never reads `raw`. */
  latest(conversationId: string, types: string[], limit: number, opts: { bodies?: boolean; before?: number } = {}): JournalEntry[] {
    const rows = this.db
      .select({ seq: events.seq, ts: events.ts, payload: opts.bodies ? bodyPayload : events.payload })
      .from(events)
      .where(and(eq(events.conversationId, conversationId), inArray(events.type, types),
        opts.before === undefined ? undefined : lte(events.seq, opts.before - 1)))
      .orderBy(desc(events.seq))
      .limit(limit)
      .all()

    return rows.map((row) => ({
      conversationId,
      seq: row.seq,
      ts: row.ts,
      event: this.parseStored(row.seq, row.payload, opts.bodies),
    }))
  }

  /** Latest main-agent text addressed to users, retained by noninterface callers such as webhooks and subsequent scheduled runs. */
  lastAssistantText(conversationId: string): string | null {
    const entries = this.latest(conversationId, ['message.completed'], 20)
    for (const entry of entries) {
      const event = entry.event as {
        role?: string
        parentToolCallId?: string | null
        blocks?: { type: string; text?: string }[]
      }
      if (event.role !== 'assistant' || event.parentToolCallId !== null) continue
      const text = (event.blocks ?? [])
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('\n')
        .trim()
      if (text) return text
    }
    return null
  }

  /** Counts events by type without loading them. */
  count(conversationId: string, type: string): number {
    if (isLifecycle(type)) return this.db.all(lifecycleRows(conversationId, [type])).length
    const row = this.db
      .select({ n: sql<number>`count(*)` })
      .from(events)
      .where(and(eq(events.conversationId, conversationId), eq(events.type, type)))
      .get()

    return row?.n ?? 0
  }

  /** Unresolved interaction requests lacking journaled resolutions. Abruptly killed daemons skip runner cleanup, leaving pending requests open. This inventory prevents replay from displaying permanent questions and stuck waiting conversations. */
  openPrompts(conversationId: string): { kind: PromptKind; requestId: string }[] {
    const rows = this.db.all<{ type: string; payload: string }>(
      lifecycleRows(conversationId, [...Object.keys(PROMPT_KINDS), ...Object.values(RESOLUTIONS)]),
    )

    const open = new Map<string, PromptKind>()
    for (const row of rows) {
      const payload = JSON.parse(row.payload) as { requestId?: string }
      if (typeof payload.requestId !== 'string') continue

      const kind = PROMPT_KINDS[row.type]
      if (kind) open.set(payload.requestId, kind)
      else open.delete(payload.requestId)
    }

    return [...open].map(([requestId, kind]) => ({ kind, requestId }))
  }

  /** A delayed remote answer must not resolve a new request reusing the same native id. */
  currentRequestPosition(conversationId: string, requestId: string): number | undefined {
    return this.db.get<{ seq: number }>(sql`select seq from events where conversation_id=${conversationId}
      and ${lifecycleEvents(sql`type`)} and payload ->> '$.requestId' = ${requestId}
      order by seq desc limit 1`)?.seq
  }

  /** Asynchronous questions may remain open while conversations are idle. */
  openAsyncQuestionConversationIds(): string[] {
    // Runs at every boot over every conversation: the partial index holds only rare rows, where
    // a plain scan read the whole journal table.
    return this.db.all<{ id: string }>(sql`
      SELECT DISTINCT asked.conversation_id AS id FROM events AS asked INDEXED BY idx_events_lifecycle
      WHERE asked.type = 'question.requested' AND ${lifecycleEvents(sql`asked.type`)} AND asked.payload ->> '$.blocking' = 0
        AND NOT EXISTS (
          SELECT 1 FROM events AS resolved INDEXED BY idx_events_lifecycle
          WHERE resolved.conversation_id = asked.conversation_id
            AND resolved.type = 'question.resolved' AND ${lifecycleEvents(sql`resolved.type`)}
            AND resolved.seq > asked.seq
            AND resolved.payload ->> '$.requestId' = asked.payload ->> '$.requestId'
        )
    `).map((row) => row.id)
  }

  /** Background work journals still report alive. Like `openPrompts` for top-level lists: CLIs publish complete lists on change but nothing when dying, so the last list remains authoritative for display and identifies work needing closure. Replay using web fold semantics: lists replace, task endings remove, session endings clear everything. */
  openBackgroundTasks(conversationId: string): BackgroundTask[] {
    const rows = this.db.all<{ type: string; payload: string }>(
      lifecycleRows(conversationId, ['background.updated', 'task.completed', 'session.ended']),
    )

    let live = new Map<string, BackgroundTask>()
    for (const row of rows) {
      if (row.type === 'session.ended') {
        live.clear()
        continue
      }

      const payload = JSON.parse(row.payload) as { tasks?: BackgroundTask[]; taskId?: string }
      if (row.type === 'background.updated') {
        live = new Map((payload.tasks ?? []).map((task) => [task.id, task]))
      } else if (typeof payload.taskId === 'string') {
        live.delete(payload.taskId)
      }
    }

    return [...live.values()]
  }

  /**
   * Copies a journal prefix into a fork. Copy `raw` too because later forks need transcript identifiers (invariant I3). Renumber `seq` from 1 for the new conversation. Without this copy, displayed forks would be empty while agents remember history, violating invariant I2.
   *
   * The copy stays inside SQLite: forks are made of long conversations, whose prefix can outweigh the daemon heap, and reading it into JavaScript aborted the process. It runs in slices bounded in rows and bytes, each its own short transaction, with the event loop free in between: as one transaction, an 849 MB journal held the daemon still for 6.5 s and grew the WAL by as much (card 331).
   *
   * No reader may see the copy half done, so the fork's row does not exist until the copy is complete: `reveal` writes it in the transaction that ends the copy, which also sets the columns `append` keeps up to date. Every reader reaches a journal through its conversation (lists, search, the hub, the MCP server), so rows without one stay out of sight; the foreign key forbids them, and slices are written with it unchecked. A record in `app_settings`, written before the first slice and removed with the last row, lets a failure, a stop or the next start (`discardUnfinishedCopies`) remove them. Without `reveal`, the target's row exists already (tests).
   *
   * The cut is fixed when the copy starts: what the source journals meanwhile comes after it.
   */
  async copyThrough(
    fromConversationId: string,
    toConversationId: string,
    throughSeq: number,
    options: { reveal?: (tx: Tx) => void; slice?: CopySlice } = {},
  ): Promise<number> {
    if (this.stopping.signal.aborted) throw copyInterrupted()
    const copy = this.copy(fromConversationId, toConversationId, throughSeq, options.reveal, options.slice ?? COPY_SLICE)
    this.copies.add(copy)
    try {
      return await copy
    } finally {
      this.copies.delete(copy)
    }
  }

  /** Stops the copies in progress at their next slice and waits, `STOP_WAIT_MS` at most, for them to remove what they wrote. Later copies are refused. */
  async stopCopies(): Promise<void> {
    this.stopping.abort()
    if (this.copies.size > 0) await settlesWithin(Promise.allSettled([...this.copies]), STOP_WAIT_MS)
  }

  private async copy(from: string, to: string, throughSeq: number, reveal: ((tx: Tx) => void) | undefined, slice: CopySlice): Promise<number> {
    const record = COPY_RECORD + to
    const start = writeTransaction(this.db, (tx) => {
      const source = tx.select({ moved: conversations.journalMediaMoved }).from(conversations).where(eq(conversations.id, from)).get()
      if (!source) throw sourceChanged()
      // A failure deletes every row the target holds: they must all be the copy's.
      if (tx.get(sql`SELECT 1 FROM ${events} WHERE conversation_id = ${to} LIMIT 1`)) throw new Error(`Journal ${to} is not empty: a copy cannot start there.`)
      tx.insert(appSettings).values({ key: record, value: JSON.stringify({ from, throughSeq }), updatedAt: Date.now() }).run()
      return {
        // Read now rather than at the end: images the background migration moves out of the source
        // meanwhile may already be copied inline, and a fork marked moved would keep them so.
        moved: source.moved,
        expected: tx.get<{ count: number }>(sql`SELECT count(*) AS count FROM ${events} WHERE conversation_id = ${from} AND seq <= ${throughSeq}`)?.count ?? 0,
      }
    })

    const progress = { cursor: 0, copied: 0, bytes: 0, notable: 0 }
    try {
      for (;;) {
        const step = this.copySlice(from, to, throughSeq, slice, progress.cursor, progress.copied)
        if (!step) break
        progress.cursor = step.last
        progress.copied += step.rows
        progress.bytes += step.bytes
        progress.notable = step.notable ?? progress.notable
        // Inside the daemon: let requests through between slices.
        await delay(5)
        if (this.stopping.signal.aborted) throw copyInterrupted()
      }

      writeTransaction(this.db, (tx) => {
        // A source deleted meanwhile took its image references with it; one the retention deletes
        // from its start may have lost rows before they were copied.
        const source = tx.select({ id: conversations.id }).from(conversations).where(eq(conversations.id, from)).get()
        if (!source || progress.copied !== start.expected) throw sourceChanged()
        reveal?.(tx)

        // The copy shares the source's image files: it references them too, so deleting the source
        // keeps them, and it inherits whether inline images remain for the background migration.
        tx.run(sql`INSERT OR IGNORE INTO ${journalMedia} (conversation_id, hash)
          SELECT ${to}, hash FROM ${journalMedia} WHERE conversation_id = ${from}`)

        // The columns `append` keeps up to date come from the copied prefix, not the source row the
        // fork was spread from: the source's latest notable seq, past the cut, would keep the fork
        // unread until its own journal grew that long, and its excerpt would quote a message the
        // fork does not hold.
        tx.update(conversations)
          .set({
            lastSeq: progress.copied, journalBytes: progress.bytes, turnCount: TURN_COUNT, journalMediaMoved: start.moved,
            lastNotableSeq: progress.notable, ...copiedExcerpt(tx, to),
          })
          .where(eq(conversations.id, to))
          .run()
        tx.delete(appSettings).where(eq(appSettings.key, record)).run()
      })
      return progress.copied
    } catch (err) {
      // Cut short by the database closing, the cleanup leaves the record: the next start ends it.
      await discardCopy(this.db, to).catch(() => undefined)
      throw err
    }
  }

  /**
   * Copies the source rows after `cursor`, `slice.rows` at most and `slice.bytes` stored bytes at
   * most (one row at least, whatever it weighs), as the target's rows after `copied`. Null once
   * nothing is left before the cut.
   */
  private copySlice(from: string, to: string, throughSeq: number, slice: CopySlice, cursor: number, copied: number) {
    return withoutForeignKeys(this.db, () => writeTransaction(this.db, (tx) => {
      // `octet_length` measures stored UTF-8 like `byteSize`, without reading bodies into the heap.
      const plan = tx.get<{ rows: number; last: number | null; bytes: number | null }>(sql`
        SELECT count(*) AS rows, max(seq) AS last, sum(size) AS bytes FROM (
          SELECT seq, size, sum(size) OVER (ORDER BY seq) AS running, row_number() OVER (ORDER BY seq) AS position FROM (
            SELECT seq, octet_length(payload) + coalesce(octet_length(raw), 0) AS size FROM ${events}
            WHERE conversation_id = ${from} AND seq > ${cursor} AND seq <= ${throughSeq}
            ORDER BY seq LIMIT ${slice.rows}))
        WHERE position = 1 OR running <= ${slice.bytes}`)
      if (!plan?.last) return null

      const rows = tx.run(sql`INSERT INTO ${events} (conversation_id, seq, ts, type, payload, raw, raw_format)
        SELECT ${to}, ${copied} + row_number() OVER (ORDER BY seq), ts, type, payload, raw, raw_format
        FROM ${events}
        WHERE conversation_id = ${from} AND seq > ${cursor} AND seq <= ${plan.last}
        ORDER BY seq`).changes
      // Copying bypasses `append`: without this line, forks would remain
      // unfindable in search despite retaining complete thread contents.
      indexRange(tx, to, copied, copied + rows)
      const notable = tx.get<{ seq: number | null }>(sql`SELECT max(seq) AS seq FROM ${events}
        WHERE conversation_id = ${to} AND seq > ${copied} AND ${inArray(events.type, [...NOTABLE])}`)
      return { last: plan.last, rows, bytes: plan.bytes ?? 0, notable: notable?.seq ?? null }
    }))
  }

  /** Latest native payload of a given type through `throughSeq`. Claude forks use transcript cut-point identifiers available only in `raw`. `topLevelOnly` excludes subagent events carrying `parentToolCallId`: their sidechain raw entries target different files. Legacy events without the field remain included. */
  lastRawOfType(
    conversationId: string,
    type: string,
    throughSeq: number,
    opts: { topLevelOnly?: boolean } = {},
  ): unknown {
    const conditions = [
      eq(events.conversationId, conversationId),
      eq(events.type, type),
      lte(events.seq, throughSeq),
    ]
    if (opts.topLevelOnly) {
      conditions.push(sql`coalesce(${events.payload} ->> '$.parentToolCallId', '') = ''`)
    }

    const row = this.db
      .select({ raw: events.raw })
      .from(events)
      .where(and(...conditions))
      .orderBy(desc(events.seq))
      .limit(1)
      .get()

    return row?.raw ? JSON.parse(this.restore(row.raw)) : null
  }

  /** Full tool output, reduced to previews beyond replay size thresholds. Filter `toolCallId` in SQLite: `rawOfTool` below loads and parses every conversation call to select one, costly for thousands of calls. */
  toolOutput(conversationId: string, toolCallId: string): { output: unknown } | null {
    const row = this.db
      .select({ payload: events.payload })
      .from(events)
      .where(
        and(
          eq(events.conversationId, conversationId),
          eq(events.type, 'tool.completed'),
          sql`${events.payload} ->> '$.toolCallId' = ${toolCallId}`,
        ),
      )
      .orderBy(desc(events.seq))
      .limit(1)
      .get()

    if (!row) return null
    return { output: (JSON.parse(this.restore(row.payload)) as { output?: unknown }).output ?? null }
  }

  /** Native payloads from tool start and completion. Hold file-edit details absent from normalized schemas: written/replaced content for Claude and unified patches for Codex. Still respects invariant I3: relevant CLI adapters interpret these, never frontends. */
  rawOfTool(conversationId: string, toolCallId: string): { started: unknown; completed: unknown } {
    const latest = (type: 'tool.started' | 'tool.completed'): unknown => {
      // A single diff previously loaded every tool payload (hundreds of MB) into JS.
      // Keep the last native event of each kind, including when a call ID is reused.
      const row = this.db
        .select({ raw: events.raw })
        .from(events)
        .where(and(
          eq(events.conversationId, conversationId),
          eq(events.type, type),
          sql`nullif(${events.raw}, '') is not null`,
          sql`${events.payload} ->> '$.toolCallId' = ${toolCallId}`,
        ))
        .orderBy(desc(events.seq))
        .limit(1)
        .get()

      return row?.raw ? JSON.parse(this.restore(row.raw)) : null
    }
    return { started: latest('tool.started'), completed: latest('tool.completed') }
  }

  /** Journaled change type for a call/file pair. Reread rather than trust clients because it determines full creations versus rewrites without comparison points; journals are authoritative (invariant I2). */
  fileEditAction(
    conversationId: string,
    toolCallId: string,
    path: string,
  ): 'created' | 'modified' | 'deleted' | null {
    const rows = this.db
      .select({ payload: events.payload })
      .from(events)
      .where(and(eq(events.conversationId, conversationId), eq(events.type, 'file.edited')))
      .all()

    for (const row of rows) {
      const payload = JSON.parse(row.payload) as {
        toolCallId?: string
        path?: string
        action?: 'created' | 'modified' | 'deleted'
      }
      if (payload.toolCallId === toolCallId && payload.path === path) return payload.action ?? null
    }
    return null
  }

  /** Counts events of a type before and after cut points. */
  countByType(conversationId: string, type: string, throughSeq: number): { kept: number; total: number } {
    const rows = isLifecycle(type)
      ? this.db.all<{ seq: number }>(lifecycleRows(conversationId, [type]))
      : this.db.select({ seq: events.seq }).from(events).where(and(eq(events.conversationId, conversationId), eq(events.type, type))).all()

    return {
      kept: rows.filter((row) => row.seq <= throughSeq).length,
      total: rows.length,
    }
  }

  /** Queued messages whose departure was never journaled. Distinct from `openPrompts`: keys are `queueId`, resolutions contain departure reasons rather than decisions. */
  openQueuedMessages(conversationId: string): string[] {
    const rows = this.db.all<{ type: string; payload: string }>(lifecycleRows(conversationId, ['message.queued', 'message.dequeued']))

    const open = new Set<string>()
    for (const row of rows) {
      const payload = JSON.parse(row.payload) as { queueId?: string }
      if (typeof payload.queueId !== 'string') continue
      if (row.type === 'message.queued') open.add(payload.queueId)
      else open.delete(payload.queueId)
    }

    return [...open]
  }

  /** A legacy queue entry may have survived only in the journal. Keep its text in SQLite when checking a single cancellation. */
  isQueuedMessageOpen(conversationId: string, queueId: string): boolean {
    const lifecycle = lifecycleRows(conversationId, ['message.queued', 'message.dequeued'])
    const last = this.db.get<{ type: string }>(sql`SELECT type FROM (${lifecycle})
      WHERE payload ->> '$.queueId' = ${queueId} ORDER BY seq DESC LIMIT 1`)
    return last?.type === 'message.queued'
  }

  /**
   * Whether the thread shows a turn in progress, decided as the client's fold decides it
   * (`applyEvent`): `turn.started` opens one, and so do main-thread output and reasoning, which
   * prove a turn no marker announced; `turn.completed`, `session.ended` and an unrecoverable error
   * close it. Only the journal's tail after the last marker is read.
   */
  turnShownOpen(conversationId: string): boolean {
    const marker = this.latest(conversationId, ['turn.started', 'turn.completed', 'session.ended'], 1)[0]
    const tail = this.db.get<{ type: string }>(sql`SELECT type FROM events
      WHERE conversation_id = ${conversationId} AND seq > ${marker?.seq ?? 0}
        AND (type = 'thinking.progress'
          OR (type IN ('message.delta', 'tool.started') AND payload ->> '$.parentToolCallId' IS NULL)
          OR (type = 'error' AND payload ->> '$.recoverable' = 0))
      ORDER BY seq DESC LIMIT 1`)
    if (tail) return tail.type !== 'error'
    return marker?.event.type === 'turn.started'
  }

  /** Validate events during replay rather than merely cast them. Applies schema defaults to entries predating fields: indefinitely replayable journals (invariant I2) must render old forms correctly instead of producing `NaN`. */
  private parseStored(seq: number, payload: string, bodies = false): SillageEvent {
    const raw: unknown = bodies ? prepareBodyPayload(this.restore(payload)) : JSON.parse(this.restore(payload))
    const parsed = sillageEventSchema.safeParse(raw)
    if (parsed.success) return parsed.data

    // Replace irrecoverable events with visible conversation errors:
    // hiding them would leave silent history gaps.
    return {
      type: 'error',
      code: 'event_unreadable',
      message: `Event ${seq} is unreadable (${parsed.error.issues[0]?.message ?? 'unknown shape'}).`,
      recoverable: true,
    }
  }

  subscribe(conversationId: string, listener: (entry: JournalEntry) => void): () => void {
    this.bus.on(conversationId, listener)
    return () => this.bus.off(conversationId, listener)
  }

  /** Live events of all conversations, for cross-cutting consumers such as webhooks. Imports (`appendBatch`: Claude transcripts, adopted native sessions) never come through here: see there why. */
  subscribeAll(listener: (entry: JournalEntry) => void): () => void {
    this.bus.on(ALL_EVENTS, listener)
    return () => this.bus.off(ALL_EVENTS, listener)
  }
}

/** Bus channel for cross-conversation subscribers, unreachable by conversation IDs. */
const ALL_EVENTS = Symbol('all-events')

/**
 * Bounds of one `appendBatch` commit for an import that streams a history in (a Claude transcript,
 * an adopted session): neither one transaction for the whole history nor one per event.
 */
export const IMPORT_BATCH = { events: 128, bytes: 1024 * 1024 } as const

/** Bounds of one transaction of a fork's copy. */
export interface CopySlice { rows: number; bytes: number }

/**
 * About 30 ms each on marldev (up to 55 while it was busy), measured on a 300 MB synthetic
 * journal of 84,000 rows (card 331): the longest wait 60 to 170 ms where one transaction held
 * requests for the whole copy (1.8 to 2.2 s), the WAL at 8 MB instead of 319. The copy takes 3.3
 * to 5.8 s instead of about 2, mostly in commits: halving both bounds gave 13 ms slices but no
 * shorter worst wait, for 5.3 to 5.9 s. The byte bound keeps a run of large tool outputs to the
 * same time.
 */
const COPY_SLICE: CopySlice = { rows: 1000, bytes: 4 * 1024 * 1024 }

/** `app_settings` key of a fork copy in progress, followed by the fork's id. */
const COPY_RECORD = 'forkCopy:'

/** Rows a cleanup deletes per transaction, as the retention does. */
const DISCARD_ROWS = 1000

const copyInterrupted = () => new DomainError('fork_interrupted', 'Sillage stopped while copying the fork: nothing was created. Fork again once it is back.', { status: 503 })
const sourceChanged = () => conflict('fork_source_changed', 'The conversation was deleted while it was being forked: nothing was created.')

/** Deletes one batch of what a copy wrote; the last takes the search rows and the record with it. Whether rows remain. */
function discardBatch(db: Db, conversationId: string): boolean {
  return writeTransaction(db, (tx) => {
    const last = tx.get<{ seq: number } | undefined>(sql`SELECT seq FROM ${events} WHERE conversation_id = ${conversationId}
      ORDER BY seq LIMIT 1 OFFSET ${DISCARD_ROWS}`)
    if (last) {
      tx.run(sql`DELETE FROM ${events} WHERE conversation_id = ${conversationId} AND seq <= ${last.seq}`)
      return true
    }
    tx.run(sql`DELETE FROM ${events} WHERE conversation_id = ${conversationId}`)
    dropConversation(tx, conversationId)
    tx.delete(appSettings).where(eq(appSettings.key, COPY_RECORD + conversationId)).run()
    return false
  })
}

/** Removes what an unfinished copy wrote, in small transactions like the retention's deletes. */
async function discardCopy(db: Db, conversationId: string): Promise<void> {
  while (discardBatch(db, conversationId)) await delay(5)
}

/**
 * Removes what the copies the previous process left unfinished wrote: killed mid-copy, or stopped
 * before their cleanup ended. At startup, before anything reads journals across conversations
 * (backfills, restart recovery), none of which expects rows without a conversation. Returns how
 * many copies it removed.
 */
export function discardUnfinishedCopies(db: Db): number {
  const records = db.select({ key: appSettings.key }).from(appSettings).where(like(appSettings.key, `${COPY_RECORD}%`)).all()
  for (const { key } of records) {
    while (discardBatch(db, key.slice(COPY_RECORD.length))) { /* until the last batch */ }
  }
  return records.length
}

/**
 * Conversation-row columns that follow from one journaled event: model, context window, cost and
 * token totals, turn count. Written in the transaction that journals the event, so the row never
 * describes an event that was not committed nor misses one that was, whoever writes it (a runner,
 * Sillage closing a turn, an import). The runner's emit hook used to write them in separate
 * statements after the append. `recountTurns` is off in batches, which recount once at their end:
 * a streaming import recounting the whole journal at each of its turns would be quadratic.
 */
function projectConversationRow(tx: Tx, conversationId: string, event: SillageEvent, options: { recountTurns: boolean }): void {
  const set = rowProjection(event, options.recountTurns)
  if (set) tx.update(conversations).set(set).where(eq(conversations.id, conversationId)).run()
}

function rowProjection(event: SillageEvent, recountTurns: boolean): SQLiteUpdateSetSource<typeof conversations> | null {
  // SQL increments rather than sums kept in memory: the row is the only running total. A counter a
  // CLI left out or garbled (NaN once a runner sums it) adds nothing: SQLite binds it as NULL, the
  // NOT NULL column refuses it, and here that would roll back the event itself with the append. An
  // infinite one would stick to the total for good.
  const counted = (value: number) => (Number.isFinite(value) ? value : 0)
  const totals = (usage: { costUsd: number; inputTokens: number; outputTokens: number }) => ({
    costUsd: sql`${conversations.costUsd} + ${counted(usage.costUsd)}`,
    inputTokens: sql`${conversations.inputTokens} + ${counted(usage.inputTokens)}`,
    outputTokens: sql`${conversations.outputTokens} + ${counted(usage.outputTokens)}`,
  })
  switch (event.type) {
    // CLIs announce their session again on live model changes: the row keeps the latest, for
    // reads after the session cools.
    case 'session.started':
      return { model: event.model }
    // Not every usage update carries the context window: without this guard, the first one
    // missing it would erase the only known figure.
    case 'usage.updated':
      return event.context
        ? { contextUsedTokens: event.context.usedTokens, contextMaxTokens: event.context.maxTokens, contextCompactTokens: event.context.autoCompactTokens ?? null }
        : null
    case 'usage.consumed':
      return totals(event)
    // A turn's end is when all its messages are journaled: once per turn suffices for list rows.
    case 'turn.completed':
      return { ...totals(event), ...(recountTurns ? { turnCount: TURN_COUNT } : {}) }
    default:
      return null
  }
}

/** Stores outside-cwd paths exposed by events (see `touched-paths.ts`) within journal transactions. Worktree views read these instead of rescanning events and cannot observe paths absent from journals. */
function recordTouchedPaths(
  tx: Tx,
  conversationId: string,
  event: SillageEvent,
  ts: number,
): void {
  for (const path of touchedPaths(event)) {
    tx.insert(conversationPaths)
      .values({ conversationId, path, lastTs: ts })
      .onConflictDoUpdate({
        target: [conversationPaths.conversationId, conversationPaths.path],
        set: { lastTs: sql`max(${conversationPaths.lastTs}, ${ts})` },
      })
      .run()
  }
}
