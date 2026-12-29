import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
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

test('the folded lanes belong to one account and one board, and unfolding them all is remembered', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-board-folds-'))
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
  const fold = (projectId: string, folded: string[]) => app.inject({ method: 'PATCH', url: '/api/me/settings', headers: { 'x-user': 'owner' }, payload: { boardFolds: { projectId, folded } } })
  const [first, second] = [randomUUID(), randomUUID()]

  // Absent rather than empty: the board then opens as it first does.
  assert.deepEqual((await read('owner')).boardFolds, {})
  assert.deepEqual((await fold(first, ['done', 'done', 'abandoned'])).json().boardFolds, { [first]: ['done', 'abandoned'] })
  assert.deepEqual((await fold(second, [])).json().boardFolds, { [first]: ['done', 'abandoned'], [second]: [] })
  assert.deepEqual((await read('other')).boardFolds, {})

  assert.equal((await fold(first, ['elsewhere'])).statusCode, 400)
  assert.equal((await fold('not-a-project', [])).statusCode, 400)
  assert.deepEqual((await read('owner')).boardFolds, { [first]: ['done', 'abandoned'], [second]: [] })
})
