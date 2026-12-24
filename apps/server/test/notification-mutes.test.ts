import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import { eq } from 'drizzle-orm'
import { notificationMutes, notificationRecords, openDatabase, projects, runMigrations, scheduledTasks, users } from '@sillage/db'
import { DEFAULT_CLAUDE_CONFIG, DEFAULT_NOTIFICATION_PREFS, type NotificationMutesDto, type PushPayload } from '@sillage/protocol'
import type { Config } from '../src/config.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerNotificationRoutes } from '../src/http/routes/notifications.js'
import { NotificationActions } from '../src/notifications/actions.js'
import { Notifications, type OutgoingNotification } from '../src/notifications/dispatcher.js'
import type { PushService } from '../src/push/push-service.js'
import { deleteScheduledTask } from '../src/scheduler/tasks.js'
import { readUserSettings, writeNotificationPrefs, writeToastPrefs } from '../src/settings/user-settings.js'
import { AppEvents } from '../src/events/app-events.js'

async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-notification-mutes-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  for (const id of ['owner', 'member', 'stranger']) db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'shared', name: 'Shared', workspacePath: dir, ownerId: 'owner', visibility: 'shared', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'private', name: 'Private', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  const now = Date.now()
  const task = (id: string, projectId: string) => db.insert(scheduledTasks).values({
    id, projectId, userId: 'owner', name: `Task ${id}`, agent: 'claude', config: JSON.stringify(DEFAULT_CLAUDE_CONFIG), prompt: 'p',
    cadence: JSON.stringify({ kind: 'interval', minutes: 60 }), executionMode: 'fresh', overlapPolicy: 'skip', maxDurationMinutes: 30,
    enabled: true, createdAt: now, updatedAt: now,
  }).run()
  task('watch', 'shared')
  task('secret', 'private')

  const pushed: PushPayload[] = []
  const toasts: string[] = []
  const chimes: string[] = []
  const notifications = new Notifications(db, { notify: async (_user: string, payload: PushPayload) => { pushed.push(payload); return [] } } as unknown as PushService, {
    presence: {
      visibleEndpoints: () => new Set(),
      watchesVisibly: () => false,
      toast: (userId) => { toasts.push(userId) },
      chime: (userId) => { chimes.push(userId) },
      decisionsChanged: () => {},
    },
  })
  const app = Fastify()
  app.addHook('preHandler', async (request) => { request.user = db.select().from(users).where(eq(users.id, String(request.headers['x-user'] ?? 'owner'))).get() })
  registerErrorHandler(app)
  const ctx = { db, config: {} as Config }
  registerNotificationRoutes(app, ctx, notifications, new NotificationActions(ctx, notifications, { answer: async () => { throw new Error('unused') } }, { runNow: async () => { throw new Error('unused') } }))
  t.after(() => app.close())
  const mute = (user: string, taskId: string, muted: boolean) =>
    app.inject({ method: 'PUT', url: '/api/notifications/mutes', headers: { 'x-user': user }, payload: { source: { type: 'schedule', id: taskId }, muted } })
  return { db, notifications, pushed, toasts, chimes, app, mute }
}

const failure = (userId: string, tag = 'schedule-watch'): [string, OutgoingNotification] => [userId, {
  kind: 'scheduleFailed',
  source: { type: 'schedule', id: 'watch' },
  projectId: 'shared',
  push: { title: 'Failing', body: 'Task watch', url: '/p/shared/schedules/watch', tag, kind: 'scheduleFailed' },
  toast: { kind: 'scheduleFailed', taskId: 'watch', projectId: 'shared', taskName: 'Task watch', error: 'boom' },
}]

test('a muted source is kept for the history and interrupts nothing, for that account only', async (t) => {
  const { db, notifications, pushed, toasts, chimes, mute } = await harness(t)
  assert.equal((await mute('owner', 'watch', true)).statusCode, 204)

  await notifications.dispatch(...failure('owner'))
  assert.equal(db.select().from(notificationRecords).all().length, 1, 'Kept: the history holds everything')
  assert.deepEqual([pushed.length, toasts.length, chimes.length], [0, 0, 0], 'No push, no toast, no sound')
  assert.deepEqual(notifications.inbox('owner'), [], 'No Activity row either')

  // Someone else's mute is theirs alone.
  await mute('member', 'watch', true)
  await mute('owner', 'watch', false)
  await notifications.dispatch(...failure('owner', 'schedule-watch-2'))
  assert.deepEqual([pushed.length, toasts.length, chimes.length], [1, 1, 1])
  assert.deepEqual(notifications.inbox('owner').map((entry) => [entry.source.id, entry.repeatCount]), [['watch', 2]],
    'Restored: the row kept meanwhile comes back, the same failure sent again counted on it')
})

test('each kind has two switches: the toast in the open app and the push on devices', async (t) => {
  const { db, notifications, pushed, toasts } = await harness(t)
  // One switch drove both before the split: an account that turned a kind off keeps both off.
  writeNotificationPrefs(db, 'owner', { ...DEFAULT_NOTIFICATION_PREFS, scheduleFailed: false })
  assert.equal(readUserSettings(db, 'owner').toasts, null, 'No toast switch of its own yet')
  await notifications.dispatch(...failure('owner', 'run-1'))
  assert.deepEqual([toasts.length, pushed.length], [0, 0])

  writeToastPrefs(db, 'owner', DEFAULT_NOTIFICATION_PREFS)
  await notifications.dispatch(...failure('owner', 'run-2'))
  assert.deepEqual([toasts.length, pushed.length], [1, 0], 'In Sillage only')

  writeNotificationPrefs(db, 'owner', DEFAULT_NOTIFICATION_PREFS)
  writeToastPrefs(db, 'owner', { ...DEFAULT_NOTIFICATION_PREFS, scheduleFailed: false })
  await notifications.dispatch(...failure('owner', 'run-3'))
  assert.deepEqual([toasts.length, pushed.length], [1, 1], 'On devices only')
  assert.equal(db.select().from(notificationRecords).all().length, 1, 'Kept all along, whatever the switches: the same failure, counted')
})

test('mute routes: personal, limited to tasks one can see, gone with the task', async (t) => {
  const { db, app, mute } = await harness(t)
  assert.equal((await mute('member', 'watch', true)).statusCode, 204, 'A member of a shared project mutes for themselves')
  assert.equal((await mute('member', 'watch', true)).statusCode, 204, 'Muting twice changes nothing')
  assert.equal((await mute('stranger', 'secret', true)).statusCode, 404, 'A task in a project one cannot see does not exist for them')
  assert.equal((await mute('owner', 'nope', true)).statusCode, 404)
  assert.equal((await app.inject({ method: 'PUT', url: '/api/notifications/mutes', payload: { source: { type: 'system', id: 'update' }, muted: true } })).statusCode, 400, 'Tasks and automations only, for now')

  const listed = (user: string) => app.inject({ url: '/api/notifications/mutes', headers: { 'x-user': user } }).then((response) => (response.json() as NotificationMutesDto).mutes.map((entry) => entry.source))
  assert.deepEqual(await listed('member'), [{ type: 'schedule', id: 'watch' }])
  assert.deepEqual(await listed('owner'), [], 'Not a setting of the task: its owner is not muted')

  deleteScheduledTask(db, new AppEvents(), 'watch')
  assert.equal(db.select().from(notificationMutes).all().length, 0)
})
