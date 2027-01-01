import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { conversations, openDatabase, projects, runMigrations, users, schema, type Db } from '@sillage/db'
import { applyEvent, autoReviewDenialStale, emptyChatState, deserializeChatState, serializeChatState, type AutoReviewDenialState, type ChatState } from '@sillage/protocol/chat-state'
import { AUTO_REVIEW_ALLOWED_NOTICE, AUTO_REVIEW_DENIED_NOTICE, sillageEventSchema, type SillageEvent } from '@sillage/protocol'
import { EventLog } from '../src/events/event-log.js'
import { ThreadProjection } from '../src/events/thread-projection.js'
import { coalesceDeltas } from '../src/events/coalesce.js'

function fixture() {
  const { db, sqlite } = openDatabase(':memory:')
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'u', username: 'u', displayName: 'u', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'p', name: 'Test', workspacePath: '/tmp', ownerId: 'u', visibility: 'private', createdAt: 1 }).run()
  db.insert(conversations).values({ id: 'c', projectId: 'p', userId: 'u', title: 'Test', agent: 'codex', config: '{}', status: 'idle', createdAt: 1, updatedAt: 1 }).run()
  const log = new EventLog(db)
  log.thread.stop()
  const add = (event: unknown) => log.append('c', sillageEventSchema.parse(event))
  const reference = () => {
    let state = emptyChatState(), cursor = 0
    for (;;) {
      const page = log.readForReplay('c', cursor, { rows: 256, bytes: 1024 * 1024, bodies: true })
      for (const { seq, ts, event } of coalesceDeltas(page.entries)) state = applyEvent(state, seq, ts, event)
      if (page.nextAfter === cursor) return state
      cursor = page.nextAfter
    }
  }
  const build = () => {
    let batches = 0
    // Every batch starts from persisted state, as after a crash/restart.
    while (!new ThreadProjection(db, log).advance('c')) assert.ok(++batches < 1000)
    return new ThreadProjection(db, log)
  }
  return { db, sqlite, log, add, reference, build }
}
function merge(current: ChatState, next: ChatState): ChatState {
  return { ...next,
    items: [...new Map([...current.items, ...next.items].map((v) => [v.position, v])).values()].sort((a,b) => a.position!-b.position!),
    tasks: new Map([...current.tasks, ...next.tasks]),
    editTurns: [...new Map([...current.editTurns, ...next.editTurns].map((v) => [v.id,v])).values()].sort((a,b) => (a.seq ?? a.ts)-(b.seq ?? b.ts)),
    checkpoints: [...new Map([...current.checkpoints, ...next.checkpoints].map((v) => [v.key,v])).values()].sort((a,b) => a.seq-b.seq),
  }
}
function all(projection: ThreadProjection) {
  let page = projection.page('c')
  assert.equal(page.building, false)
  if (page.building) throw Error('not ready')
  let state = deserializeChatState(page.state)
  const initialBytes = JSON.stringify(page).length
  while (page.hasMore) {
    page = projection.page('c', page.before, page.cursor)
    if (page.building) throw Error('not ready')
    state = merge(state, deserializeChatState(page.state))
  }
  return { state, initialBytes }
}
const wire = (state: ChatState) => JSON.parse(JSON.stringify(serializeChatState(state)))
const message = (id: string, role: 'user' | 'assistant', text: string): SillageEvent => sillageEventSchema.parse({ type: 'message.completed', messageId: id, role, parentToolCallId: null, blocks: [{ type: 'text', text }] })

