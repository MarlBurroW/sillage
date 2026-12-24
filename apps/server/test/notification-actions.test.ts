import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import { eq } from 'drizzle-orm'
import { conversations, decisions, notificationRecords, openDatabase, projects, runMigrations, scheduledTasks, users } from '@sillage/db'
import { DEFAULT_CLAUDE_CONFIG, type InAppNotification, type NotificationDto, type NotificationRecordRef, type PushPayload, type UpdateStatus, type VersionInfo } from '@sillage/protocol'
import type { Config } from '../src/config.js'
import { DecisionService } from '../src/decisions/service.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerNotificationRoutes } from '../src/http/routes/notifications.js'
import { registerSystemRoutes } from '../src/http/routes/system.js'
import { NotificationActions } from '../src/notifications/actions.js'
import { Notifications } from '../src/notifications/dispatcher.js'
import type { PushService } from '../src/push/push-service.js'
import type { SessionManager } from '../src/sessions/session-manager.js'
import { UpdateNotices } from '../src/update/notices.js'
import type { ReleaseChecker } from '../src/update/release-checker.js'

async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-notification-actions-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  for (const [id, isAdmin] of [['owner', true], ['other', false]] as const) {
    db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', isAdmin, createdAt: 1 }).run()
  }
  db.insert(projects).values({ id: 'project', name: 'Nimbus', workspacePath: dir, ownerId: 'owner', visibility: 'shared', createdAt: 1 }).run()
  const now = Date.now()
  const task = (id: string, userId: string) => db.insert(scheduledTasks).values({
    id, projectId: 'project', userId, name: `Veille ${id}`, agent: 'claude', config: JSON.stringify(DEFAULT_CLAUDE_CONFIG), prompt: 'p',
    cadence: JSON.stringify({ kind: 'interval', minutes: 60 }), executionMode: 'fresh', overlapPolicy: 'skip', maxDurationMinutes: 30,
    enabled: true, decisionsEnabled: true, createdAt: now, updatedAt: now,
  }).run()
  task('nightly', 'owner')
  task('theirs', 'other')
  db.insert(conversations).values({ id: 'run', projectId: 'project', userId: 'owner', title: 'Run', agent: 'claude', config: '{}', status: 'idle', scheduleId: 'nightly', createdAt: now, updatedAt: now }).run()

  const pushed: PushPayload[] = []
  const push = { notify: async (_userId: string, payload: PushPayload) => { pushed.push(payload); return [] } } as unknown as PushService
  const toasts: Array<{ notification: InAppNotification; record?: NotificationRecordRef }> = []
  const notifications = new Notifications(db, push, {
    presence: {
      visibleEndpoints: () => new Set(),
      watchesVisibly: () => false,
      toast: (_userId, notification, record) => { toasts.push({ notification, record }) },
      decisionsChanged: () => {},
    },
  })
  const sent: string[] = []
  const sessions = { sendMessage: async (_to: string, _id: string, text: string) => { sent.push(text) } } as unknown as SessionManager
  const decisionService = new DecisionService({ db, config: {} as Config }, sessions, notifications)
  const reruns: string[] = []
  const tasks = { runNow: async (taskId: string) => { reruns.push(taskId); return {} as never } }
  const app = Fastify()
  app.addHook('preHandler', async (request) => {
    request.user = db.select().from(users).where(eq(users.id, String(request.headers['x-user'] ?? 'owner'))).get()
  })
  registerErrorHandler(app)
  registerNotificationRoutes(app, { db, config: {} as Config }, notifications, new NotificationActions({ db, config: {} as Config }, notifications, decisionService, tasks))
  t.after(() => app.close())
  const press = (id: string, actionId: string, user = 'owner') => app.inject({ method: 'POST', url: `/api/notifications/${id}/actions/${actionId}`, headers: { 'x-user': user } })
  const records = () => db.select().from(notificationRecords).all()
  return { db, app, notifications, decisionService, pushed, toasts, sent, reruns, press, records }
}

const failure = (taskId: string) => ({
  kind: 'scheduleFailed' as const,
  source: { type: 'schedule' as const, id: taskId },
  projectId: 'project',
  actions: [{ id: 'retry', kind: 'run' as const, label: 'retry' as const, operation: { type: 'schedule.rerun' as const, taskId } }],
  push: { title: 'Failing', body: 'Veille', url: `/p/project/schedules/${taskId}`, tag: `schedule-${taskId}`, kind: 'scheduleFailed' as const },
  toast: { kind: 'scheduleFailed' as const, taskId, projectId: 'project', taskName: 'Veille', error: 'boom' },
})

