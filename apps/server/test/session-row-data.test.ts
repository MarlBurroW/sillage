import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import { conversations, openDatabase, projects, runMigrations, users } from '@sillage/db'
import type { SillageEvent } from '@sillage/protocol'
import { backfillExcerpts, EXCERPT_CHARS, messageExcerpt, plainExcerpt } from '../src/conversations/excerpt.js'
import { conversationMetrics } from '../src/conversations/metrics.js'
import { statusPatch } from '../src/conversations/status-change.js'
import { EventLog } from '../src/events/event-log.js'
import { statusSnapshot } from '../src/sessions/session-journal.js'

function database(t: TestContext) {
  const { db, sqlite } = openDatabase(':memory:')
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  db.insert(users).values({ id: 'alice', username: 'alice', displayName: 'Alice', passwordHash: '', isAdmin: false, createdAt: 1 }).run()
  db.insert(projects).values({ id: 'p', name: 'Project', workspacePath: '/tmp', ownerId: 'alice', visibility: 'private', createdAt: 1 }).run()
  return db
}

function conversation(db: ReturnType<typeof database>, id: string, extra: Partial<typeof conversations.$inferInsert> = {}) {
  db.insert(conversations).values({ id, projectId: 'p', userId: 'alice', title: id, agent: 'claude', status: 'idle', config: '{}', createdAt: 1, updatedAt: 1, ...extra } as typeof conversations.$inferInsert).run()
}

const message = (role: 'user' | 'assistant', text: string, parentToolCallId: string | null = null): Extract<SillageEvent, { type: 'message.completed' }> =>
  ({ type: 'message.completed', messageId: `${role}-${text.length}`, role, blocks: [{ type: 'thinking', text: 'hidden' }, { type: 'text', text }], parentToolCallId })

test('an excerpt keeps the words of a message, not its Markdown', () => {
  assert.equal(plainExcerpt('## Done\n\n- **Typecheck** passes\n- see [the PR](https://x/1) and `pnpm test`'), 'Done Typecheck passes see the PR and pnpm test')
  assert.equal(plainExcerpt('Here:\n```ts\nconst a = 1\n```\nthen *more*'), 'Here: … then more')
  assert.equal(plainExcerpt('   \n  '), null)
  const long = plainExcerpt('word '.repeat(200))!
  assert.equal(long.length, EXCERPT_CHARS)
  assert.ok(long.endsWith('…'))
  // Sub-agents speak in their own thread; reasoning never shows.
  assert.equal(messageExcerpt(message('assistant', 'from a child', 'tool-1')), null)
  assert.equal(messageExcerpt(message('assistant', 'Ready to merge?')), 'Ready to merge?')
})

test('journaled messages give the row its excerpt, single or batched', (t) => {
  const db = database(t)
  conversation(db, 'c')
  const log = new EventLog(db)
  const excerptOf = () => db.select({ text: conversations.lastExcerpt, role: conversations.lastExcerptRole }).from(conversations).where(eq(conversations.id, 'c')).get()

  log.append('c', message('user', 'Please **check** the build'))
  assert.deepEqual(excerptOf(), { text: 'Please check the build', role: 'user' })
  log.append('c', message('assistant', 'Building now'))
  // A sub-agent message or a tool call leaves the main thread's excerpt in place.
  log.append('c', message('assistant', 'child talk', 'tool-1'))
  log.append('c', { type: 'tool.started', toolCallId: 't', name: 'Bash', input: {}, parentToolCallId: null })
  assert.deepEqual(excerptOf(), { text: 'Building now', role: 'assistant' })

  log.appendBatch('c', [{ ts: 5, event: message('assistant', 'First') }, { ts: 6, event: message('user', 'Second') }, { ts: 7, event: message('assistant', 'nested', 'tool-2') }])
  assert.deepEqual(excerptOf(), { text: 'Second', role: 'user' })
  assert.deepEqual(statusSnapshot(db, 'c').metrics.lastMessage, { role: 'user', text: 'Second' })
})

