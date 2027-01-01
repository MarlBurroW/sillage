import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { once } from 'node:events'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { eq, sql } from 'drizzle-orm'
import { WebSocket, WebSocketServer } from 'ws'
import { createTopic } from '../src/topics/topics.js'
import { conversationFavorites, conversationReads, conversations, notificationMutes, projects } from '@sillage/db'
import { DEFAULT_CLAUDE_CONFIG, MACHINE_FOLLOW_PAGE, machineReplies, type MachineGrantEdit } from '@sillage/protocol'
import { CHANNEL_HEADER } from '../src/machines/channels.js'
import { draftConversationId } from '../src/conversations/create.js'
import { MessageQueue } from '../src/sessions/message-queue.js'
import { AUTH } from '../src/machines/transport.js'
import { machineFilesPair } from './machine-files-support.js'

const projectId = 'project'
const base = {
  userId: 'one', projectId, title: 'test', agent: 'claude' as const, config: JSON.stringify(DEFAULT_CLAUDE_CONFIG),
  createdAt: 1, updatedAt: 1, status: 'running' as const,
}
const here = { action: 'mark' as const, projectId, id: 'session' }

test('a linked account follows its visible work, across pages, without sending threads or configuration', async t => {
  const { call, db, view, link, host, client } = await machineFilesPair(t)
  const catalog = machineReplies.list.parse(await call({ action: 'list', catalog: true, offset: 0 }))
  assert.equal(catalog.follow, 1)
  assert.equal(catalog.directory, 1)
  assert.deepEqual(catalog.sessions, [])
  const page = async (after?: string, key = link) => machineReplies.follow.parse(await call({ action: 'follow', after }, key))
  db.insert(projects).values({ id: 'other', ownerId: 'one', name: 'Private', visibility: 'private', workspacePath: '/private', createdAt: 1 }).run()
  db.insert(conversations).values([
    { ...base, id: 'another-owner', userId: 'two' }, { ...base, id: 'archived', archivedAt: 10 },
    { ...base, id: 'personal', projectId: null }, { ...base, id: 'outside', projectId: 'other' },
    { ...base, id: 'hidden', welcome: true }, { ...base, id: 'bg', status: 'idle', backgroundCount: 2 },
    { ...base, id: 'waiting', status: 'awaiting_input', statusChangedAt: 123, model: 'test-model', turnCount: 6, contextUsedTokens: 50, contextMaxTokens: 200 },
  ]).run()
  assert.deepEqual((await page()).rows.map(row => row.id), ['bg', 'waiting'])
  assert.deepEqual((await page()).rows[1]!.metrics, {
    model: 'test-model', turnCount: 6, context: { usedTokens: 50, maxTokens: 200 }, costUsd: null, tokens: null,
  })
  const all = await client.connect('two', host.invite('one', 'https://mac.example.ts.net', null, 'Personal', true).code)
  assert.deepEqual((await page(undefined, all.id)).rows.map(row => row.id), ['bg', 'outside', 'personal', 'waiting'])
  const read = (await page(undefined, view)).rows
  assert.ok(read[0]!.background)
  assert.equal(read[1]!.statusChangedAt, 123)
  assert.ok(read.every(row => !row.metrics && !row.marks && !('config' in row) && !('userId' in row)))
  await assert.rejects(call({ ...here, id: 'outside', projectId: 'other', change: { favorite: true } }))
  await assert.rejects(call({ ...here, id: 'another-owner', change: { favorite: true } }))
  db.insert(conversations).values(Array.from({ length: MACHINE_FOLLOW_PAGE }, (_, i) => ({ ...base, id: 'x' + i }))).run()
  const first = await page()
  assert.equal(first.rows.length, MACHINE_FOLLOW_PAGE)
  assert.equal(first.next, first.rows.at(-1)?.id)
  db.update(conversations).set({ updatedAt: 42, backgroundCount: 0 }).where(eq(conversations.id, 'bg')).run()
  const last = await page(first.next!)
  assert.equal(last.next, null)
  assert.equal(last.rows.length, 2)
  assert.equal(new Set([...first.rows, ...last.rows].map(row => row.id)).size, MACHINE_FOLLOW_PAGE + 2)
  db.update(projects).set({ archivedAt: 15 }).where(eq(projects.id, projectId)).run()
  await assert.rejects(page())
  assert.deepEqual((await page(undefined, all.id)).rows.map(row => row.id), ['outside', 'personal'])
  await assert.rejects(call({ ...here, change: { favorite: true } }))
})

