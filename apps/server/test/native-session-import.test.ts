import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { eq, sql } from 'drizzle-orm'
import Fastify from 'fastify'
import { z } from 'zod'
import { conversations, openDatabase, projects, runMigrations, turnUsage, users, type ConversationRow } from '@sillage/db'
import { cliRelease, type AgentKind, type ClaudeSessionDto, type SillageEvent } from '@sillage/protocol'
import { AgentRegistry, createAgentRegistry, type NativeSessionSource } from '../src/agents/registry.js'
import { loadConfig } from '../src/config.js'
import { TurnUsageRecorder } from '../src/consumption/recorder.js'
import { AppEvents, type ListsChange, type StatusBroadcast } from '../src/events/app-events.js'
import { EventLog } from '../src/events/event-log.js'
import { notFound, registerErrorHandler } from '../src/http/errors.js'
import { registerNativeSessionImportRoutes } from '../src/http/routes/native-sessions.js'
import { HistoryImport } from '../src/sessions/history-import.js'
import type { SessionManager } from '../src/sessions/session-manager.js'
import { fakeAdapter, fakeRunner } from './session-support.js'

const ACCOUNT = '33333333-3333-4333-8333-333333333333'
const FOREIGN_ACCOUNT = '44444444-4444-4444-8444-444444444444'
const NATIVE = '11111111-1111-4111-8111-111111111111'
const FAILING = '22222222-2222-4222-8222-222222222222'
const HELD = '66666666-6666-4666-8666-666666666666'

const session = (sessionId: string, title = sessionId): ClaudeSessionDto => ({ sessionId, title, firstPrompt: null, gitBranch: null, lastModified: 1 })

/** A CLI that lists `sessions` and records which folder and account credential each listing read. */
function source(perAccount: boolean, sessionId: z.ZodType<string>, sessions: ClaudeSessionDto[]) {
  const reads: [string, string | undefined][] = []
  const listing: NativeSessionSource = {
    sessionId,
    perAccount,
    list: async (workspace, account) => { reads.push([workspace, account]); return sessions },
  }
  return { listing, reads }
}

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-native-import-'))
  const { db, sqlite } = openDatabase(join(dir, 'test.db'))
  t.after(async () => { sqlite.close(); await rm(dir, { recursive: true, force: true }) })
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  for (const id of ['u', 'other']) db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'p', name: 'p', workspacePath: join(dir, 'p'), ownerId: 'u', visibility: 'private', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'shared', name: 'shared', workspacePath: join(dir, 'shared'), ownerId: 'other', visibility: 'shared', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'hidden', name: 'hidden', workspacePath: join(dir, 'hidden'), ownerId: 'other', visibility: 'private', createdAt: 1 }).run()
  // Already behind a conversation: never offered again.
  db.insert(conversations).values({ id: 'held', projectId: 'p', userId: 'u', title: 'held', agent: 'antigravity', agentSessionId: HELD, config: '{}', status: 'idle', createdAt: 1, updatedAt: 1 }).run()

  const antigravity = source(true, z.string().uuid(), [session(NATIVE, 'Native work'), session(HELD), session(FAILING)])
  const opencode = source(false, z.string().regex(/^ses_[A-Za-z0-9]+$/), [session('ses_native', 'OpenCode work')])
  const withSessions = (kind: AgentKind, listing: NativeSessionSource) =>
    ({ ...fakeAdapter(kind, dir, (ctx) => fakeRunner(ctx)), nativeSessions: listing })
  const registry = new AgentRegistry([
    withSessions('antigravity', antigravity.listing),
    withSessions('opencode', opencode.listing),
    // No `nativeSessions`: no import routes.
    fakeAdapter('codex', dir, (ctx) => fakeRunner(ctx)),
  ])

  const replayed: ConversationRow[] = []
  let finished = 0
  // Each announcement with the number of replays done by then, and whether the failed one's row was still there.
  const events = new AppEvents()
  const announced: { finished: number; change: ListsChange }[] = []
  const heard: string[] = []
  const failedRow = () => db.select({ id: conversations.id }).from(conversations).where(eq(conversations.agentSessionId, FAILING)).get() ? 'row' : 'gone'
  events.on('listsChanged', (change) => { announced.push({ finished, change }); heard.push(`lists:${failedRow()}`) })
  events.on('status', (update) => heard.push(`status:${update.status}:${failedRow()}`))
  /** A turn of the failing session's past: what its replay journals before the CLI dies. */
  const partial: SillageEvent[] = [
    { type: 'session.started', agent: 'antigravity', agentSessionId: FAILING, model: 'old-model', cwd: dir, tools: [] },
    { type: 'turn.started' },
    { type: 'message.completed', messageId: 'u1', role: 'user', blocks: [{ type: 'text', text: 'Earlier question' }], parentToolCallId: null },
    { type: 'turn.completed', stopReason: 'completed', outcome: 'completed', costUsd: 0.1, inputTokens: 10, outputTokens: 2, cacheCreationTokens: 0, cacheReadTokens: 0 },
  ]
  // What the routes and `createConversation` use, typed so a changed signature fails the typecheck.
  const sessions: Pick<SessionManager, 'sendMessage' | 'accountHome' | 'importNativeHistory' | 'useCli'> = {
    useCli: () => assert.fail('only the listing of an added agent is held'),
    // Imports send no first message.
    sendMessage: async () => assert.fail('an import sends no message'),
    accountHome: (agent, userId, account) => {
      if (!account) return undefined
      if (agent !== 'antigravity' || userId !== 'u' || account !== ACCOUNT) throw notFound('agent_account_not_found', 'Unknown connected Google account.')
      return `/homes/${account}`
    },
    importNativeHistory: async (row) => {
      replayed.push(row)
      if (row.agentSessionId === FAILING) {
        // As when the CLI dies during its replay: a turn journaled, then the error status the
        // session manager broadcasts to every tab that reads the project.
        const history = new HistoryImport(new EventLog(db), row.id, new TurnUsageRecorder(db))
        for (const event of partial) history.add(event, undefined, 'test')
        history.flush()
        events.status({ conversationId: row.id, status: 'error' } as StatusBroadcast)
        throw new Error('simulated replay failure')
      }
      finished++
    },
  }

  const app = Fastify()
  app.addHook('onRequest', async (request) => {
    request.user = db.select().from(users).where(eq(users.id, String(request.headers['x-user'] ?? 'u'))).get()
  })
  registerErrorHandler(app)
  registerNativeSessionImportRoutes(app, { db, config: {} as never }, { sessions, events, registry })
  t.after(() => app.close())
  const rows = () => db.select().from(conversations).all()
  return { app, db, dir, rows, replayed, announced, heard, antigravity, opencode }
}