test('paged projection matches the shared fold across restarts, old IDs, interactions and late completions', () => {
  const f = fixture()
  try {
    f.add({ type: 'question.requested', requestId: 'pending', questions: [], blocking: false })
    f.add({ type: 'tool.started', parentToolCallId: null, toolCallId: 'agent', name: 'Agent', input: { description: 'Nested' } })
    f.add({ type: 'task.started', taskId: 'task', toolCallId: 'agent', kind: 'agent', description: 'Nested' })
    for (let turn = 0; turn < 320; turn++) {
      f.add({ type: 'turn.started' })
      f.add({ type: 'checkpoint.started', key: `check-${turn}` })
      f.add(message(`user-${turn}`, 'user', `Request ${turn}`))
      f.add({ type: 'tool.started', parentToolCallId: null, toolCallId: `tool-${turn}`, name: 'Edit', input: { path: 'file' } })
      f.add({ type: 'file.edited', path: `file-${turn}`, action: 'modified', toolCallId: `tool-${turn}` })
      f.add({ type: 'tool.completed', toolCallId: `tool-${turn}`, output: 'x'.repeat(9000), isError: false, durationMs: 1 })
      f.add(message(`reply-${turn}`, 'assistant', 'Answer'))
      f.add({ type: 'diff.updated', files: [], patch: 'first' })
      f.add({ type: 'diff.updated', files: [], patch: 'last' })
      f.add({ type: 'checkpoint.completed', key: `check-${turn}`, status: 'ready', files: [], truncated: false, excluded: 0, reason: null })
      f.add({ type: 'turn.completed', costUsd: 0.01, stopReason: 'end', inputTokens: 1, outputTokens: 1 })
    }
    f.add({ type: 'background.updated', tasks: [{ id: 'task', kind: 'agent', description: 'Nested' }] })
    f.add(message('reply-0', 'assistant', ' late block'))
    f.add({ type: 'checkpoint.restored', key: 'check-0', written: 2, deleted: 1 })
    f.add({ type: 'tool.started', parentToolCallId: null, toolCallId: 'tool-0', name: 'Edit', input: { path: 'new' } })
    f.add({ type: 'tool.completed', toolCallId: 'tool-0', output: 'reused', isError: false, durationMs: 2 })
    f.add({ type: 'context.compacted', trigger: 'auto', preTokens: 1000, postTokens: 100 })
    const projection = f.build()
    const result = all(projection)
    assert.deepEqual(wire(result.state), wire(f.reference()))
    assert.ok(result.initialBytes < 50_000)
    assert.ok(result.state.items.length > 900)
    // Cursor and new/changed rows travel together while loading older history.
    const first = projection.page('c')
    assert.ok(!first.building)
    f.add(message('reply-0', 'assistant', ' updated during pagination'))
    f.add({ type: 'question.resolved', decidedBy: 'u', requestId: 'pending', status: 'answered', answers: {} })
    f.add(message('newest', 'user', 'Newest'))
    f.build()
    const next = projection.page('c', first.before, first.cursor)
    assert.ok(!next.building)
    assert.equal(next.cursor, f.reference().lastSeq)
    assert.equal(next.state.items.find((item) => item.id === 'pending')?.kind, 'question')
    assert.ok(next.state.items.some((item) => item.id === 'reply-0'))
    assert.deepEqual(wire(all(projection).state), wire(f.reference()))
    // Incompatible derived data is rebuilt without touching journal records.
    const count = f.sqlite.prepare('select count(*) n from events').get()
    f.sqlite.prepare('update thread_projections set version=-1').run()
    assert.deepEqual(wire(all(f.build()).state), wire(f.reference()))
    assert.deepEqual(f.sqlite.prepare('select count(*) n from events').get(), count)
  } finally { f.sqlite.close() }
})

test('a failed projection commit resumes from the last atomic cursor and deletion cascades', () => {
  const f = fixture()
  try {
    f.add(message('first', 'user', 'First'))
    f.sqlite.exec("create temp trigger fail_projection before update on thread_projections begin select raise(abort, 'test interruption'); end")
    assert.throws(() => new ThreadProjection(f.db, f.log).advance('c'), (error: unknown) => /test interruption/.test(String((error as { cause?: unknown }).cause ?? error)))
    assert.equal((f.sqlite.prepare('select cursor from thread_projections').get() as { cursor: number }).cursor, 0)
    assert.equal((f.sqlite.prepare('select count(*) n from thread_projection_rows').get() as { n: number }).n, 0)
    f.sqlite.exec('drop trigger fail_projection')
    assert.deepEqual(wire(all(f.build()).state), wire(f.reference()))
    f.sqlite.prepare("delete from conversations where id='c'").run()
    assert.equal((f.sqlite.prepare('select count(*) n from thread_projection_rows').get() as { n: number }).n, 0)
    assert.equal((f.sqlite.prepare('select count(*) n from thread_projections').get() as { n: number }).n, 0)
  } finally { f.sqlite.close() }
})


test('late tool names and human metadata survive persisted pages and projection rebuilds', () => {
  const f = fixture()
  try {
    f.add({ type: 'tool.started', toolCallId: 'late', name: 'WebSearch', input: { query: '' }, parentToolCallId: null })
    f.build()
    f.add({ type: 'tool.input_updated', toolCallId: 'late', name: 'WebFetch', input: { url: 'https://example.com' }, presentation: { title: 'Read the guide' } })
    f.add({ type: 'tool.input_updated', toolCallId: 'late', input: { url: 'https://example.com/guide' } })
    f.add({ type: 'tool.completed', toolCallId: 'late', output: 'Guide', isError: false, durationMs: 1 })
    for (let i = 0; i < 2; i++) {
      const page = f.build().page('c')
      assert.equal(page.building, false)
      if (page.building) throw Error('Expected built page')
      const item = deserializeChatState(page.state).items.find(item => item.id === 'late')!
      assert.equal(item.kind, 'tool')
      if (item.kind !== 'tool') throw Error('Expected tool')
      assert.equal(item.name, 'WebFetch')
      assert.equal(item.presentation?.title, 'Read the guide')
      assert.deepEqual(item.input, { url: 'https://example.com/guide' })
      f.sqlite.prepare('update thread_projections set version=2').run()
    }
  } finally { f.sqlite.close() }
})

