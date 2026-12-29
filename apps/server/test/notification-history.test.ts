import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import { eq } from 'drizzle-orm'
import { conversations, notificationRecords, openDatabase, projects, runMigrations, scheduledTasks, userSettings, users } from '@sillage/db'
import { NOTIFICATION_INBOX_SIZE, NOTIFICATION_RETENTION_DAYS, NOTIFICATIONS_PATH, type NotificationDetailDto, type NotificationDto, type NotificationPageDto, type NotificationSendersDto, type PushPayload } from '@sillage/protocol'
import type { Config } from '../src/config.js'
import { DecisionService } from '../src/decisions/service.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerNotificationRoutes } from '../src/http/routes/notifications.js'
import { NotificationActions } from '../src/notifications/actions.js'
import { Notifications, type OutgoingNotification } from '../src/notifications/dispatcher.js'
import type { PushService } from '../src/push/push-service.js'
import type { SessionManager } from '../src/sessions/session-manager.js'

async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-notification-history-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  for (const id of ['owner', 'other']) db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'project', name: 'Nimbus', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()

  const pushed: PushPayload[] = []
  const push = { notify: async (_userId: string, payload: PushPayload) => { pushed.push(payload); return [] } } as unknown as PushService
  const changed: string[] = []
  let watching = false
  const notifications = new Notifications(db, push, {
    presence: {
      visibleEndpoints: () => new Set(),
      watchesVisibly: () => watching,
      toast: () => {},
      decisionsChanged: () => {},
      notificationsChanged: (userId) => { changed.push(userId) },
    },
  })
  const watch = (value: boolean) => { watching = value }
  const rows = () => db.select().from(notificationRecords).all()
  return { db, notifications, pushed, changed, watch, rows }
}

const request = (conversationId: string, detail: string): OutgoingNotification => ({
  kind: 'cliRequest',
  conversationId,
  source: { type: 'conversation', id: conversationId },
  projectId: 'project',
  push: { title: 'Approval', body: 'Session', url: `/p/project/c/${conversationId}`, tag: conversationId, kind: 'permission' },
  toast: { kind: 'cliRequest', request: 'permission', conversationId, projectId: 'project', conversationTitle: 'Session', detail },
})

const failure = (taskId: string): OutgoingNotification => ({
  kind: 'scheduleFailed',
  source: { type: 'schedule', id: taskId },
  projectId: 'project',
  push: { title: 'A scheduled task is failing', body: 'Nightly', url: `/p/project/schedules/${taskId}`, tag: `schedule-${taskId}`, kind: 'scheduleFailed' },
  toast: { kind: 'scheduleFailed', taskId, projectId: 'project', taskName: 'Nightly', error: 'boom' },
})

test('notification history: kept whatever the switches, never when watched, never for turn completions', async (t) => {
  const { db, notifications, pushed, changed, watch, rows } = await harness(t)

  await notifications.dispatch('owner', request('c1', 'Bash : npm test'))
  assert.equal(rows().length, 1)
  assert.equal(pushed.length, 1)
  assert.deepEqual(changed, ['owner'], 'Open tabs reread the history')
  const [kept] = rows()
  assert.equal(kept!.projectId, 'project')
  assert.equal(JSON.parse(kept!.data!).detail, 'Bash : npm test', 'The toast facts are kept for text in the reader’s language')

  watch(true)
  await notifications.dispatch('owner', request('c2', 'Bash : ls'))
  assert.equal(rows().length, 1, 'Nobody was told anything, so there is nothing to keep')
  watch(false)

  await notifications.dispatch('owner', {
    kind: 'turnCompleted', conversationId: 'c3', source: null,
    push: { title: 'Done', body: 'Session', url: '/c/c3', tag: 'c3', kind: 'turnCompleted' },
  })
  assert.equal(rows().length, 1, 'Activity’s unread section already shows finished turns')
  assert.equal(pushed.length, 2, 'Not kept, still pushed')

  db.insert(userSettings).values({ userId: 'owner', data: JSON.stringify({ notifications: { decision: true, cliRequest: true, turnCompleted: true, scheduleFailed: false } }) }).run()
  await notifications.dispatch('owner', failure('task'))
  assert.equal(pushed.length, 2, 'Turned off: no push')
  assert.equal(rows().length, 2, 'Switches decide what interrupts, not what is kept')
})