test('remote lists distinguish external launches without exposing the connection or guessing from its label', async t => {
  const { call, db, view, link } = await machineFilesPair(t)
  const external = { ...base, originLabel: 'private connection', createdByTokenId: 'private-key-id' }
  db.insert(conversations).values([
    { ...base, id: 'local' }, { ...external, id: 'legacy' },
    { ...external, id: 'mcp', originTransport: 'mcp' }, { ...external, id: 'api', originTransport: 'rest' },
  ]).run()
  for (const key of [view, link]) {
    const list = machineReplies.list.parse(await call({ action: 'list', projectId, offset: 0 }, key))
    const feed = machineReplies.follow.parse(await call({ action: 'follow' }, key))
    for (const rows of [list.sessions, feed.rows]) {
      assert.ok(rows.some(row => row.id === 'local' && !row.origin))
      assert.deepEqual(Object.fromEntries(rows.filter(row => row.origin).map(row => [row.id, row.origin])), {
        legacy: { transport: null }, mcp: { transport: 'mcp' }, api: { transport: 'rest' },
      })
      assert.doesNotMatch(JSON.stringify(rows), /private connection|private-key-id/)
    }
  }
})

test('the directory and full-text results include old sessions only within the granting account and project', async t => {
  const { call, db, view, link, host, client } = await machineFilesPair(t)
  db.insert(projects).values({ id: 'outside', ownerId: 'one', name: 'Outside', visibility: 'private', workspacePath: '/private', createdAt: 1 }).run()
  const sessions = [
    { ...base, id: 'old', status: 'idle' as const }, { ...base, id: 'personal', projectId: null },
    { ...base, id: 'different', projectId: 'outside' }, { ...base, id: 'archived', archivedAt: 3 },
    { ...base, id: 'other-user', userId: 'two' }, { ...base, id: 'hello', welcome: true },
  ]
  db.insert(conversations).values(sessions).run()
  for (const { id } of sessions) db.run(sql`INSERT INTO search_messages (text, conversation_id, seq, role, ts)
    VALUES ('Finding the needle in the haystack', ${id}, 2, 'assistant', 100)`)
  const search = async (id: typeof link) => machineReplies.find.parse(await call({ action: 'find', query: 'nee' }, id)).matches
  for (const id of [link, view]) {
    const directory = machineReplies.follow.parse(await call({ action: 'follow', directory: 'titles' }, id))
    assert.ok(directory.rows.some(row => row.id === 'old'))
    assert.ok(directory.tag)
    assert.ok(directory.rows.every(row => !row.metrics))
    const cached = machineReplies.follow.parse(await call({ action: 'follow', directory: 'titles', known: directory.tag }, id))
    assert.deepEqual(cached, { unchanged: true, rows: [], tag: directory.tag, next: null })
    db.update(conversations).set({ title: 'renamed ' + id }).where(eq(conversations.id, 'old')).run()
    const changed = machineReplies.follow.parse(await call({ action: 'follow', directory: 'titles', known: directory.tag }, id))
    assert.notEqual(changed.tag, directory.tag)
    assert.equal(changed.rows.find(row => row.id === 'old')?.title, 'renamed ' + id)
    assert.ok(directory.rows.every(row => row.projectId === projectId && !['other-user', 'archived', 'hello'].includes(row.id)))
    const matches = await search(id)
    assert.deepEqual(matches.map(hit => [hit.conversationId, hit.seq]), [['old', 2]])
    assert.match(matches[0]!.excerpt, /needle/)
  }
  const personal = await client.connect('two', host.invite('one', 'https://mac.example.ts.net', null, 'Personal', false).code)
  assert.deepEqual((await search(personal.id)).map(hit => hit.conversationId).sort(), ['different', 'old', 'personal'])
  db.update(conversations).set({ archivedAt: 10 }).where(eq(conversations.id, 'old')).run()
  assert.deepEqual(await search(link), [])
})

