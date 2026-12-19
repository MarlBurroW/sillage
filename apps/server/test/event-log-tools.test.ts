import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { and, eq } from 'drizzle-orm'
import { conversations, events, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { EventLog } from '../src/events/event-log.js'

test('native tool lookup keeps the latest nonempty raw of each kind within its conversation', () => {
  const { db, sqlite } = openDatabase(':memory:')
  try {
    runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
    db.insert(users).values({ id: 'u', username: 'u', displayName: 'u', passwordHash: '', createdAt: 1 }).run()
    db.insert(projects).values({ id: 'p', name: 'Test', workspacePath: '/tmp', ownerId: 'u', visibility: 'private', createdAt: 1 }).run()
    for (const id of ['one', 'two']) db.insert(conversations).values({
      id, projectId: 'p', userId: 'u', title: id, agent: 'codex', config: '{}', status: 'idle', createdAt: 1, updatedAt: 1,
    }).run()
    const log = new EventLog(db)
    const started = (toolCallId: string) => ({ type: 'tool.started' as const, toolCallId, name: 'Edit', input: {}, parentToolCallId: null })
    const completed = (toolCallId: string) => ({ type: 'tool.completed' as const, toolCallId, output: '', isError: false, durationMs: 1 })

    log.append('one', started('edit'), { before: 'original' })
    log.append('one', completed('edit'), { after: 'first' })
    log.append('one', completed('other'), { after: 'unrelated' })
    // Reused call IDs can repeat either kind independently; omitted raw must not
    // erase the last available native payload (the historical reader's behavior).
    log.append('one', started('edit'), { before: 'first' })
    log.append('one', completed('edit'), { after: 'second' })
    log.append('one', started('edit'))
    log.append('one', completed('edit'))
    log.append('two', started('edit'), { before: 'another conversation' })
    log.append('two', completed('edit'), { after: 'another conversation' })
    assert.deepEqual(log.rawOfTool('one', 'edit'), { started: { before: 'first' }, completed: { after: 'second' } })
    assert.deepEqual(log.rawOfTool('one', 'absent'), { started: null, completed: null })
    assert.deepEqual(log.rawOfTool('absent', 'edit'), { started: null, completed: null })
    assert.deepEqual(log.rawOfTool('one', 'other'), { started: null, completed: { after: 'unrelated' } })

    // An explicit JSON null is a native value and supersedes the previous result.
    const last = log.append('one', completed('edit'), null)
    assert.deepEqual(log.rawOfTool('one', 'edit'), { started: { before: 'first' }, completed: null })
    // Legacy empty SQL strings were ignored too, independently of JSON null.
    sqlite.prepare("update events set raw = '' where conversation_id = ? and seq = ?").run('one', last.seq)
    assert.deepEqual(log.rawOfTool('one', 'edit'), { started: { before: 'first' }, completed: { after: 'second' } })
  } finally {
    sqlite.close()
  }
})

test('imports reach the conversation\'s own subscribers but never the cross-conversation channel', () => {
  const { db, sqlite } = openDatabase(':memory:')
  try {
    runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
    db.insert(users).values({ id: 'u', username: 'u', displayName: 'u', passwordHash: '', createdAt: 1 }).run()
    db.insert(projects).values({ id: 'p', name: 'Test', workspacePath: '/tmp', ownerId: 'u', visibility: 'private', createdAt: 1 }).run()
    db.insert(conversations).values({ id: 'c', projectId: 'p', userId: 'u', title: 'c', agent: 'claude', config: '{}', status: 'idle', createdAt: 1, updatedAt: 1 }).run()
    const log = new EventLog(db)
    log.thread.stop()
    const tab: number[] = []
    const global: number[] = []
    log.subscribe('c', (entry) => tab.push(entry.seq))
    log.subscribeAll((entry) => global.push(entry.seq))
    const ended = { type: 'turn.completed' as const, stopReason: 'imported', outcome: 'completed' as const, costUsd: 0, inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0 }

    log.append('c', { type: 'turn.started' })
    log.appendBatch('c', [{ ts: 1, event: { type: 'turn.started' } }, { ts: 2, event: ended }])
    log.append('c', ended)
    assert.deepEqual(tab, [1, 2, 3, 4])
    // Webhooks, worktree status, quotas, the usage-limit resume and mockups react to the present.
    assert.deepEqual(global, [1, 4])
  } finally {
    sqlite.close()
  }
})

test('stored seq runs from 1 without gaps through appends, imports, failed writes and forks', async () => {
  const { db, sqlite } = openDatabase(':memory:')
  try {
    runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
    db.insert(users).values({ id: 'u', username: 'u', displayName: 'u', passwordHash: '', createdAt: 1 }).run()
    db.insert(projects).values({ id: 'p', name: 'Test', workspacePath: '/tmp', ownerId: 'u', visibility: 'private', createdAt: 1 }).run()
    for (const id of ['c', 'fork']) db.insert(conversations).values({ id, projectId: 'p', userId: 'u', title: id, agent: 'claude', config: '{}', status: 'idle', createdAt: 1, updatedAt: 1 }).run()
    const log = new EventLog(db)
    log.thread.stop()
    const stored = (id: string) => db.select({ seq: events.seq }).from(events).where(eq(events.conversationId, id)).orderBy(events.seq).all().map((row) => row.seq)
    const lastSeq = (id: string) => db.select({ lastSeq: conversations.lastSeq }).from(conversations).where(eq(conversations.id, id)).get()!.lastSeq
    const refuse = () => { throw new Error('refused') }

    log.append('c', { type: 'turn.started' })
    // A write rolled back takes no number with it.
    assert.throws(() => log.append('c', { type: 'turn.started' }, undefined, undefined, refuse))
    assert.throws(() => log.appendBatch('c', [{ ts: 1, event: { type: 'turn.started' } }], undefined, refuse))
    log.appendBatch('c', [{ ts: 2, event: { type: 'turn.started' } }, { ts: 3, event: { type: 'turn.started' } }])
    // A checkpoint alone writes no event.
    log.appendBatch('c', [], undefined, () => {})
    log.append('c', { type: 'turn.started' })
    assert.deepEqual(stored('c'), [1, 2, 3, 4])
    assert.equal(lastSeq('c'), 4)

    // A fork's copy is numbered by position, not copied: even from a source missing its first rows
    // (the retention deletes a journal from its start), it runs from 1 and its last number counts it.
    db.delete(events).where(and(eq(events.conversationId, 'c'), eq(events.seq, 1))).run()
    assert.equal(await log.copyThrough('c', 'fork', 3), 2)
    assert.deepEqual(stored('fork'), [1, 2])
    assert.equal(lastSeq('fork'), 2)
  } finally {
    sqlite.close()
  }
})