test('notification history: repeats merge until read or resolved, then start a new entry', async (t) => {
  const { notifications, rows } = await harness(t)

  await notifications.dispatch('owner', request('c1', 'Bash : npm test'))
  await notifications.dispatch('owner', request('c1', 'Edit : README.md'))
  assert.equal(rows().length, 1, 'A second request in the same session updates the open row')
  assert.equal(JSON.parse(rows()[0]!.data!).detail, 'Edit : README.md')

  notifications.markRead('owner', { ids: [rows()[0]!.id] })
  await notifications.dispatch('owner', request('c1', 'Bash : git push'))
  assert.equal(rows().length, 2, 'Once read, the next occurrence is a new episode')

  notifications.resolve({ type: 'conversation', id: 'c1' }, 'cliRequest')
  await notifications.dispatch('owner', request('c1', 'Bash : rm -rf dist'))
  assert.equal(rows().length, 3, 'Once resolved, too')

  await notifications.dispatch('other', request('c1', 'Bash : npm test'))
  assert.equal(rows().length, 4, 'Each account keeps its own rows')
})

/** A task's message, as a check script sends one per run: its tag names the run. */
const notice = (taskId: string, run: string, body = 'La revue Google est passée.', markdown?: string): OutgoingNotification => ({
  kind: 'notice',
  source: { type: 'schedule', id: taskId },
  projectId: 'project',
  ...(markdown ? { markdown } : {}),
  push: { title: 'Fiche validée', body, url: NOTIFICATIONS_PATH, tag: `notice-check-${run}`, kind: 'notice' },
  toast: { kind: 'notice', title: 'Fiche validée', body, conversationId: null, taskId, projectId: 'project', projectName: 'Nimbus', sourceLabel: 'Veille', sourceKind: 'schedule' },
})

test('notification history: the same message sent again counts on its unread row', async (t) => {
  const { notifications, pushed, rows } = await harness(t)
  for (const run of ['r1', 'r2', 'r3']) await notifications.dispatch('owner', notice('watch', run))
  assert.equal(rows().length, 1, 'Three runs saying the same thing: one row')
  const [row] = rows()
  assert.equal(row!.repeatCount, 3)
  assert.equal(row!.tag, 'notice-check-r1', 'The row keeps its tag')
  assert.deepEqual(pushed.map((payload) => [payload.tag, payload.url]), Array(3).fill(['notice-check-r1', `/notifications/${row!.id}`]),
    'Each push carries the row’s tag: a device replaces what it shows instead of stacking copies')
  assert.equal(notifications.inbox('owner').length, 1)

  await notifications.dispatch('owner', notice('watch', 'r4', 'La revue a échoué.'))
  assert.equal(rows().length, 2, 'Another text is another message')
  await notifications.dispatch('owner', notice('watch', 'r5', 'La revue Google est passée.', 'Rapport du jour'))
  assert.equal(rows().length, 3, 'So are other details: today’s report never swallows yesterday’s')
  await notifications.dispatch('owner', notice('other-task', 'r6'))
  assert.equal(rows().length, 4, 'And the same words from another task')

  notifications.markRead('owner', { all: true })
  await notifications.dispatch('owner', notice('watch', 'r7'))
  assert.equal(rows().length, 5, 'Once read, the next one starts a new episode')

  // The same news under its tag counts too: a task failing again while its warning is unread.
  for (let index = 0; index < 3; index++) await notifications.dispatch('owner', failure('nightly'))
  assert.equal(rows().find((entry) => entry.kind === 'scheduleFailed')!.repeatCount, 3)
  assert.equal(notifications.list('owner', null).notifications.find((entry) => entry.kind === 'scheduleFailed')!.repeatCount, 3)
})