test('personal marks follow the granting account, only advance to existing content and never cross a read-only link', async t => {
  const { call, db, view, plain, link, runtime } = await machineFilesPair(t)
  const read = async (key = link) => machineReplies.follow.parse(await call({ action: 'follow' }, key)).rows
  const cleared: string[][] = []
  runtime.events.on('read', ({ conversationId, userId }) => cleared.push([conversationId, userId]))
  db.update(conversations).set({ lastSeq: 13, lastNotableSeq: 11 }).where(eq(conversations.id, 'session')).run()
  db.insert(conversationFavorites).values({ conversationId: 'second', userId: 'two', createdAt: 6 }).run()
  db.insert(notificationMutes).values({ userId: 'one', sourceType: 'conversation', sourceId: 'session', createdAt: 12 }).run()
  assert.equal((await read())[0]!.silent, true)
  assert.deepEqual((await read()).map(row => row.marks), [{ unreadAt: 11, favorite: false }])
  await assert.rejects(call({ ...here, change: { read: 11 } }, view))
  await assert.rejects(call({ ...here, change: { favorite: true } }, view))
  await assert.rejects(call({ ...here, projectId: null, change: { read: 11 } }))
  assert.deepEqual(await read(view), [])
  assert.deepEqual(db.select().from(conversationReads).all(), [])
  await call({ ...here, change: { read: 10 } })
  assert.deepEqual(cleared, [])
  await call({ ...here, change: { read: 999 } })
  await call({ ...here, change: { read: 3 } })
  await call({ ...here, change: { read: 999 } })
  assert.deepEqual(cleared, [['session', 'one']])
  const marker = db.select().from(conversationReads).get()!
  assert.equal(marker.userId, 'one')
  assert.equal(marker.lastReadSeq, 13)
  assert.deepEqual(await read(), [])
  await call({ ...here, change: { favorite: true } })
  await call({ ...here, change: { favorite: true } })
  assert.deepEqual((await read(plain)).map(row => row.marks), [{ unreadAt: 0, favorite: true }])
  assert.deepEqual(await read(view), [])
  await call({ ...here, change: { favorite: false } })
  assert.deepEqual(await read(), [])
  assert.equal(db.select().from(conversationFavorites).get()!.userId, 'two')
})

test('receipts confirm an existing turn or recover the destination of a lost launch without sharing its content or replaying it', async t => {
  const { db, log, call, view, sent } = await machineFilesPair(t)
  const queue = new MessageQueue(db, log)
  for (const id of ['session', null]) {
    const clientMessageId = randomUUID()
    const receipt = { action: 'receipt' as const, id, clientMessageId, projectId }
    const sessionId = id ?? draftConversationId('one', projectId, clientMessageId)
    assert.deepEqual(await call(receipt), { receivedIn: null, projectId, clientMessageId })
    if (!id) db.insert(conversations).values({ ...base, id: sessionId }).run()
    queue.accept(sessionId, { clientMessageId, text: 'Confidential', attachments: [], mentions: [], skills: [] }, 'queued')
    assert.deepEqual(await call(receipt), { receivedIn: sessionId, projectId, clientMessageId })
    await assert.rejects(call(receipt, view))
    await assert.rejects(call({ ...receipt, projectId: null }))
    await assert.rejects(call({ ...receipt, id: 'outside' }))
    db.update(conversations).set({ archivedAt: 12 }).where(eq(conversations.id, sessionId)).run()
    await assert.rejects(call(receipt))
  }
  const clientMessageId = randomUUID()
  queue.accept('second', { clientMessageId, text: 'In flight', attachments: [], mentions: [], skills: [] }, 'steering')
  assert.deepEqual(await call({ action: 'receipt', id: 'second', projectId, clientMessageId }),
    { receivedIn: null, projectId, clientMessageId })
  assert.equal(sent.length, 0)
})

test('only the granting account edits live permissions, without replacing the link or accepting a stale dialog', async t => {
  const { call, host, client, link, view, db } = await machineFilesPair(t)
  const grant = host.list('one', null).grants.find(row => row.access?.includes('entries'))!
  const rights = () => client.list('two', null).links.find(row => row.id === link)!
  const restrict: MachineGrantEdit = { writable: false, accessVersion: 0, files: false, access: ['organize', 'terminal', 'entries'] }
  const action = { action: 'list', catalog: true, offset: 0 } as const
  assert.throws(() => host.changeGrant('two', grant.id, restrict))
  const invitation = host.invite('one', 'https://mac.example.ts.net', null, 'pending', true)
  assert.ok(invitation)
  const pending = host.list('one', null).grants.find(row => row.label === 'pending')!
  assert.throws(() => host.changeGrant('one', pending.id, restrict))
  assert.equal(rights().writable, true)
  host.changeGrant('one', grant.id, restrict)
  assert.throws(() => host.changeGrant('one', grant.id, { ...restrict, writable: true }), /access changed/)
  await assert.rejects(call({ ...here, change: { favorite: true } }))
  const blocked = machineReplies.list.parse(await call(action))
  assert.equal(blocked.accessVersion, 1)
  assert.equal(rights().writable, false)
  assert.deepEqual(rights().access, [])
  assert.equal(rights().files, false)
  assert.equal(client.list('two', null).links.find(row => row.id === view)?.files, true)
  host.changeGrant('one', grant.id, { writable: true, accessVersion: 1, files: true, access: ['organize', 'git'] })
  await call(action)
  assert.equal(rights().writable, true)
  assert.equal(rights().files, true)
  assert.deepEqual(rights().access, ['organize', 'git'])
  await call({ ...here, change: { favorite: true } })
  assert.equal(db.select().from(conversationFavorites).get()!.conversationId, here.id)
  assert.equal(host.list('one', null).grants.find(row => row.id === grant.id)?.project, 'project')
})

