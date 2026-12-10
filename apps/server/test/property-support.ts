import { fileURLToPath } from 'node:url'
import fc from 'fast-check'
import { conversations, openDatabase, projects, runMigrations, users } from '@sillage/db'
import type { JournalEntry, SillageEvent } from '@sillage/protocol'
import { applyEvent, emptyChatState, serializeChatState, type ChatState } from '@sillage/protocol/chat-state'
import { EventLog } from '../src/events/event-log.js'

/**
 * Settings shared by the property tests. A failure prints its seed and path (fast-check does);
 * `FC_SEED` and `FC_PATH` replay it, `FC_RUNS` widens or narrows the search. The default run counts
 * are sized so the whole set stays well under 30 s of `pnpm test`.
 */
export function runs<T>(defaultRuns: number): fc.Parameters<T> {
  const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : undefined
  const numRuns = process.env.FC_RUNS ? Number(process.env.FC_RUNS) : defaultRuns
  // The broken rule goes in the message itself: node's reporter does not print an error's cause.
  return { numRuns, includeErrorInReport: true, ...(seed === undefined ? {} : { seed }), ...(process.env.FC_PATH ? { path: process.env.FC_PATH } : {}) }
}

/** One migrated in-memory database per test file: migrating costs more than a run. */
export function journalDatabase() {
  const { db, sqlite } = openDatabase(':memory:')
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'owner', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'project', name: 'Test', workspacePath: '/tmp', ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  const log = new EventLog(db)
  // Tests drive the projection themselves; its timer would outlive them.
  log.thread.stop()
  let next = 0
  /** A fresh, empty conversation: runs never see each other's journal. */
  const conversation = (): string => {
    const id = `c${next += 1}`
    db.insert(conversations).values({ id, projectId: 'project', userId: 'owner', title: id, agent: 'claude', config: '{}', status: 'idle', createdAt: 1, updatedAt: 1 }).run()
    return id
  }
  return { db, sqlite, log, conversation }
}

/** The client's entry handling: idempotency guard, then the fold. */
export function fold(state: ChatState, entries: Pick<JournalEntry, 'seq' | 'ts' | 'event'>[]): ChatState {
  let next = state
  for (const entry of entries) {
    if (entry.seq <= next.lastSeq) continue
    next = applyEvent(next, entry.seq, entry.ts, entry.event)
  }
  return next
}

/** The whole journal folded event by event, unfiltered: what every other reading must agree with. */
export function foldJournal(log: EventLog, conversationId: string, throughSeq = Number.POSITIVE_INFINITY): ChatState {
  let state = emptyChatState()
  let cursor = 0
  for (;;) {
    const page = log.read(conversationId, cursor, 2000)
    state = fold(state, page.filter((entry) => entry.seq <= throughSeq))
    if (page.length === 0) return state
    cursor = page.at(-1)!.seq
  }
}

/** What the thread displays, as plain JSON. `lastSeq` is a replay cursor, not content: merged deltas keep their first fragment's. */
export function shown(state: ChatState): unknown {
  return JSON.parse(JSON.stringify({ ...serializeChatState(state), lastSeq: 0 }))
}

export type Journal = SillageEvent[]