test('the backfill quotes each older conversation\'s latest message once', (t) => {
  const db = database(t)
  conversation(db, 'old')
  conversation(db, 'kept')
  conversation(db, 'silent')
  const log = new EventLog(db)
  log.append('old', message('user', 'first question'))
  log.append('old', message('assistant', 'the **latest** answer'))
  log.append('kept', message('assistant', 'already quoted'))
  // As if journaled before the columns existed.
  db.update(conversations).set({ lastExcerpt: null, lastExcerptRole: null }).where(eq(conversations.id, 'old')).run()
  db.update(conversations).set({ lastExcerpt: 'live excerpt' }).where(eq(conversations.id, 'kept')).run()

  assert.equal(backfillExcerpts(db), 1)
  const rows = Object.fromEntries(db.select({ id: conversations.id, text: conversations.lastExcerpt, role: conversations.lastExcerptRole }).from(conversations).all().map((row) => [row.id, row]))
  assert.deepEqual(rows.old, { id: 'old', text: 'the latest answer', role: 'assistant' })
  assert.equal(rows.kept?.text, 'live excerpt')
  assert.equal(rows.silent?.text, null)
  // Once: a later run touches nothing.
  db.update(conversations).set({ lastExcerpt: null }).where(eq(conversations.id, 'old')).run()
  assert.equal(backfillExcerpts(db), 0)
})

test('the status time moves when the status changes, not when it is written again', (t) => {
  const db = database(t)
  conversation(db, 'c', { statusChangedAt: null })
  const changedAt = () => db.select({ at: conversations.statusChangedAt }).from(conversations).where(eq(conversations.id, 'c')).get()?.at

  db.update(conversations).set(statusPatch('running', 100)).where(eq(conversations.id, 'c')).run()
  assert.equal(changedAt(), 100)
  db.update(conversations).set(statusPatch('running', 200)).where(eq(conversations.id, 'c')).run()
  assert.equal(changedAt(), 100)
  db.update(conversations).set(statusPatch('idle', 300)).where(eq(conversations.id, 'c')).run()
  assert.equal(changedAt(), 300)
  // An older row without a time gets one on its next write, even with the same status.
  db.update(conversations).set({ statusChangedAt: null }).where(eq(conversations.id, 'c')).run()
  db.update(conversations).set(statusPatch('idle', 400)).where(eq(conversations.id, 'c')).run()
  assert.equal(changedAt(), 400)
  assert.equal(statusSnapshot(db, 'c').metrics.statusChangedAt, 400)
})

test('metrics carry usage only when it was priced', () => {
  const row = { turnCount: 2, journalBytes: 10, contextUsedTokens: null, contextMaxTokens: null, contextCompactTokens: null, model: 'm', statusChangedAt: 5, lastExcerpt: 'hi', lastExcerptRole: 'assistant' as const }
  assert.deepEqual(conversationMetrics(row), { turnCount: 2, journalBytes: 10, context: null, model: 'm', costUsd: null, tokens: null, statusChangedAt: 5, lastMessage: { role: 'assistant', text: 'hi' } })
  assert.deepEqual(conversationMetrics(row, { costUsd: 1.5, tokens: 30 }).costUsd, 1.5)
  assert.equal(conversationMetrics({ ...row, lastExcerptRole: null }).lastMessage, null)
  // The compaction threshold travels with the context only when the CLI gave one.
  assert.deepEqual(conversationMetrics({ ...row, contextUsedTokens: 100, contextMaxTokens: 400 }).context, { usedTokens: 100, maxTokens: 400 })
  assert.deepEqual(conversationMetrics({ ...row, contextUsedTokens: 100, contextMaxTokens: 400, contextCompactTokens: 367 }).context, { usedTokens: 100, maxTokens: 400, autoCompactTokens: 367 })
})

const turnEnd = (costUsd: number, inputTokens: number, outputTokens: number): SillageEvent =>
  ({ type: 'turn.completed', stopReason: 'end_turn', outcome: 'completed', costUsd, inputTokens, outputTokens, cacheCreationTokens: 0, cacheReadTokens: 0 })