test('topics stay in the granted project, need organization and compare the prior topic before a move', async t => {
  const { call, connect, db, view, runtime } = await machineFilesPair(t)
  const key = await connect(true, false, ['organize'])
  const project = { action: 'list', projectId, offset: 0 } as const
  const listing = { action: 'topics', projectId, request: { kind: 'list' } } as const
  const create = { ...listing, request: { kind: 'create', name: '  Studio   mobile  ' } } as const
  const move = (previous: string | null, topicId: string | null) =>
    ({ ...here, action: 'organize', change: { kind: 'topic', previous, topicId } }) as const
  await assert.rejects(call(listing, view))
  await assert.rejects(call(create))
  await assert.rejects(call({ ...create, request: { kind: 'create', name: '   ' } }, key))
  db.insert(projects).values({ id: 'outside', ownerId: 'one', name: 'outside', visibility: 'private', workspacePath: '/outside', createdAt: 1 }).run()
  const outside = createTopic(db, runtime.events, 'outside', { name: 'Private' }, { userId: 'one', conversationId: null })
  await assert.rejects(call({ ...create, projectId: 'outside' }, key))
  await assert.rejects(call({ ...listing, projectId: 'outside' }, key))
  const made = machineReplies.topics.parse(await call(create, key)).result
  assert.ok(made.kind === 'created')
  assert.equal(made.topic.name, 'Studio mobile')
  assert.deepEqual(Object.keys(made.topic).sort(), ['color', 'id', 'name'])
  const again = await call({ ...create, request: { kind: 'create', name: 'studio mobile' } }, key)
  assert.equal(machineReplies.topics.parse(again).result.kind, 'duplicate')
  assert.deepEqual(await call(listing, key), { projectId, result: { kind: 'list', topics: [made.topic] } })
  const filed = async (via: typeof key) => machineReplies.list.parse(await call(project, via)).sessions.find(row => row.id === here.id)!.topic
  assert.equal(await filed(key), null)
  await assert.rejects(call(move(null, outside.id), key))
  await assert.rejects(call(move(null, made.topic.id)))
  await assert.rejects(call(move(null, made.topic.id), view))
  assert.equal(machineReplies.organize.parse(await call(move(null, made.topic.id), key)).outcome, 'ok')
  assert.deepEqual(await filed(key), made.topic)
  assert.equal(await filed(view), undefined)
  assert.equal(machineReplies.organize.parse(await call(move(null, null), key)).outcome, 'changed')
  assert.deepEqual(await filed(key), made.topic)
  assert.equal(machineReplies.organize.parse(await call(move(made.topic.id, null), key)).outcome, 'ok')
  assert.equal(await filed(key), null)
  const createAndFile = { ...here, action: 'organize', change: { kind: 'newTopic', name: 'Release', previous: made.topic.id } } as const
  assert.equal(machineReplies.organize.parse(await call(createAndFile, key)).outcome, 'changed')
  assert.deepEqual(await call(listing, key), { projectId, result: { kind: 'list', topics: [made.topic] } })
  const file = (name: string) => call({ ...createAndFile, change: { kind: 'newTopic', name, previous: null } }, key)
  assert.equal(machineReplies.organize.parse(await file('Studio mobile')).outcome, 'duplicate')
  assert.equal(machineReplies.organize.parse(await file('Release')).outcome, 'ok')
  assert.equal((await filed(key))?.name, 'Release')
})

