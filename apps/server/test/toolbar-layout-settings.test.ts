import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import { eq } from 'drizzle-orm'
import { openDatabase, runMigrations, users } from '@sillage/db'
import { registerUserSettingsRoutes } from '../src/http/routes/user-settings.js'
import { registerErrorHandler } from '../src/http/errors.js'
import type { AppContext } from '../src/http/context.js'

test('the rail, toolbar and wall card layouts belong to the account, each on its own, and null brings back the default', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-toolbar-layout-'))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  for (const id of ['owner', 'other']) db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', isAdmin: id === 'other', createdAt: 0 }).run()
  const app = Fastify()
  registerErrorHandler(app)
  app.addHook('preHandler', async (request) => {
    request.user = db.select().from(users).where(eq(users.id, String(request.headers['x-user']))).get()
  })
  registerUserSettingsRoutes(app, { db } as AppContext)
  t.after(async () => { await app.close(); sqlite.close(); await rm(dir, { recursive: true, force: true }) })

  const read = async (user: string) => (await app.inject({ url: '/api/me/settings', headers: { 'x-user': user } })).json()
  const patch = (payload: Record<string, unknown>) => app.inject({ method: 'PATCH', url: '/api/me/settings', headers: { 'x-user': 'owner' }, payload })
  const initial = await read('owner')
  assert.equal(initial.railEntries, null)
  assert.equal(initial.conversationToolbar, null)

  // Keys stay free strings: a button a later version adds or drops must not reject the whole list.
  const toolbar = [{ key: 'compact', on: true }, { key: 'find', on: false }, { key: 'from-the-future', on: true }]
  const saved = await patch({ conversationToolbar: toolbar })
  assert.equal(saved.statusCode, 200, saved.body)
  assert.deepEqual(saved.json().conversationToolbar, toolbar)
  // One layout never overwrites the other.
  assert.equal(saved.json().railEntries, null)
  const rail = [{ key: 'radio', on: true }]
  assert.deepEqual((await patch({ railEntries: rail })).json().conversationToolbar, toolbar)
  assert.deepEqual((await read('owner')).railEntries, rail)
  const cards = [{ key: 'cost', on: true }]
  assert.equal(initial.wallCards, null)
  assert.deepEqual((await patch({ wallCards: cards })).json().railEntries, rail)
  assert.deepEqual((await read('owner')).wallCards, cards)
  // Another account, administrator included, keeps the defaults.
  assert.equal((await read('other')).conversationToolbar, null)

  assert.equal((await patch({ railEntries: [{ key: 'radio' }] })).statusCode, 400)
  assert.equal((await patch({ conversationToolbar: null })).statusCode, 200)
  const reset = await read('owner')
  assert.equal(reset.conversationToolbar, null)
  assert.deepEqual(reset.railEntries, rail)
})