test('notification buttons: a decision answers from its notification, once, wherever it was pressed', async (t) => {
  const { db, decisionService, pushed, toasts, sent, press, records } = await harness(t)
  const requester = db.select().from(conversations).where(eq(conversations.id, 'run')).get()!
  await decisionService.request(requester, { question: 'Publish?', options: ['Yes', 'No', 'Later'] })
  const [record] = records()
  const actions = JSON.parse(record!.actions) as NotificationDto['actions']
  assert.deepEqual(actions.map((action) => action.kind === 'reply' ? action.option : null), ['Yes', 'No', 'Later'])

  // The toast and the push carry the record their buttons act on; a push shows at most two.
  assert.deepEqual(toasts[0]!.record, { id: record!.id, actions, attachments: [] })
  assert.equal(pushed[0]!.notificationId, record!.id)
  assert.deepEqual(pushed[0]!.actions, [{ id: 'option-0', text: 'Yes' }, { id: 'option-1', text: 'No' }])

  assert.equal((await press(record!.id, 'option-1', 'other')).statusCode, 404, 'Another account’s notification does not exist for it')
  assert.equal((await press(record!.id, 'nope')).statusCode, 404)
  const answered = await press(record!.id, 'option-1')
  assert.equal(answered.statusCode, 200, answered.body)
  const dto = answered.json() as NotificationDto
  assert.deepEqual([dto.actionResult?.actionId, dto.actionResult?.outcome], ['option-1', 'done'])
  assert.notEqual(dto.readAt, null, 'Acting on a notification reads it')
  assert.notEqual(dto.resolvedAt, null, 'The decision closed, so its notification settled')
  const decision = db.select().from(decisions).get()!
  assert.deepEqual([decision.status, decision.answerOption], ['answered', 'No'])
  assert.equal(sent.length, 1, 'The agent got its answer')

  const again = (await press(record!.id, 'option-0')).json() as NotificationDto
  assert.equal(again.actionResult?.actionId, 'option-1', 'A second press, here or on another device, reads the first one’s result')
  assert.equal(db.select().from(decisions).get()!.answerOption, 'No')
  assert.equal(sent.length, 1)
})

test('notification buttons: a decision settled elsewhere says so instead of failing', async (t) => {
  const { db, decisionService, press, records } = await harness(t)
  const requester = db.select().from(conversations).where(eq(conversations.id, 'run')).get()!
  await decisionService.request(requester, { question: 'Publish?', options: ['Yes', 'No'] })
  const [record] = records()
  await decisionService.answer('owner', record!.sourceId, { option: 'Yes', text: '' })
  const late = (await press(record!.id, 'option-1')).json() as NotificationDto
  assert.equal(late.actionResult?.outcome, 'already')
  assert.equal(db.select().from(decisions).get()!.answerOption, 'Yes', 'The first answer stands')
})

test('notification buttons: running a task again goes through the task’s own rule', async (t) => {
  const { notifications, reruns, press, records } = await harness(t)
  await notifications.dispatch('owner', failure('nightly'))
  // A record pointing at someone else's task: the button opens no wider door than the task's route.
  await notifications.dispatch('other', failure('nightly'))
  const mine = records().find((row) => row.userId === 'owner')!
  const theirs = records().find((row) => row.userId === 'other')!

  const refused = await press(theirs.id, 'retry', 'other')
  assert.equal(refused.statusCode, 403, refused.body)
  assert.deepEqual(reruns, [])
  assert.equal(records().find((row) => row.id === theirs.id)!.actionResult, null, 'A refused press leaves the buttons')

  const ran = await press(mine.id, 'retry')
  assert.equal(ran.statusCode, 200, ran.body)
  assert.deepEqual(reruns, ['nightly'])
  assert.equal((ran.json() as NotificationDto).actionResult?.outcome, 'done')
  assert.equal((ran.json() as NotificationDto).resolvedAt, null, 'Running again is not succeeding: the warning stays until a run does')

  await notifications.dispatch('owner', failure('nightly'))
  const second = records().filter((row) => row.userId === 'owner').find((row) => row.id !== mine.id)!
  notifications.resolve({ type: 'schedule', id: 'nightly' })
  assert.equal((await press(second.id, 'retry')).statusCode, 409, 'The task succeeded since: nothing left to run for')
  assert.deepEqual(reruns, ['nightly'])
})