test('organization is an explicit grant, scoped to one project and one observed session revision', async t => {
  const { call, connect, db, view, runtime } = await machineFilesPair(t)
  const key = await connect(true, false, ['organize'])
  const clean = t.mock.method(runtime.sessions, 'dropCheckpoints')
  const row = () => db.select().from(conversations).where(eq(conversations.id, 'session')).get()!
  const archives = { action: 'list', projectId, offset: 0, archived: true } as const
  const rename = { ...here, action: 'organize', change: { kind: 'rename', previous: 'session', title: 'After' } } as const
  const archive = { ...rename, change: { kind: 'archive', previous: 'After', last: row().lastSeq } } as const
  const restore = { ...rename, change: { kind: 'restore' } } as const
  const result = async (command: typeof rename | typeof archive | typeof restore) =>
    machineReplies.organize.parse(await call(command, key)).outcome
  await assert.rejects(call(archives))
  await assert.rejects(call(archives, view))
  await assert.rejects(call(rename))
  await assert.rejects(call(rename, view))
  await assert.rejects(call({ ...rename, projectId: null }, key))
  await assert.rejects(call({ ...rename, change: { ...rename.change, title: '   ' } }, key))
  assert.equal(await result(rename), 'ok')
  assert.equal(row().title, 'After')
  assert.equal(await result(rename), 'changed')
  assert.equal(await result({ ...archive, change: { ...archive.change, last: 22 } } as typeof archive), 'changed')
  db.update(conversations).set({ status: 'running' }).where(eq(conversations.id, 'session')).run()
  assert.equal(await result(archive), 'busy')
  db.update(conversations).set({ status: 'idle', backgroundCount: 1 }).where(eq(conversations.id, 'session')).run()
  assert.equal(await result(archive), 'busy')
  assert.equal(clean.mock.callCount(), 0)
  db.update(conversations).set({ backgroundCount: 0 }).where(eq(conversations.id, 'session')).run()
  assert.equal(await result(archive), 'ok')
  assert.equal(clean.mock.callCount(), 1)
  assert.ok(row().archivedAt)
  const archived = machineReplies.list.parse(await call(archives, key))
  assert.deepEqual(archived.sessions.map(row => row.id), ['session'])
  assert.deepEqual(machineReplies.list.parse(await call({ action: 'list', offset: 0 }, key)).sessions.map(row => row.id), ['second'])
  await assert.rejects(call({ action: 'thread', id: 'session', projectId }, key))
  await assert.rejects(call(restore))
  assert.equal(await result(restore), 'ok')
  assert.equal(row().archivedAt, null)
  await assert.rejects(result(restore))
  assert.equal(clean.mock.callCount(), 1)
})