test('notification history: sources settle their notifications, and the list keeps only messages', async (t) => {
  const { notifications, changed, rows } = await harness(t)

  await notifications.dispatch('owner', request('c1', 'Bash : npm test'))
  await notifications.dispatch('owner', {
    kind: 'usageLimit', conversationId: 'c1', source: { type: 'conversation', id: 'c1' }, projectId: 'project',
    push: { title: 'Limit', body: 'Session', url: '/p/project/c/c1', tag: 'usage-limit-c1', kind: 'usageLimit' },
    toast: { kind: 'usageLimit', conversationId: 'c1', projectId: 'project', conversationTitle: 'Session', resetsAt: null, resumeAt: null, reason: null },
  })
  await notifications.dispatch('owner', failure('task'))
  await notifications.dispatch('owner', {
    kind: 'storage', source: { type: 'system', id: 'storage-disk' },
    push: { title: 'Disk almost full', body: 'Review Settings › Storage in Sillage.', url: '/settings/stockage', tag: 'storage-disk', kind: 'storage' },
    toast: { kind: 'storage', reason: 'disk', bytes: 1024 },
  })

  const state = () => Object.fromEntries(rows().map((row) => [row.kind, row.resolvedAt !== null]))
  const kinds = (entries: NotificationDto[]) => entries.map((entry) => entry.kind).sort()
  assert.deepEqual(kinds(notifications.inbox('owner')), ['scheduleFailed', 'storage', 'usageLimit'],
    'A request is a question, answered from Activity; a usage limit is a message, though about a session')
  assert.deepEqual(kinds(notifications.list('owner', null).notifications), ['scheduleFailed', 'storage', 'usageLimit'], 'The list holds messages only')

  changed.length = 0
  notifications.conversationStatus('c1', 'awaiting_input')
  assert.deepEqual(state(), { cliRequest: false, usageLimit: false, scheduleFailed: false, storage: false }, 'Still waiting: nothing settles')
  assert.deepEqual(changed, [], 'Nothing changed, nobody rereads')

  notifications.conversationStatus('c1', 'idle')
  assert.equal(state().cliRequest, true, 'No longer waiting: the request was answered somewhere')
  assert.equal(state().usageLimit, false, 'A limit settles only when a turn runs again')
  notifications.conversationStatus('c1', 'running')
  assert.equal(state().usageLimit, true)
  assert.deepEqual(changed, ['owner', 'owner'])

  assert.deepEqual(kinds(notifications.inbox('owner')), ['scheduleFailed', 'storage'], 'The session runs again: its limit no longer counts as unread')
  notifications.resolve({ type: 'schedule', id: 'task' })
  assert.deepEqual(kinds(notifications.inbox('owner')), ['storage'], 'Resolved: no longer unread')
  notifications.markRead('owner', { ids: [notifications.inbox('owner')[0]!.id] })
  assert.deepEqual(notifications.inbox('owner'), [], 'Read')
  assert.equal(notifications.list('owner', null).notifications.length, 3, 'Messages stay in the list, read or settled')
  assert.equal(rows().length, 4, 'The request is kept too: its toast and its buttons point at it')
})

test('notification routes: each account reads, pages and marks only its own', async (t) => {
  const { db, notifications } = await harness(t)
  const app = Fastify()
  app.addHook('preHandler', async (request) => {
    request.user = db.select().from(users).where(eq(users.id, String(request.headers['x-user'] ?? 'owner'))).get()
  })
  registerErrorHandler(app)
  registerNotificationRoutes(app, { db, config: {} as Config }, notifications, new NotificationActions({ db, config: {} as Config }, notifications, { answer: async () => { throw new Error('unused') } }, { runNow: async () => { throw new Error('unused') } }))
  t.after(() => app.close())

  for (let index = 0; index < 55; index++) await notifications.dispatch('owner', failure(`task-${index}`))
  await notifications.dispatch('other', failure('theirs'))

  const first = (await app.inject({ url: '/api/notifications' })).json() as NotificationPageDto
  assert.equal(first.notifications.length, 50)
  assert.ok(first.nextCursor)
  const second = (await app.inject({ url: `/api/notifications?cursor=${encodeURIComponent(first.nextCursor)}` })).json() as NotificationPageDto
  assert.equal(second.notifications.length, 5)
  assert.equal(second.nextCursor, null)
  const ids = new Set([...first.notifications, ...second.notifications].map((entry) => entry.id))
  assert.equal(ids.size, 55, 'Pages neither repeat nor skip')

  const theirs = (await app.inject({ url: '/api/notifications', headers: { 'x-user': 'other' } })).json() as NotificationPageDto
  assert.equal(theirs.notifications.length, 1)
  const theirId = theirs.notifications[0]!.id

  assert.equal((await app.inject({ method: 'POST', url: '/api/notifications/read', payload: { ids: [theirId] } })).statusCode, 204)
  assert.equal(db.select().from(notificationRecords).where(eq(notificationRecords.id, theirId)).get()!.readAt, null, 'Another account’s IDs are ignored')
  assert.equal((await app.inject({ method: 'POST', url: '/api/notifications/read', payload: {} })).statusCode, 400)

  const inbox = () => (app.inject({ url: '/api/notifications/inbox' })).then((response) => (response.json() as { notifications: NotificationDto[] }).notifications)
  assert.equal((await inbox()).length, NOTIFICATION_INBOX_SIZE, 'The rail counts up to a cap, the list holds the rest')
  await app.inject({ method: 'POST', url: '/api/notifications/read', payload: { all: true } })
  assert.equal((await inbox()).length, 0)
  const after = (await app.inject({ url: '/api/notifications', headers: { 'x-user': 'other' } })).json() as NotificationPageDto
  assert.equal(after.notifications[0]!.readAt, null, 'Marking all read stays within the account')
})

