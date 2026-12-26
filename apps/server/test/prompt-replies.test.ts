import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import Fastify from 'fastify'
import { conversations, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { DEFAULT_CONFIGS, type SillageEvent } from '@sillage/protocol'
import { PendingInteractions } from '../src/agents/interactions.js'
import type { AgentRegistry } from '../src/agents/registry.js'
import type { RunnerContext } from '../src/agents/types.js'
import { AttachmentStore } from '../src/attachments/store.js'
import type { Config } from '../src/config.js'
import { EventLog } from '../src/events/event-log.js'
import type { AppContext } from '../src/http/context.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerConversationRoutes } from '../src/http/routes/conversations.js'
import type { SessionManager } from '../src/sessions/session-manager.js'
import type { WebhookService } from '../src/webhooks/service.js'
import { AppEvents } from '../src/events/app-events.js'

/**
 * The four prompt kinds an agent opens (permission, question, plan, elicitation) are pending as
 * long as the journal says so, and every answer to one that is not answers the same way.
 */
async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-prompt-replies-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const database = join(dir, 'test.sqlite')
  const { db, sqlite } = openDatabase(database)
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'Owner', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'project', name: 'Project', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  db.insert(conversations).values({
    id: 'c', projectId: 'project', userId: 'owner', title: 'Session', agent: 'claude', config: JSON.stringify(DEFAULT_CONFIGS.claude),
    status: 'awaiting_input', createdAt: 1, updatedAt: 1,
  }).run()
  const log = new EventLog(db)
  log.thread.stop()

  // The runner side as the CLI runners hold it: the journal gets the prompts, the map the listeners.
  let live: PendingInteractions | null = new PendingInteractions({ emit: (event: SillageEvent) => log.append('c', event), setStatus() {} } as unknown as RunnerContext, () => true)
  const reached: string[] = []
  const sessions = {
    resolvePermission: (_id: string, requestId: string, decision: Parameters<PendingInteractions['resolvePermission']>[1]) => { reached.push(requestId); return live?.resolvePermission(requestId, decision) ?? false },
    answerQuestion: async (_id: string, requestId: string, answer: Parameters<PendingInteractions['resolveQuestion']>[1]) => { reached.push(requestId); return live?.resolveQuestion(requestId, answer) ?? false },
    reviewPlan: (_id: string, requestId: string, review: Parameters<PendingInteractions['resolvePlanReview']>[1]) => { reached.push(requestId); return live?.resolvePlanReview(requestId, review) ?? false },
    resolveElicitation: (_id: string, requestId: string, answer: Parameters<PendingInteractions['resolveElicitation']>[1]) => { reached.push(requestId); return live?.resolveElicitation(requestId, answer) ?? false },
  } as unknown as SessionManager
  const ctx = { db, config: { server: { port: 7317, publicUrl: 'https://example.test' }, paths: { data: dir, database, memory: join(dir, 'memory'), worktrees: join(dir, 'worktrees') } } as Config } as AppContext

  const app = Fastify({ logger: { level: 'error' } })
  app.addHook('onRequest', async (request) => {
    request.user = db.select().from(users).where(eq(users.id, 'owner')).get()
  })
  registerErrorHandler(app)
  registerConversationRoutes(app, ctx, { events: new AppEvents(), log, sessions, registry: {} as AgentRegistry, attachments: new AttachmentStore(db, join(dir, 'uploads')), webhooks: {} as WebhookService })
  t.after(() => app.close())

  const open = {
    permission: () => live!.requestPermission({ toolName: 'Bash', input: { command: 'ls' } }, () => {}),
    question: () => live!.requestQuestion([{ id: 'q', header: 'Pick', question: 'Which?', multiSelect: false, allowOther: true, secret: false, options: [] }], () => {}),
    plan: () => live!.requestPlanReview({ plan: 'Do it', followUpOptions: [] }, () => {}),
    elicitation: () => live!.requestElicitation({ serverName: 'srv', mode: 'form', message: 'Token?', url: null, fields: [], title: null }, () => {}),
  }
  const answer = {
    permission: (requestId: string) => app.inject({ method: 'POST', url: `/api/conversations/c/permissions/${requestId}`, payload: { decision: 'allowed', scope: 'once' } }),
    question: (requestId: string) => app.inject({ method: 'POST', url: `/api/conversations/c/questions/${requestId}`, payload: { status: 'cancelled', answers: {} } }),
    plan: (requestId: string) => app.inject({ method: 'POST', url: `/api/conversations/c/plans/${requestId}`, payload: { decision: 'approved', followUpMode: null } }),
    elicitation: (requestId: string) => app.inject({ method: 'POST', url: `/api/conversations/c/elicitations/${requestId}`, payload: { action: 'decline', content: {} } }),
  }
  return { app, log, open, answer, reached, stopRunner: () => { live = null }, runner: () => live! }
}