// card:305. The allowance names its denial by review, which no field of the event carried, and a
// new Codex thread rewrote earlier denials the batch had not loaded: after a reload the denial
// offered « Allow once » again, and the server answered 409.
test('a denial allowed in a later batch reads back as allowed, and one from an earlier thread as stale', () => {
  const { sqlite, add, reference, build } = fixture()
  const denial = (reviewId: string, threadId: string) => add({ type: 'agent.notice', id: `auto-review-${reviewId}`, code: AUTO_REVIEW_DENIED_NOTICE,
    level: 'warning', message: 'Denied', details: { reviewId, threadId, action: { type: 'command', command: 'rm -rf build' } } })
  add({ type: 'session.started', agent: 'codex', agentSessionId: 'thread-a', model: 'm', cwd: '/', tools: [] })
  add(message('u1', 'user', 'clean up'))
  denial('r1', 'thread-a')
  denial('r2', 'thread-a')
  add(message('a1', 'assistant', 'The review denied it.'))
  const projection = build()
  // Later batches load neither denial: they are neither live nor the last item.
  add(message('u2', 'user', 'allow the first one'))
  add({ type: 'agent.notice', code: AUTO_REVIEW_ALLOWED_NOTICE, level: 'info', message: 'Allowed', details: { reviewId: 'r1' } })
  build()
  add({ type: 'session.started', agent: 'codex', agentSessionId: 'thread-b', model: 'm', cwd: '/', tools: [] })
  add(message('a2', 'assistant', 'Started anew.'))
  build()

  const { state } = all(projection)
  assert.deepEqual(wire(state), wire(reference()))
  const denials = state.items.flatMap((item) => item.kind === 'notice' && item.code === AUTO_REVIEW_DENIED_NOTICE ? [item.details as AutoReviewDenialState] : [])
  assert.deepEqual(denials.map((details) => details.allowed ?? false), [true, false])
  assert.equal(state.agentSessionId, 'thread-b')
  assert.deepEqual(denials.map((details) => autoReviewDenialStale(details, state.agentSessionId)), [false, true])
  sqlite.close()
})

test('messages dropped by a steer or an interruption stay in their own page', () => {
  const f = fixture()
  try {
    f.add({ type: 'turn.started' })
    f.add({ type: 'thinking.delta', messageId: 'steered', text: 'Dropped idea', parentToolCallId: null })
    f.add(message('steer', 'user', 'Also this'))
    f.add(message('next', 'assistant', 'Sure'))
    f.add({ type: 'message.delta', messageId: 'interrupted', text: 'Half a sen', parentToolCallId: null })
    f.add({ type: 'turn.completed', stopReason: 'interrupted', costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 })
    for (let turn = 0; turn < 300; turn++) {
      f.add(message(`user-${turn}`, 'user', `Request ${turn}`))
      f.add(message(`reply-${turn}`, 'assistant', 'Answer'))
    }
    // Running reasoning still comes with the latest page.
    f.add({ type: 'thinking.delta', messageId: 'running', text: 'Now', parentToolCallId: null })
    const projection = f.build()
    const latest = projection.page('c')
    if (latest.building) throw Error('not ready')
    const ids = deserializeChatState(latest.state).items.map((item) => item.id)
    assert.ok(!ids.includes('steered') && !ids.includes('interrupted'), ids.slice(0, 3).join())
    assert.ok(ids.includes('running'))
    assert.deepEqual(wire(all(projection).state), wire(f.reference()))
  } finally { f.sqlite.close() }
})

test('a projection stored before the fold knew an added agent’s options is rebuilt with them', () => {
  const f = fixture()
  try {
    f.add({ type: 'agent_options.updated', options: [{ id: 'mode', role: 'mode', source: 'config', name: 'Mode', description: null, type: 'select', current: 'ask', choices: [] }] })
    f.add(message('m', 'user', 'Hello'))
    const projection = f.build()
    const { agentOptions, ...before } = wire(f.reference())
    assert.equal(agentOptions[0].current, 'ask')
    // What version 8 left when it went over the same journal: everything read, the options unnoticed.
    f.sqlite.prepare('update thread_projections set version = 8, state = ?').run(JSON.stringify({ ...before, items: [] }))
    assert.equal(projection.page('c').building, true)
    assert.deepEqual(wire(all(f.build()).state), wire(f.reference()))
  } finally { f.sqlite.close() }
})

test('opening a thread and applying new events never scan every row of the conversation', (t) => {
  const f = fixture()
  t.after(() => f.sqlite.close())
  f.add(message('ask', 'user', 'Hello'))
  f.build()
  f.add(message('answer', 'assistant', 'Hi'))
  const plans: string[] = []
  const db = drizzle(f.sqlite, { schema, logger: { logQuery(query, params) {
    if (!/^select/i.test(query.trim()) || !query.includes('thread_projection_rows')) return
    const plan = f.sqlite.prepare(`EXPLAIN QUERY PLAN ${query}`).all(...params as never[])
    for (const row of plan) plans.push((row as { detail: string }).detail)
  } } }) as unknown as Db
  const projection = new ThreadProjection(db, f.log)
  assert.ok(projection.advance('c'))
  assert.equal(projection.page('c').building, false)
  assert.ok(plans.some((line) => line.includes('idx_thread_projection_key')))
  assert.deepEqual(plans.filter((line) => /SCAN thread_projection_rows|SEARCH thread_projection_rows .*\(conversation_id=\?\)$/.test(line)), [])
})