test('notification routes: each account deletes its own messages, by ID, by source or once read, and never questions', async (t) => {
  const { db, notifications, rows } = await harness(t)
  const app = Fastify()
  app.addHook('preHandler', async (request) => {
    request.user = db.select().from(users).where(eq(users.id, String(request.headers['x-user'] ?? 'owner'))).get()
  })
  registerErrorHandler(app)
  registerNotificationRoutes(app, { db, config: {} as Config }, notifications, new NotificationActions({ db, config: {} as Config }, notifications, { answer: async () => { throw new Error('unused') } }, { runNow: async () => { throw new Error('unused') } }))
  t.after(() => app.close())

  await notifications.dispatch('owner', failure('a'))
  await notifications.dispatch('owner', failure('b'))
  await notifications.dispatch('owner', notice('b', 'r1'))
  await notifications.dispatch('owner', {
    kind: 'storage', source: { type: 'system', id: 'storage-disk' },
    push: { title: 'Disk almost full', body: 'Review Settings › Storage in Sillage.', url: '/settings/stockage', tag: 'storage-disk', kind: 'storage' },
    toast: { kind: 'storage', reason: 'disk', bytes: 1024 },
  })
  await notifications.dispatch('owner', request('c1', 'Bash : npm test'))
  await notifications.dispatch('other', failure('a'))
  const idOf = (userId: string, kind: string, sourceId: string) => rows().find((row) => row.userId === userId && row.kind === kind && row.sourceId === sourceId)!.id
  const remove = async (payload: unknown, user = 'owner') => {
    const response = await app.inject({ method: 'POST', url: '/api/notifications/delete', payload: payload as object, headers: { 'x-user': user } })
    return { status: response.statusCode, deleted: response.statusCode === 200 ? (response.json() as { deleted: number }).deleted : null }
  }

  // A message's page says how many its source sent: what deleting them all would remove.
  const detail = (await app.inject({ url: `/api/notifications/${idOf('owner', 'scheduleFailed', 'b')}` })).json() as NotificationDetailDto
  assert.equal(detail.sameSource, 2)

  assert.deepEqual(await remove({ ids: [idOf('owner', 'scheduleFailed', 'a'), idOf('other', 'scheduleFailed', 'a'), idOf('owner', 'cliRequest', 'c1')] }), { status: 200, deleted: 1 },
    'Only the account’s own messages: another account’s ID and a question are ignored')
  assert.deepEqual(await remove({ source: { type: 'schedule', id: 'b' } }), { status: 200, deleted: 2 }, 'Everything a task sent')
  assert.deepEqual(await remove({ read: true }), { status: 200, deleted: 0 }, 'Nothing read yet')
  notifications.markRead('owner', { ids: [idOf('owner', 'storage', 'storage-disk')] })
  assert.deepEqual(await remove({ read: true }), { status: 200, deleted: 1 }, 'Read ones go')
  assert.deepEqual(rows().map((row) => [row.userId, row.kind]).sort(), [['other', 'scheduleFailed'], ['owner', 'cliRequest']],
    'The question waits in Activity; the other account keeps its own')
  assert.equal((await remove({})).status, 400)
  assert.equal((await remove({ source: { type: 'nowhere', id: 'x' } })).status, 400)
})

