import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import { eq } from 'drizzle-orm'
import { conversations, openDatabase, runMigrations, userSettings, users } from '@sillage/db'
import { defaultConfigFor } from '@sillage/protocol'
import type { RunnerContext } from '../src/agents/types.js'
import { loadConfig } from '../src/config.js'
import { createPersonalWorkspace } from '../src/conversations/personal-workspaces.js'
import { EventLog } from '../src/events/event-log.js'
import { registerUserSettingsRoutes } from '../src/http/routes/user-settings.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { readUserSettings, writeCliOptions } from '../src/settings/user-settings.js'
import type { AppContext } from '../src/http/context.js'
import { fakeAdapter, fakeRunner, makeSessionManager } from './session-support.js'

test('CLI options belong to the account, merge option by option and keep the CLI default until changed', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-cli-options-'))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  for (const id of ['owner', 'admin']) db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', isAdmin: id === 'admin', createdAt: 0 }).run()
  const app = Fastify()
  registerErrorHandler(app)
  app.addHook('preHandler', async (request) => {
    request.user = db.select().from(users).where(eq(users.id, String(request.headers['x-user']))).get()
  })
  registerUserSettingsRoutes(app, { db } as AppContext)
  t.after(async () => { await app.close(); sqlite.close(); await rm(dir, { recursive: true, force: true }) })

  const read = async (user: string) => (await app.inject({ url: '/api/me/settings', headers: { 'x-user': user } })).json()
  const patch = (payload: Record<string, unknown>) => app.inject({ method: 'PATCH', url: '/api/me/settings', headers: { 'x-user': 'owner' }, payload })

  // Nothing stored: Claude signs, as it does on its own.
  assert.deepEqual((await read('owner')).cliOptions, { claude: { attribution: true, neverAskInBypass: false } })

  const saved = await patch({ cliOptions: { claude: { attribution: false } } })
  assert.equal(saved.statusCode, 200, saved.body)
  assert.equal(saved.json().cliOptions.claude.attribution, false)
  // A patch naming no option changes nothing it does not name.
  assert.equal((await patch({ cliOptions: { claude: {} } })).json().cliOptions.claude.attribution, false)
  assert.equal((await patch({ cliOptions: {} })).json().cliOptions.claude.attribution, false)
  // Each option keeps the other's value.
  assert.deepEqual((await patch({ cliOptions: { claude: { neverAskInBypass: true } } })).json().cliOptions.claude, { attribution: false, neverAskInBypass: true })
  assert.equal((await read('admin')).cliOptions.claude.neverAskInBypass, false)
  // Personal: an administrator's sessions keep their own.
  assert.equal((await read('admin')).cliOptions.claude.attribution, true)

  // Unknown CLIs, unknown options and wrong types are refused rather than stored.
  assert.equal((await patch({ cliOptions: { claude: { attribution: 'no' } } })).statusCode, 400)
  assert.equal((await patch({ cliOptions: { claude: { neverAskInBypass: 1 } } })).statusCode, 400)
  assert.equal((await patch({ cliOptions: { claude: { colour: 'red' } } })).statusCode, 400)
  assert.equal((await patch({ cliOptions: { codex: { attribution: false } } })).statusCode, 400)
  assert.equal((await read('owner')).cliOptions.claude.attribution, false)

  // A stored value a later version cannot read falls back to the default, the rest of the row intact.
  db.update(userSettings).set({ data: JSON.stringify({ hiddenAgents: ['grok'], cliOptions: { claude: { attribution: 'maybe', neverAskInBypass: 'yes' } } }) })
    .where(eq(userSettings.userId, 'owner')).run()
  const settings = readUserSettings(db, 'owner')
  assert.deepEqual(settings.cliOptions.claude, { attribution: true, neverAskInBypass: false })
  assert.deepEqual(settings.hiddenAgents, ['grok'])
})

test("a session's CLI starts with the options of the conversation's owner, read when it starts", async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'sillage-cli-options-session-'))
  const { db, sqlite } = openDatabase(join(root, 'test.db'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  for (const id of ['owner', 'other']) {
    db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', createdAt: 1 }).run()
    const workspace = createPersonalWorkspace(db, root, id, 'Test')
    db.insert(conversations).values({
      id, userId: id, workspaceId: workspace.id, title: id, status: 'idle', agent: 'claude',
      config: JSON.stringify(defaultConfigFor('claude')), createdAt: 1, updatedAt: 1,
    }).run()
  }
  const config = loadConfig()
  config.paths = { ...config.paths, data: root, agents: join(root, 'agents'), memory: join(root, 'memory') }
  const starts = new Map<string, RunnerContext>()
  const adapter = fakeAdapter('claude', config.paths.agents, (ctx) => {
    starts.set(ctx.conversationId, ctx)
    return fakeRunner(ctx)
  })
  const sessions = makeSessionManager({ db, log: new EventLog(db), config, adapters: [adapter] })
  t.after(async () => { await sessions.stopAll(); sqlite.close(); await rm(root, { recursive: true, force: true }) })

  writeCliOptions(db, 'owner', { claude: { attribution: false } })
  await sessions.sendMessage('owner', 'm-owner', 'Commit the fix.')
  await sessions.sendMessage('other', 'm-other', 'Commit the fix.')
  for (let i = 0; i < 200 && starts.size < 2; i++) await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(starts.get('owner')?.cliOptions?.claude.attribution, false, "the owner's choice reaches the CLI")
  // Another account's session keeps the CLI's own behaviour: the option is personal, not the instance's.
  assert.equal(starts.get('other')?.cliOptions?.claude.attribution, true)
  // Read live, unlike the signature: running sessions follow the switch both ways, each its owner's.
  assert.equal(starts.get('owner')?.neverAskInBypass?.(), false)
  writeCliOptions(db, 'owner', { claude: { neverAskInBypass: true } })
  assert.equal(starts.get('owner')?.neverAskInBypass?.(), true)
  assert.equal(starts.get('other')?.neverAskInBypass?.(), false)
  writeCliOptions(db, 'owner', { claude: { neverAskInBypass: false } })
  assert.equal(starts.get('owner')?.neverAskInBypass?.(), false)
})
