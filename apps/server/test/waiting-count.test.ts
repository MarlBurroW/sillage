import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { conversations, decisions, openDatabase, projects, restartResumes, runMigrations, scheduledTasks, users } from '@sillage/db'
import type { PushPayload } from '@sillage/protocol'
import { Notifications } from '../src/notifications/dispatcher.js'
import { waitingCount } from '../src/notifications/waiting.js'
import type { PushService } from '../src/push/push-service.js'

test('the icon counts what the app lists as waiting, and every push brings it', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-waiting-count-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  for (const id of ['owner', 'other']) db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'mine', name: 'Nimbus', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'theirs', name: 'Autre', workspacePath: dir, ownerId: 'other', visibility: 'private', createdAt: 1 }).run()
  db.insert(scheduledTasks).values({ id: 'task', projectId: 'mine', userId: 'owner', name: 'Nightly', prompt: 'x', agent: 'claude', config: '{}', cadence: '{"kind":"interval","minutes":60}', timezone: 'UTC', maxDurationMinutes: 60, createdAt: 1, updatedAt: 1 } as typeof scheduledTasks.$inferInsert).run()
  const session = (id: string, extra: Partial<typeof conversations.$inferInsert> = {}) =>
    db.insert(conversations).values({ id, projectId: 'mine', userId: 'owner', title: id, agent: 'claude', config: '{}', status: 'awaiting_input', createdAt: 1, updatedAt: 1, ...extra }).run()

  assert.equal(waitingCount(db, 'owner'), 0)
  session('asks')
  session('discussion', { projectId: null })
  session('works', { status: 'running' })
  session('scheduled', { scheduleId: 'task' })
  session('elsewhere', { projectId: 'theirs', userId: 'other' })
  assert.equal(waitingCount(db, 'owner'), 2, 'Neither working, nor a scheduled run, nor someone else’s project')

  db.insert(decisions).values({ id: 'choice', projectId: 'mine', userId: 'owner', conversationId: 'asks', sourceKind: 'schedule', sourceLabel: 'Nightly', question: 'Push?', context: '', options: '[]', status: 'pending', expiresAt: Date.now() + 1000, createdAt: 1 }).run()
  assert.equal(waitingCount(db, 'owner'), 3)

  for (const id of ['cut-1', 'cut-2']) {
    session(id, { status: 'interrupted' })
    db.insert(restartResumes).values({ id: randomUUID(), conversationId: id, status: 'offered', createdAt: 1 } as typeof restartResumes.$inferInsert).run()
  }
  assert.equal(waitingCount(db, 'owner'), 4, 'The sessions a restart cut are one question')

  const pushed: PushPayload[] = []
  const notifications = new Notifications(db, { notify: async (_user: string, payload: PushPayload) => { pushed.push(payload); return [] } } as unknown as PushService)
  await notifications.dispatch('owner', { kind: 'turnCompleted', source: null, push: { title: 'Done', body: 'works', url: '/p/mine/c/works', tag: 'works', kind: 'turnCompleted' } })
  assert.equal(pushed[0]!.badge, 4, 'Even a push about something else brings the number up to date')
})