test('the append itself writes what an event means for the row: model, context, cost, tokens and turns', (t) => {
  const db = database(t)
  conversation(db, 'c')
  const log = new EventLog(db)
  const row = () => db.select().from(conversations).where(eq(conversations.id, 'c')).get()!

  log.append('c', { type: 'session.started', agent: 'claude', agentSessionId: 's', model: 'opus', cwd: '/', tools: [] })
  log.append('c', { type: 'usage.updated', costUsd: 0, inputTokens: 0, outputTokens: 0, context: { usedTokens: 1200, maxTokens: 200_000, ratio: 0.006, autoCompactTokens: 180_000 } })
  // An update without the context window keeps the last known one.
  log.append('c', { type: 'usage.updated', costUsd: 0, inputTokens: 0, outputTokens: 0 })
  log.append('c', message('user', 'first'))
  log.append('c', { type: 'usage.consumed', model: 'mini', costUsd: 0.25, inputTokens: 10, outputTokens: 5, cacheCreationTokens: 0, cacheReadTokens: 0 })
  log.append('c', turnEnd(1, 100, 50))
  assert.deepEqual(
    (({ model, contextUsedTokens, contextMaxTokens, contextCompactTokens, costUsd, inputTokens, outputTokens, turnCount }) => ({ model, contextUsedTokens, contextMaxTokens, contextCompactTokens, costUsd, inputTokens, outputTokens, turnCount }))(row()),
    { model: 'opus', contextUsedTokens: 1200, contextMaxTokens: 200_000, contextCompactTokens: 180_000, costUsd: 1.25, inputTokens: 110, outputTokens: 55, turnCount: 1 },
  )
  // A live model change announces the session again.
  log.append('c', { type: 'session.started', agent: 'claude', agentSessionId: 's', model: 'sonnet', cwd: '/', tools: [] })
  assert.equal(row().model, 'sonnet')

  // Imports go through the same step; their turns are counted once, at the end of the batch.
  log.appendBatch('c', [
    { ts: 10, event: message('user', 'second') },
    { ts: 11, event: turnEnd(0.5, 1, 2) },
    { ts: 12, event: message('user', 'the third') },
    { ts: 13, event: turnEnd(0.5, 1, 2) },
  ])
  assert.equal(row().costUsd, 2.25)
  assert.equal(row().outputTokens, 59)
  assert.equal(row().turnCount, 3)
})

test('a usage counter a CLI garbled costs the row that figure, never the journal its event', (t) => {
  const db = database(t)
  conversation(db, 'c')
  const log = new EventLog(db)
  const row = () => db.select().from(conversations).where(eq(conversations.id, 'c')).get()!

  log.append('c', message('user', 'go'))
  // What a field a CLI left out becomes once a runner sums it, and the field left out itself.
  log.append('c', { type: 'usage.consumed', model: null, costUsd: Number.NaN, inputTokens: 4, outputTokens: 2, cacheCreationTokens: 0, cacheReadTokens: 0 })
  log.append('c', turnEnd(1, undefined as unknown as number, 5))
  log.appendBatch('c', [{ ts: 1, event: turnEnd(Number.POSITIVE_INFINITY, 1, 1) }])
  assert.deepEqual((({ lastSeq, costUsd, inputTokens, outputTokens, turnCount }) => ({ lastSeq, costUsd, inputTokens, outputTokens, turnCount }))(row()),
    { lastSeq: 4, costUsd: 1, inputTokens: 5, outputTokens: 8, turnCount: 1 })
})

test('a journal write that fails leaves the row as it was', (t) => {
  const db = database(t)
  conversation(db, 'c')
  const log = new EventLog(db)
  const row = () => db.select().from(conversations).where(eq(conversations.id, 'c')).get()!
  const failing = () => { throw new Error('checkpoint refused') }

  assert.throws(() => log.append('c', { type: 'session.started', agent: 'claude', agentSessionId: 's', model: 'opus', cwd: '/', tools: [] }, undefined, undefined, failing), /checkpoint refused/)
  assert.throws(() => log.appendBatch('c', [{ ts: 1, event: turnEnd(3, 30, 40) }], undefined, failing), /checkpoint refused/)
  assert.deepEqual((({ model, costUsd, inputTokens, outputTokens, lastSeq }) => ({ model, costUsd, inputTokens, outputTokens, lastSeq }))(row()),
    { model: null, costUsd: 0, inputTokens: 0, outputTokens: 0, lastSeq: 0 })
})