test('notification buttons: a page button opens on the client, never on the server', async (t) => {
  const { notifications, press, records } = await harness(t)
  await notifications.dispatch('owner', {
    kind: 'update', source: { type: 'system', id: 'update' },
    actions: [{ id: 'update', kind: 'open', label: 'update', to: '/settings/a-propos?update=1' }],
    push: { title: 'Update', body: 'b', url: '/settings/a-propos', tag: 'sillage-update', kind: 'update', version: '9.9.9' },
    toast: { kind: 'update', version: '9.9.9' },
  })
  assert.equal((await press(records()[0]!.id, 'update')).statusCode, 400)
})

test('update notices: administrators hear of each release once, and the notice settles once installed', async (t) => {
  const { db, pushed, records } = await harness(t)
  let info: VersionInfo = { version: '1.0.0', channel: 'installer', latest: '1.1.0', updateAvailable: true, releases: [], checkedAt: null, checkError: null }
  const checker = { getVersionInfo: async () => info } as Pick<ReleaseChecker, 'getVersionInfo'>
  const notifications = new Notifications(db, { notify: async (_user: string, payload: PushPayload) => { pushed.push(payload); return [] } } as unknown as PushService)
  const installer = new UpdateNotices(db, checker, notifications, 'installer')

  await installer.check()
  assert.deepEqual(records().map((row) => [row.userId, row.kind]), [['owner', 'update']], 'Administrators only')
  assert.deepEqual(JSON.parse(records()[0]!.actions), [{ id: 'update', kind: 'open', label: 'update', to: '/settings/a-propos?update=1' }])
  assert.equal(JSON.parse(records()[0]!.data!).version, '1.1.0')
  await installer.check()
  await new UpdateNotices(db, checker, notifications, 'installer').check()
  assert.equal(pushed.length, 1, 'Once per version, restarts included')

  info = { ...info, latest: '1.2.0' }
  await installer.check()
  assert.equal(records().length, 1, 'Unread, the notice is updated in place')
  assert.equal(JSON.parse(records()[0]!.data!).version, '1.2.0')
  assert.equal(pushed.length, 2)

  info = { ...info, version: '1.2.0', updateAvailable: false }
  await installer.check()
  assert.notEqual(records()[0]!.resolvedAt, null, 'Installed: the notice settles')

  // Docker updates by pulling an image: About tells how, with no button to press.
  db.delete(notificationRecords).run()
  info = { ...info, version: '1.2.0', latest: '1.3.0', updateAvailable: true }
  await new UpdateNotices(db, checker, notifications, 'docker').check()
  assert.deepEqual(JSON.parse(records()[0]!.actions), [])

  // Unknown latest version (GitHub unreachable since startup): nothing said, nothing settled.
  info = { ...info, latest: null, updateAvailable: false }
  await installer.check()
  assert.equal(records()[0]!.resolvedAt, null)
})

test('update status counts the sessions an update would interrupt', async (t) => {
  const { db } = await harness(t)
  const now = Date.now()
  const conversation = (id: string, extra: Partial<typeof conversations.$inferInsert>) =>
    db.insert(conversations).values({ id, projectId: 'project', userId: 'other', title: id, agent: 'claude', config: '{}', status: 'idle', createdAt: now, updatedAt: now, ...extra }).run()
  conversation('running', { status: 'running' })
  conversation('waiting', { status: 'awaiting_input' })
  conversation('background', { backgroundCount: 1 })
  conversation('quiet', {})
  const app = Fastify()
  app.addHook('preHandler', async (request) => { request.user = db.select().from(users).where(eq(users.id, 'owner')).get() })
  registerErrorHandler(app)
  registerSystemRoutes(app, { db, config: {} as Config }, { getVersionInfo: async () => { throw new Error('unused') } } as unknown as ReleaseChecker)
  t.after(() => app.close())
  const status = (await app.inject({ url: '/api/system/update/status' })).json() as UpdateStatus
  assert.equal(status.workingSessions, 3, 'Running, waiting and background work all stop with a restart; the run fixture is idle')
})