test('native session import: one pair of routes per CLI declaring nativeSessions, none for the others', async (t) => {
  const f = await fixture(t)
  for (const agent of ['antigravity', 'opencode']) {
    assert.ok(f.app.hasRoute({ method: 'GET', url: `/api/projects/:id/${agent}-sessions` }), agent)
    assert.ok(f.app.hasRoute({ method: 'POST', url: `/api/projects/:id/${agent}-sessions/:sessionId/import` }), agent)
  }
  assert.equal(f.app.hasRoute({ method: 'GET', url: '/api/projects/:id/codex-sessions' }), false)
  assert.equal(f.app.hasRoute({ method: 'POST', url: '/api/projects/:id/codex-sessions/:sessionId/import' }), false)
  assert.equal((await f.app.inject('/api/projects/p/codex-sessions')).statusCode, 404)
  assert.equal((await f.app.inject({ method: 'POST', url: `/api/projects/p/codex-sessions/${NATIVE}/import` })).statusCode, 404)
})

test('native session import: listing leaves out held sessions and follows project visibility', async (t) => {
  const f = await fixture(t)
  const listed = await f.app.inject('/api/projects/p/antigravity-sessions')
  assert.equal(listed.statusCode, 200, listed.body)
  assert.deepEqual(listed.json().sessions.map((entry: ClaudeSessionDto) => entry.sessionId), [NATIVE, FAILING])
  // The CLI's own sign-in: no account credential.
  assert.deepEqual(f.antigravity.reads, [[join(f.dir, 'p'), undefined]])

  // A shared project is open to its members, a private one reads as missing to anyone else.
  assert.equal((await f.app.inject('/api/projects/shared/opencode-sessions')).statusCode, 200)
  const hidden = await f.app.inject('/api/projects/hidden/opencode-sessions')
  assert.equal(hidden.statusCode, 404)
  assert.equal(hidden.json().error.code, 'project_not_found')
  const foreign = await f.app.inject({ method: 'POST', url: '/api/projects/p/opencode-sessions/ses_native/import', headers: { 'x-user': 'other' } })
  assert.equal(foreign.statusCode, 404)
  assert.equal(foreign.json().error.code, 'project_not_found')
  assert.deepEqual(f.opencode.reads.map(([workspace]) => workspace), [join(f.dir, 'shared')])
})

