import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

// A release build: the version is read when the module loads, so set it before importing.
process.env.SILLAGE_VERSION = 'v0.52.0'
const { openDatabase, runMigrations, users } = await import('@sillage/db')
const { armOnboarding, readUserSettings } = await import('../src/settings/user-settings.js')

test('a new account starts at the installed release, its tour due', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-whats-new-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  t.after(() => sqlite.close())
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))

  db.insert(users).values({ id: 'new-account', username: 'new', passwordHash: 'x', displayName: 'New', isAdmin: false, createdAt: Date.now() }).run()
  armOnboarding(db, 'new-account')
  const settings = readUserSettings(db, 'new-account')
  assert.equal(settings.onboarding.pending, true)
  assert.deepEqual(settings.whatsNew, { lastSeenVersion: '0.52.0', showAfterUpdate: true })
})