test('notification routes: who sends, and a list, a reading and a deletion of one sender', async (t) => {
  const { db, notifications } = await harness(t)
  const app = Fastify()
  app.addHook('preHandler', async (request) => {
    request.user = db.select().from(users).where(eq(users.id, String(request.headers['x-user'] ?? 'owner'))).get()
  })
  registerErrorHandler(app)
  registerNotificationRoutes(app, { db, config: {} as Config }, notifications, new NotificationActions({ db, config: {} as Config }, notifications, { answer: async () => { throw new Error('unused') } }, { runNow: async () => { throw new Error('unused') } }))
  t.after(() => app.close())

  const site = (id: string, state: 'signed_out' | 'challenge'): OutgoingNotification => ({
    kind: 'browserSite', source: { type: 'system', id: `browser-site:${id}` },
    push: { title: 'Signed out', body: id, url: '/browser-profiles/p1', tag: `site-${id}`, kind: 'browserSite' },
    toast: { kind: 'browserSite', profileId: 'p1', profileName: 'Work', domain: id, state },
  })
  const bell = (id: string): OutgoingNotification => ({
    kind: 'terminal', source: { type: 'system', id: `terminal:${id}` }, projectId: 'project',
    push: { title: 'Bell', body: id, url: '/p/project', tag: `terminal-${id}`, kind: 'terminal' },
    toast: { kind: 'terminal', projectId: 'project', projectName: 'Nimbus', terminalId: id, terminalTitle: id },
  })
  const update: OutgoingNotification = {
    kind: 'update', source: { type: 'system', id: 'update' },
    push: { title: 'Update', body: '1.0', url: '/settings/a-propos', tag: 'update', kind: 'update' },
    toast: { kind: 'update', version: '1.0' },
  }
  for (const [index, sent] of [failure('a'), notice('a', 'r1'), notice('b', 'r2'), site('one.test', 'signed_out'), site('two.test', 'challenge'), bell('t1'), bell('t2'), update, request('c1', 'Bash : npm test')].entries()) {
    t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 + index * 1000 })
    await notifications.dispatch('owner', sent)
    t.mock.timers.reset()
  }
  await notifications.dispatch('other', failure('a'))

  const get = async <T>(url: string, user = 'owner') => (await app.inject({ url, headers: { 'x-user': user } })).json() as T
  const senders = async (user?: string) => (await get<NotificationSendersDto>('/api/notifications/senders', user)).senders
  const list = async (query: string) => (await get<NotificationPageDto>(`/api/notifications?${query}`)).notifications.map((entry) => entry.source.id).sort()
  const post = async (path: string, payload: object) => (await app.inject({ method: 'POST', url: `/api/notifications/${path}`, payload })).statusCode

  assert.deepEqual((await senders()).map(({ key, total, unread, read, muted }) => [key, total, unread, read, muted]), [
    ['sillage', 1, 1, 0, false],
    ['terminals:project', 2, 2, 0, false],
    ['profile:p1', 2, 2, 0, false],
    ['schedule:b', 1, 1, 0, false],
    ['schedule:a', 2, 2, 0, false],
  ], 'Latest first, sites under their profile, terminals under their project, and no question')
  const [first] = (await senders()).filter((sender) => sender.key === 'schedule:a')
  assert.equal(first!.latest.kind, 'notice', 'Named by its latest message')
  assert.deepEqual((await senders('other')).map((sender) => [sender.key, sender.total]), [['schedule:a', 1]], 'Each account has its own')

  assert.deepEqual(await list('sender=schedule:a'), ['a', 'a'])
  assert.deepEqual(await list('sender=profile:p1'), ['browser-site:one.test', 'browser-site:two.test'])
  assert.deepEqual(await list('filter=messages'), ['a', 'b'])
  assert.deepEqual(await list('sender=schedule:a&filter=alerts'), ['a'])
  assert.deepEqual(await list('sender=nobody'), [])
  assert.deepEqual((await get<NotificationPageDto>('/api/notifications?filter=messages')).notifications.map((entry) => entry.sender), ['schedule:b', 'schedule:a'], 'A message says who it belongs to')
  assert.equal((await app.inject({ url: '/api/notifications?filter=nothing' })).statusCode, 400)

  notifications.setMute('owner', { type: 'schedule', id: 'b' }, true)
  const silent = (await senders()).find((sender) => sender.key === 'schedule:b')!
  assert.deepEqual([silent.total, silent.unread, silent.read, silent.muted], [1, 0, 0, true], 'A silenced sender counts nothing to read, and its message was not read')
  assert.ok(!(await list('filter=unread')).includes('b'), 'As in the rail')

  assert.equal(await post('read', { sender: 'profile:p1' }), 204)
  assert.deepEqual(await list('filter=unread'), ['a', 'a', 'terminal:t1', 'terminal:t2', 'update'])
  assert.equal((await senders()).find((sender) => sender.key === 'profile:p1')!.read, 2)
  notifications.markRead('owner', { all: true })
  assert.equal(await post('delete', { read: true, sender: 'profile:p1' }), 200)
  assert.deepEqual((await senders()).map((sender) => sender.key), ['sillage', 'terminals:project', 'schedule:b', 'schedule:a'], 'The read ones of one sender only')
  assert.equal(await post('delete', { sender: 'schedule:a' }), 200)
  assert.deepEqual((await senders()).map((sender) => sender.key), ['sillage', 'terminals:project', 'schedule:b'])
  assert.equal((await senders('other')).length, 1, 'Never another account’s')
})