test('native session import: a per-account CLI lists and adopts on the named account, the others ignore it', async (t) => {
  const f = await fixture(t)
  const listed = await f.app.inject(`/api/projects/p/antigravity-sessions?account=${ACCOUNT}`)
  assert.equal(listed.statusCode, 200, listed.body)
  assert.deepEqual(f.antigravity.reads.at(-1), [join(f.dir, 'p'), `/homes/${ACCOUNT}`])
  assert.equal((await f.app.inject('/api/projects/p/antigravity-sessions?account=nope')).json().error.code, 'validation_failed')
  // Checked before anything else, even a session already adopted.
  const unknown = await f.app.inject({ method: 'POST', url: `/api/projects/p/antigravity-sessions/${HELD}/import?account=${FOREIGN_ACCOUNT}` })
  assert.equal(unknown.statusCode, 404)
  assert.equal(unknown.json().error.code, 'agent_account_not_found')

  const adopted = await f.app.inject({ method: 'POST', url: `/api/projects/p/antigravity-sessions/${NATIVE}/import?account=${ACCOUNT}` })
  assert.equal(adopted.statusCode, 201, adopted.body)
  assert.equal(adopted.json().title, 'Native work')
  const row = f.rows().find((entry) => entry.id === adopted.json().id)!
  assert.equal(row.agentSessionId, NATIVE)
  assert.equal(row.titleSetByUser, false)
  assert.equal(JSON.parse(row.config).account, ACCOUNT)
  assert.deepEqual(f.replayed.map((entry) => entry.agentSessionId), [NATIVE])

  // OpenCode keeps no sessions per account: whatever the query says, it is not read.
  const opencode = await f.app.inject({ method: 'POST', url: '/api/projects/p/opencode-sessions/ses_native/import?account=nope' })
  assert.equal(opencode.statusCode, 201, opencode.body)
  assert.deepEqual(f.opencode.reads, [[join(f.dir, 'p'), undefined]])
  assert.equal('account' in JSON.parse(f.rows().find((entry) => entry.id === opencode.json().id)!.config), false)
})

test('native session import: refusals and a failed replay keep the same codes and leave nothing behind', async (t) => {
  const f = await fixture(t)
  const count = () => f.rows().length
  const before = count()
  // Each CLI's own ID shape, refused before the CLI runs.
  const malformed = await f.app.inject({ method: 'POST', url: '/api/projects/p/opencode-sessions/not-an-id/import' })
  assert.equal(malformed.statusCode, 400)
  assert.equal(malformed.json().error.code, 'validation_failed')
  assert.equal((await f.app.inject({ method: 'POST', url: '/api/projects/p/antigravity-sessions/ses_native/import' })).statusCode, 400)
  assert.deepEqual(f.opencode.reads, [])

  const held = await f.app.inject({ method: 'POST', url: `/api/projects/p/antigravity-sessions/${HELD}/import` })
  assert.equal(held.statusCode, 400)
  assert.equal(held.json().error.code, 'session_already_imported')
  const missing = await f.app.inject({ method: 'POST', url: '/api/projects/p/antigravity-sessions/55555555-5555-4555-8555-555555555555/import' })
  assert.equal(missing.statusCode, 404)
  assert.equal(missing.json().error.code, 'transcript_not_found')

  const failed = await f.app.inject({ method: 'POST', url: `/api/projects/p/antigravity-sessions/${FAILING}/import` })
  assert.equal(failed.statusCode, 500)
  assert.equal(count(), before)
  // Nor what its replay wrote that the journal's cascade does not reach: the consumption page
  // would count turns never adopted, and search would hold messages of no conversation.
  assert.deepEqual(f.db.select().from(turnUsage).all(), [])
  assert.deepEqual(f.db.all(sql`SELECT conversation_id FROM search_messages`), [])

  const adopted = await f.app.inject({ method: 'POST', url: `/api/projects/p/antigravity-sessions/${NATIVE}/import` })
  assert.equal(adopted.statusCode, 201, adopted.body)
  const again = await f.app.inject({ method: 'POST', url: `/api/projects/p/antigravity-sessions/${NATIVE}/import` })
  assert.equal(again.statusCode, 400)
  assert.equal(again.json().error.code, 'session_already_imported')
  assert.equal(count(), before + 1)
})

test('native session import: the lists hear of an adopted session once its history is in, and of a failed one once it is gone', async (t) => {
  const f = await fixture(t)
  const failed = await f.app.inject({ method: 'POST', url: `/api/projects/p/antigravity-sessions/${FAILING}/import` })
  assert.equal(failed.statusCode, 500)
  // The error status reached the tabs while the row existed, and a tab that did not know the
  // conversation reread its lists on it: they hear again once the row is gone.
  assert.deepEqual(f.heard, ['status:error:row', 'lists:gone'])
  assert.deepEqual(f.announced, [{ finished: 0, change: { reach: 'shared', kinds: ['conversations'] } }])
  f.announced.length = 0

  const adopted = await f.app.inject({ method: 'POST', url: `/api/projects/p/antigravity-sessions/${NATIVE}/import` })
  assert.equal(adopted.statusCode, 201, adopted.body)
  assert.deepEqual(f.announced, [{ finished: 1, change: { reach: 'shared', kinds: ['conversations'] } }])
})

test('native session import: every CLI whose sessions the draft page offers has import routes', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-native-registry-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const config = loadConfig()
  config.paths = { ...config.paths, data: dir, agents: join(dir, 'agents'), copilot: join(dir, 'copilot') }
  for (const adapter of createAgentRegistry(config).all()) {
    // Claude imports through its own module, `routes/claude-sessions.ts`.
    if (adapter.kind === 'claude') continue
    // At the release Sillage targets: an older one may offer less (OpenCode 1.x lists no sessions).
    assert.equal(Boolean(adapter.nativeSessions), adapter.capabilities(cliRelease(adapter.kind)!.version).cliSessions, adapter.kind)
  }
})