test('watch only signals changes within its grant, coalesces bursts, drops on revoke and accepts no commands', { timeout: 10_000 }, async t => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  t.after(() => {
    for (const socket of server.clients) socket.terminate()
    server.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const { host, client, link, view, db, runtime, call } = await machineFilesPair(t, async (_, token, _cert, target) =>
    new WebSocket('ws://127.0.0.1:' + address.port, { headers: {
      authorization: AUTH + token,
      [CHANNEL_HEADER]: Buffer.from(JSON.stringify(target)).toString('base64url'),
    } }))
  server.on('connection', (ws, req) => host.acceptChannel(ws, req.headers))
  await assert.rejects(client.connectChannel('one', link, { kind: 'watch' }))
  const open = async (key: string) => {
    const socket = await client.connectChannel('two', key, { kind: 'watch' })
    const frames: string[] = []
    socket.on('message', data => frames.push(data.toString()))
    await once(socket, 'message')
    assert.deepEqual(frames, ['sync'])
    return { socket, frames }
  }
  const viewer = await open(view)
  const owner = await open(link)
  const events = runtime.events
  db.insert(conversations).values({ ...base, id: 'personal', projectId: null }).run()
  events.listsChanged({ reach: 'shared' })
  events.title('personal', 'Confidential')
  events.read('session', 'two')
  await delay(250)
  assert.deepEqual(owner.frames, ['sync'])
  const changed = once(owner.socket, 'message')
  for (let i = 0; i < 10; i++) events.title('session', 'Name ' + i)
  await Promise.all([once(viewer.socket, 'message'), changed])
  assert.deepEqual(owner.frames, ['sync', 'sync'])
  const favorite = once(owner.socket, 'message')
  await call({ ...here, change: { favorite: true } })
  await favorite
  assert.deepEqual(owner.frames, ['sync', 'sync', 'sync'])
  assert.deepEqual(viewer.frames, ['sync', 'sync'])
  const closed = once(viewer.socket, 'close')
  viewer.socket.send('sync')
  await closed
  const removed = once(owner.socket, 'close')
  client.remove('two', 'links', link)
  await removed
  await assert.rejects(call({ action: 'follow' }))
})

test('sharing selected projects follows only that set across access changes and never adds personal or future work', async t => {
  const { db, other, call, client, host, terminals } = await machineFilesPair(t)
  const add = (id: string, ownerId = 'one') => {
    db.insert(projects).values({ id, name: id, ownerId, visibility: 'private', workspacePath: other + '/' + id, createdAt: 1 }).run()
    db.insert(conversations).values({ ...base, projectId: id, id: 'in-' + id }).run()
  }
  add('red')
  add('blue')
  add('private', 'two')
  db.insert(conversations).values({ ...base, id: 'personal', projectId: null }).run()
  const invite = (ids: string[]) => host.invite('one', 'https://studio.example.com', ids, 'Laptop', true, false, false, ['terminal'])
  assert.throws(() => invite([]))
  assert.throws(() => invite(['red', 'red']))
  assert.throws(() => invite(['red', 'private']))
  const { id } = await client.connect('two', invite([projectId, 'red']).code)
  add('future')
  const current = () => client.list('two', null).links.find(link => link.id === id)!
  assert.equal(current().projectCount, 2)
  const grant = host.list('one', null).grants.find(row => row.label === 'Laptop')!
  assert.deepEqual(grant.projectIds, [projectId, 'red'])
  const catalog = async () => machineReplies.list.parse(await call({ action: 'list', catalog: true, offset: 0 }, id))
  const visible = async () => (await catalog()).projects.map(item => item.id)
  const following = async () => machineReplies.follow.parse(await call({ action: 'follow' }, id)).rows.map(item => item.id)
  assert.equal((await catalog()).personal, false)
  assert.deepEqual(await visible(), [projectId, 'red'])
  assert.deepEqual(await following(), ['in-red'])
  await assert.rejects(call({ action: 'thread', id: 'personal', projectId: null }, id))
  await assert.rejects(call({ action: 'thread', id: 'in-blue', projectId: 'blue' }, id))
  await assert.rejects(call({ action: 'draft', projectId: 'blue' }, id))
  const open = async (target: string) => machineReplies.terminal.parse(await call({
    action: 'terminal', projectId: target, sessionId: null, worktreeId: null, request: { kind: 'open' },
  }, id)).result
  await assert.rejects(open('blue'))
  await mkdir(join(other, 'red'))
  assert.equal((await open(projectId)).kind, 'terminals')
  assert.equal((await open('red')).kind, 'terminals')
  const change = (accessVersion: number, projectIds: string[] | null) => host.changeGrant('one', grant.id,
    { accessVersion, projectIds, writable: true, files: false, access: ['terminal'] })
  assert.throws(() => change(0, []))
  assert.throws(() => change(0, ['private']))
  assert.equal(terminals.list(projectId).length, 1)
  change(0, ['blue', projectId])
  assert.equal(terminals.list('red').length, 0)
  assert.equal(terminals.list(projectId).length, 1)
  assert.deepEqual(await visible(), ['blue', projectId])
  assert.deepEqual(await following(), ['in-blue'])
  await assert.rejects(call({ action: 'thread', id: 'in-red', projectId: 'red' }, id))
  db.delete(projects).where(eq(projects.id, 'blue')).run()
  assert.deepEqual(await visible(), [projectId])
  assert.equal((await catalog()).personal, false)
  change(1, [projectId])
  await visible()
  assert.equal(current().project, projectId)
  change(2, null)
  assert.equal((await catalog()).personal, true)
  assert.equal(current().project, null)
  assert.deepEqual(await following(), ['in-future', 'in-red', 'personal'])
  const references = async (projectId: string) => machineReplies.follow.parse(
    await call({ action: 'follow', directory: 'titles', projectId }, id)).rows.map(item => item.id)
  assert.deepEqual(await references('red'), ['in-red'])
  assert.deepEqual(await references('future'), ['in-future'])
  assert.deepEqual(await references('removed'), [])
  change(3, ['red'])
  db.update(projects).set({ archivedAt: 22 }).where(eq(projects.id, 'red')).run()
  await assert.rejects(catalog())
})