test('notification history: purged after the retention period, and with its project', async (t) => {
  const { db, notifications, rows } = await harness(t)
  await notifications.dispatch('owner', failure('old'))
  await notifications.dispatch('owner', failure('recent'))
  const old = Date.now() - (NOTIFICATION_RETENTION_DAYS + 1) * 86_400_000
  db.update(notificationRecords).set({ updatedAt: old }).where(eq(notificationRecords.sourceId, 'old')).run()
  assert.equal(notifications.purge(), 1)
  assert.deepEqual(rows().map((row) => row.sourceId), ['recent'])

  db.delete(projects).where(eq(projects.id, 'project')).run()
  assert.equal(rows().length, 0, 'The project’s sessions, decisions and tasks are gone: so are their notifications')
})

test('notification history: a decision’s notification resolves when the decision closes', async (t) => {
  const { db, notifications, rows } = await harness(t)
  const now = Date.now()
  db.insert(scheduledTasks).values({
    id: 'task', projectId: 'project', userId: 'owner', name: 'Veille', agent: 'claude', config: '{}', prompt: 'p',
    cadence: JSON.stringify({ kind: 'interval', minutes: 60 }), executionMode: 'fresh', overlapPolicy: 'skip', maxDurationMinutes: 30,
    enabled: true, decisionsEnabled: true, createdAt: now, updatedAt: now,
  }).run()
  db.insert(conversations).values({ id: 'run', projectId: 'project', userId: 'owner', title: 'Run', agent: 'claude', config: '{}', status: 'idle', scheduleId: 'task', createdAt: now, updatedAt: now }).run()
  const sessions = { sendMessage: async () => {} } as unknown as SessionManager
  const service = new DecisionService({ db, config: {} as Config }, sessions, notifications)

  await service.request(db.select().from(conversations).where(eq(conversations.id, 'run')).get()!, { question: 'Publish?', options: ['Yes', 'No'] })
  assert.equal(rows().length, 1)
  assert.deepEqual([rows()[0]!.sourceType, rows()[0]!.resolvedAt], ['decision', null])
  assert.deepEqual(notifications.inbox('owner'), [], 'The decision has its own row in Activity')
  assert.deepEqual(notifications.list('owner', null).notifications, [], 'A question, not a message: out of the list too')

  await service.answer('owner', rows()[0]!.sourceId, { option: 'Yes', text: '' })
  assert.notEqual(rows()[0]!.resolvedAt, null)
})
