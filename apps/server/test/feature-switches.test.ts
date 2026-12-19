import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import { eq } from 'drizzle-orm'
import { openDatabase, runMigrations, userSettings, users } from '@sillage/db'
import {
  DEFAULT_ONBOARDING,
  FEATURE_IDS,
  WELCOME_PROFILES,
  featureOn,
  presetOn,
  type FeatureSwitches,
  type PushPayload,
  type UserSettingsDto,
  type WelcomeProfile,
} from '@sillage/protocol'
import type { AppContext } from '../src/http/context.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerUserSettingsRoutes } from '../src/http/routes/user-settings.js'
import { Notifications } from '../src/notifications/dispatcher.js'
import type { PushService } from '../src/push/push-service.js'
import { readUserSettings, writeFeatures, writeOnboarding } from '../src/settings/user-settings.js'

/**
 * Feature switches (card 285): per account, only what the person set, the rest following the
 * profile they gave (everything on without one), with the news and the resume after a usage limit
 * kept on their own settings' switch.
 */
async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-features-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  for (const id of ['owner', 'other']) db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', createdAt: 0 }).run()
  let newsEnabled = 0
  const app = Fastify()
  registerErrorHandler(app)
  app.addHook('preHandler', async (request) => {
    request.user = db.select().from(users).where(eq(users.id, String(request.headers['x-user'] ?? 'owner'))).get()
  })
  registerUserSettingsRoutes(app, { db } as AppContext, { newsEnabled: () => { newsEnabled++ } })
  t.after(() => app.close())
  const patch = (features: unknown) => app.inject({ method: 'PATCH', url: '/api/me/settings', headers: { 'x-user': 'owner' }, payload: { features } })
  return { db, patch, newsEnabled: () => newsEnabled }
}

test('switches merge into the account, the news and the resume land on their own settings', async (t) => {
  const { db, patch, newsEnabled } = await harness(t)
  const fresh = readUserSettings(db, 'owner')
  assert.equal(fresh.features, null)
  for (const id of FEATURE_IDS) {
    assert.equal(featureOn(fresh, id), id !== 'news' && id !== 'usageResume', `${id}: as before switches existed`)
  }

  const saved = await patch({ radio: false, news: true, usageResume: true })
  assert.equal(saved.statusCode, 200, saved.body)
  const settings = saved.json<UserSettingsDto>()
  assert.deepEqual(settings.features, { radio: false })
  assert.equal(settings.news.enabled, true)
  assert.equal(settings.usageLimitResume.enabled, true)
  assert.equal(newsEnabled(), 1, 'the feeds fetch as the news comes on')

  assert.equal((await patch({ benchmarks: false, news: true })).statusCode, 200)
  assert.deepEqual(readUserSettings(db, 'owner').features, { radio: false, benchmarks: false })
  assert.equal(newsEnabled(), 1, 'already on: nothing to fetch')
  assert.equal(readUserSettings(db, 'other').features, null, 'another account keeps everything')

  assert.equal((await patch({ teleport: true })).statusCode, 400)

  // A feature removed by a later version is dropped from what was stored, not refused.
  const stored = JSON.parse(db.select().from(userSettings).where(eq(userSettings.userId, 'owner')).get()!.data) as Record<string, unknown>
  db.update(userSettings).set({ data: JSON.stringify({ ...stored, features: { radio: false, teleport: false } }) }).where(eq(userSettings.userId, 'owner')).run()
  assert.deepEqual(readUserSettings(db, 'owner').features, { radio: false })
})

test('until the person sets a switch, the profile they gave decides; their own switches win', async (t) => {
  const settings = (profile: WelcomeProfile | null, features: FeatureSwitches | null = null) => ({
    features, news: { enabled: false }, usageLimitResume: { enabled: false }, onboarding: { answers: { profile } },
  })
  const nonTechnical = settings('nonTechnical')
  assert.equal(featureOn(nonTechnical, 'worktrees'), false)
  assert.equal(featureOn(nonTechnical, 'terminals'), false)
  assert.equal(featureOn(nonTechnical, 'board'), true)
  assert.equal(featureOn(nonTechnical, 'phoneNotifications'), true, 'enrolling a device is enough')
  assert.equal(featureOn(nonTechnical, 'userBrowser'), true, 'linking a browser is enough')
  assert.equal(featureOn(nonTechnical, 'usageResume'), false, 'off unless asked for')
  assert.equal(featureOn(settings('developer'), 'benchmarks'), true)
  assert.equal(featureOn(settings('technical'), 'benchmarks'), false)
  for (const profile of WELCOME_PROFILES) assert.equal(presetOn(profile, 'radio'), false, `${profile}: music is asked for`)
  assert.equal(featureOn(settings(null), 'worktrees'), true, 'without a profile, everything is on')
  assert.equal(featureOn(settings('developer', { worktrees: false }), 'worktrees'), false, 'the person\'s switch, not the preset')
  assert.equal(featureOn(settings('nonTechnical', { terminals: true }), 'terminals'), true)

  // The profile is read where it is kept: answering the welcome card presets the account.
  const { db } = await harness(t)
  assert.equal(featureOn(readUserSettings(db, 'owner'), 'worktrees'), true)
  writeOnboarding(db, 'owner', { ...DEFAULT_ONBOARDING, answers: { ...DEFAULT_ONBOARDING.answers, profile: 'nonTechnical' } })
  assert.equal(featureOn(readUserSettings(db, 'owner'), 'worktrees'), false)
  assert.equal(readUserSettings(db, 'owner').features, null, 'nothing stored: a later profile or preset still applies')
})

test('notifications on the devices switched off: the open app still shows its toast, no device is pushed', async (t) => {
  const { db } = await harness(t)
  const pushed: PushPayload[] = []
  const toasts: string[] = []
  const notifications = new Notifications(db, { notify: async (_user: string, payload: PushPayload) => { pushed.push(payload); return [] } } as unknown as PushService, {
    presence: {
      visibleEndpoints: () => new Set(),
      watchesVisibly: () => false,
      toast: (userId) => { toasts.push(userId) },
      chime: () => {},
      decisionsChanged: () => {},
    },
  })
  const failed = () => notifications.dispatch('owner', {
    kind: 'scheduleFailed',
    source: null,
    projectId: null,
    push: { title: 'Failing', body: 'Task', url: '/', tag: 'schedule-x', kind: 'scheduleFailed' },
    toast: { kind: 'scheduleFailed', taskId: 'x', projectId: 'p', taskName: 'Task', error: 'boom' },
  })
  await failed()
  assert.deepEqual([pushed.length, toasts.length], [1, 1])
  writeFeatures(db, 'owner', { phoneNotifications: false })
  await failed()
  assert.deepEqual([pushed.length, toasts.length], [1, 2])
})
