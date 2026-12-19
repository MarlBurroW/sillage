import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { conversations, notificationRecords, openDatabase, runMigrations, users } from '@sillage/db'
import type { InAppNotification, PushPayload } from '@sillage/protocol'
import { loadConfig } from '../src/config.js'
import { createPersonalWorkspace } from '../src/conversations/personal-workspaces.js'
import { EventLog } from '../src/events/event-log.js'
import { Notifications, type OutgoingNotification } from '../src/notifications/dispatcher.js'
import { PresencePort } from '../src/notifications/presence.js'
import type { PushService } from '../src/push/push-service.js'
import { makeSessionManager } from './session-support.js'

/**
 * card:328. The notifications and the sessions routing to them are built before the WebSocket
 * hub, which only fills their presence port: nothing about routing waits for the hub any more.
 */

async function harness(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'sillage-presence-'))
  const { db, sqlite } = openDatabase(join(root, 'test.db'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(async () => { sqlite.close(); await rm(root, { recursive: true, force: true }) })
  db.insert(users).values({ id: 'user', username: 'user', displayName: 'User', passwordHash: '', createdAt: 1 }).run()
  const workspace = createPersonalWorkspace(db, root, 'user', 'Test')
  db.insert(conversations).values({
    id: 'c', userId: 'user', workspaceId: workspace.id, title: 'Fix the login', status: 'running', agent: 'claude',
    config: '{}', createdAt: 1, updatedAt: 1,
  }).run()
  const pushed: { payload: PushPayload; except: Set<string> | undefined }[] = []
  const push = {
    notify: async (_userId: string, payload: PushPayload, options: { except?: Set<string> } = {}) => {
      pushed.push({ payload, except: options.except })
      return []
    },
  } as unknown as PushService
  return { root, db, pushed, push }
}

test('an empty presence port answers that nobody is present; once filled, the hub answers', () => {
  const port = new PresencePort()
  assert.deepEqual(port.visibleEndpoints('user'), new Set())
  assert.equal(port.watchesVisibly('c', 'user'), false)
  assert.equal(port.highlight('user', 'c', 'composer', 'Here'), 0)
  // Nobody to tell: these reach no tab and throw nothing.
  port.toast('user', { kind: 'cliRequest' } as InAppNotification)
  port.decisionsChanged('user')
  port.notificationsChanged('user')
  port.chime('user', 'cliRequest', null)
  port.settingsChanged('user')

  const told: string[] = []
  port.fill({
    visibleEndpoints: () => new Set(['https://push.example/phone']),
    watchesVisibly: (conversationId) => conversationId === 'c',
    toast: (userId) => { told.push(`toast ${userId}`) },
    decisionsChanged: (userId) => { told.push(`decisions ${userId}`) },
    settingsChanged: (userId) => { told.push(`settings ${userId}`) },
    highlight: () => 2,
  })
  assert.deepEqual(port.visibleEndpoints('user'), new Set(['https://push.example/phone']))
  assert.equal(port.watchesVisibly('c', 'user'), true)
  assert.equal(port.highlight('user', 'c', 'composer', 'Here'), 2)
  port.toast('user', { kind: 'cliRequest' } as InAppNotification)
  port.decisionsChanged('user')
  port.settingsChanged('user')
  // What a hub leaves out still answers nothing.
  port.notificationsChanged('user')
  port.chime('user', 'cliRequest', null)
  assert.deepEqual(told, ['toast user', 'decisions user', 'settings user'])
})

test('notifications built before the hub push to every device, then follow the tabs once it fills the port', async (t) => {
  const { db, pushed, push } = await harness(t)
  const presence = new PresencePort()
  const notifications = new Notifications(db, push, { presence })
  const notification: OutgoingNotification = {
    kind: 'cliRequest',
    conversationId: 'c',
    source: { type: 'conversation', id: 'c' },
    push: { title: 'Une autorisation est demandée', body: 'Fix the login', url: '/c', tag: 'c', kind: 'permission' },
  }

  // As without any presence: kept, and pushed with no device left out.
  await notifications.dispatch('user', notification)
  assert.equal(pushed.length, 1)
  assert.equal(pushed[0]!.except?.size ?? 0, 0)
  assert.equal(db.select().from(notificationRecords).all().length, 1)

  // The hub registers: a tab watching the conversation now means nothing to send.
  presence.fill({ visibleEndpoints: () => new Set(), watchesVisibly: () => true, toast: () => {}, decisionsChanged: () => {} })
  await notifications.dispatch('user', notification)
  assert.equal(pushed.length, 1)
})

test('a session manager notifies an absent owner through the notifier it was built with, no hub registered', async (t) => {
  const { root, db } = await harness(t)
  const config = loadConfig()
  config.paths = { ...config.paths, data: root, agents: join(root, 'agents'), memory: join(root, 'memory') }
  const sent: { userId: string; notification: OutgoingNotification }[] = []
  const sessions = makeSessionManager({
    db, log: new EventLog(db), config, adapters: [],
    notifier: { dispatch: async (userId, notification) => { sent.push({ userId, notification }) } },
  })
  t.after(() => sessions.stopAll())

  sessions.notifyRequest('c', { type: 'permission.requested', requestId: 'r1', toolName: 'Bash', input: { command: 'ls' } } as never)
  await tick()
  assert.equal(sent.length, 1)
  assert.equal(sent[0]!.userId, 'user')
  assert.equal(sent[0]!.notification.kind, 'cliRequest')
  assert.equal(sent[0]!.notification.push.body, 'Fix the login')
})