const KINDS = ['permission', 'question', 'plan', 'elicitation'] as const

async function assertStale(response: Awaited<ReturnType<Awaited<ReturnType<typeof harness>>['answer']['permission']>>, kind: string, why: string) {
  assert.equal(response.statusCode, 400, `${kind}, ${why}: ${response.body}`)
  assert.deepEqual(response.json().error, { code: 'prompt_expired', params: { kind }, message: 'This request is no longer awaiting an answer.' }, `${kind}, ${why}`)
}

test('an open prompt of each kind is answered once, then refused like a prompt that never existed', async (t) => {
  const h = await harness(t)
  for (const kind of KINDS) {
    const requestId = h.open[kind]()
    const first = await h.answer[kind](requestId)
    assert.equal(first.statusCode, 200, `${kind}: ${first.body}`)
    assert.equal(h.log.openPrompts('c').length, 0, `${kind} resolved in the journal`)
    await assertStale(await h.answer[kind](requestId), kind, 'answered twice')
    await assertStale(await h.answer[kind]('never-opened'), kind, 'unknown id')
  }
})

test('a prompt the journal still shows open but no runner holds is refused the same way', async (t) => {
  const h = await harness(t)
  const opened = Object.fromEntries(KINDS.map((kind) => [kind, h.open[kind]()])) as Record<(typeof KINDS)[number], string>
  // The daemon died before expiring them: the journal keeps them open, nobody listens.
  h.stopRunner()
  for (const kind of KINDS) await assertStale(await h.answer[kind](opened[kind]), kind, 'runner gone')
  assert.equal(h.log.openPrompts('c').length, KINDS.length)
})

test('an answer of the wrong kind never reaches the runner', async (t) => {
  const h = await harness(t)
  const question = h.open.question()
  await assertStale(await h.answer.permission(question), 'permission', 'question id')
  assert.deepEqual(h.reached, [])
  assert.deepEqual(h.log.openPrompts('c'), [{ kind: 'question', requestId: question }])
})

test('asking for the session where the agent only knows for good is refused, and the request waits', async (t) => {
  const h = await harness(t)
  const requestId = h.runner().requestPermission({ toolName: 'Bash', input: null, exact: true, suggestions: [
    { id: 'always', label: 'allow_always', scope: 'always', behavior: 'allow' }, { id: 'once', label: 'allow_once', scope: 'once', behavior: 'allow' },
  ] }, () => {})
  const reply = (payload: object) => h.app.inject({ method: 'POST', url: `/api/conversations/c/permissions/${requestId}`, payload: { decision: 'allowed', ...payload } })
  const refused = await reply({ scope: 'session' })
  assert.equal(refused.statusCode, 400, refused.body)
  const choices = '"allow_always" ("always") · "allow_once" ("once")'
  assert.deepEqual(refused.json().error, { code: 'permission_choice_unavailable', message: `The agent offers no such answer, and still waits. Its choices: ${choices}.`, params: { choices } })
  assert.equal(h.log.openPrompts('c').length, 1)

  assert.equal((await reply({ option: 'always' })).statusCode, 200)
  const resolved = h.log.latest('c', ['permission.resolved'], 1)[0]!.event
  assert.deepEqual(resolved, { type: 'permission.resolved', requestId, decision: 'allowed', scope: 'always', option: 'always', decidedBy: 'owner' })
})
