import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { eq, sql } from 'drizzle-orm'
import { acpAgents, appSettings, conversationHandoffs, conversations, events, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { defaultConfigFor, type AgentKind } from '@sillage/protocol'
import { AgentRegistry, ForkError, type AgentAdapter } from '../src/agents/registry.js'
import { canReadConversation } from '../src/conversations/access.js'
import { loadConfig } from '../src/config.js'
import { forkConversation } from '../src/conversations/fork.js'
import { carryConversation } from '../src/conversations/self-handoff.js'
import { AppEvents } from '../src/events/app-events.js'
import { EventLog } from '../src/events/event-log.js'
import { searchMessages } from '../src/search/search-messages.js'
import { fakeAdapter, fakeRunner, makeSessionManager } from './session-support.js'

/**
 * The fork left the conversations route (card 327) so v1 and the MCP can call it. These tests pin
 * what the route did: the copy belongs to whoever forks, keeps only the journal up to the cut, and
 * a native fork goes through the CLI while a CLI without one gets portable context.
 */
async function harness(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'sillage-fork-'))
  const dbPath = join(root, 'test.db')
  const { db, sqlite } = openDatabase(dbPath)
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  for (const id of ['owner', 'member']) db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', isAdmin: false, createdAt: 1 }).run()
  await mkdir(join(root, 'shared'))
  db.insert(projects).values({ id: 'shared', name: 'shared', ownerId: 'owner', visibility: 'shared', workspacePath: join(root, 'shared'), instructionsMode: 'repo', memoryMode: 'native', turnCheckpoints: false, createdAt: 1 }).run()
  const config = loadConfig()
  config.paths = { ...config.paths, data: root, database: dbPath, agents: join(root, 'agents'), memory: join(root, 'memory'), skillLibrary: join(root, 'skills') }
  const cuts: unknown[] = []
  let failFork = false
  const adapters = (['codex', 'copilot'] as const).map((kind) => ({
    ...fakeAdapter(kind, config.paths.agents, (context) => fakeRunner(context)),
    forkCut: (_log: EventLog, _id: string, throughSeq: number) => ({ throughSeq }),
    async fork(target: { agentSessionId: string }, cut: unknown) {
      cuts.push(cut)
      if (failFork) throw new ForkError('The CLI refused the cut.')
      return `${target.agentSessionId}-fork`
    },
  }) as unknown as AgentAdapter)
  const log = new EventLog(db)
  const sessions = makeSessionManager({ db, log, config, registry: new AgentRegistry(adapters) })
  t.after(async () => { await sessions.stopAll(); sqlite.close(); await rm(root, { recursive: true, force: true }) })

  const create = (id: string, agent: AgentKind, extra: Partial<typeof conversations.$inferInsert> = {}) => {
    db.insert(conversations).values({ id, projectId: 'shared', userId: 'owner', agent, config: JSON.stringify(defaultConfigFor(agent)), title: 'Paint', status: 'idle', createdAt: 1, updatedAt: 1, ...extra }).run()
    for (const text of ['Keep the beige office', 'Later choice to leave out']) {
      log.append(id, { type: 'message.completed', messageId: text, role: 'user', parentToolCallId: null, blocks: [{ type: 'text', text }] })
    }
  }
  const row = (id: string) => db.select().from(conversations).where(eq(conversations.id, id)).get()!
  const seqs = (id: string) => db.select({ seq: events.seq }).from(events).where(eq(events.conversationId, id)).all().map((event) => event.seq)
  const deps = { db, log, sessions, events: new AppEvents() }
  return { db, log, sessions, deps, create, row, seqs, cuts, failNextFork: () => { failFork = true } }
}

test('a native fork belongs to the member who forks, keeps the journal up to the cut and nothing of its origin', async (t) => {
  const h = await harness(t)
  h.create('source', 'codex', { agentSessionId: 'native', pinned: true, position: 3, archivedAt: 5, originLabel: 'CI', originTransport: 'mcp', createdByTokenId: 'token' })
  h.create('neighbor', 'codex', { position: -2 })
  const cut = h.seqs('source')[0]!

  const fork = await forkConversation(h.deps, h.row('source'), 'member', { throughSeq: cut })

  assert.deepEqual(h.cuts, [{ throughSeq: cut }])
  assert.equal(h.row(fork.id).userId, 'member')
  assert.equal(fork.userId, 'member')
  assert.equal(fork.projectId, 'shared')
  assert.equal(fork.forkedFromId, 'source')
  assert.equal(fork.agentSessionId, 'native-fork')
  assert.equal(fork.title, 'Paint (branche)')
  assert.equal(fork.titleSetByUser, false)
  assert.equal(fork.status, 'idle')
  assert.equal(fork.pinned, false)
  assert.equal(fork.archivedAt, null)
  assert.equal(fork.originLabel, null)
  assert.equal(fork.originTransport, null)
  assert.equal(fork.createdByTokenId, null)
  // Below every conversation of the project, so it opens at the top of the list.
  assert.equal(fork.position, -3)
  assert.deepEqual(h.seqs(fork.id), [cut])
  assert.equal(fork.lastSeq, cut)
  assert.equal(h.row(fork.id).lastSeq, fork.lastSeq)
  assert.equal(h.db.select().from(conversationHandoffs).where(eq(conversationHandoffs.conversationId, fork.id)).get(), undefined)
})

test('a CLI without native forks gets the retained journal as portable context, under the title asked for', async (t) => {
  const h = await harness(t)
  h.create('source', 'copilot', { instructionsSent: '{"instructions":"digest"}' })
  const cut = h.seqs('source')[0]!

  const fork = await forkConversation(h.deps, h.row('source'), 'owner', { throughSeq: cut, title: 'Try blue' })

  assert.deepEqual(h.cuts, [])
  assert.equal(fork.agentSessionId, null)
  assert.equal(h.row(fork.id).instructionsSent, null, 'its own session has read none of them')
  assert.equal(fork.title, 'Try blue')
  assert.equal(fork.titleSetByUser, true)
  const handoff = h.db.select().from(conversationHandoffs).where(eq(conversationHandoffs.conversationId, fork.id)).get()!
  assert.equal(handoff.fromConversationId, 'source')
  assert.equal(handoff.throughSeq, cut)
  assert.match(handoff.text, /Keep the beige office/)
  assert.doesNotMatch(handoff.text, /Later choice to leave out/)
  // The copied event plus the notice saying where the context comes from.
  assert.equal(fork.lastSeq, cut + 1)
  assert.equal(h.row(fork.id).lastSeq, fork.lastSeq)
  const notice = h.log.read(fork.id, cut, 10).at(-1)!.event
  assert.equal(notice.type, 'agent.notice')
  assert.equal(notice.type === 'agent.notice' && notice.code, 'portable_fork')
})

test('the context of a fork names the added agent it continues, removed since, and never its key', async (t) => {
  const h = await harness(t)
  h.db.insert(acpAgents).values({ key: 'acp-goose', name: 'Goose', source: 'command', launch: '{}', createdAt: 1, updatedAt: 2, removedAt: 2 }).run()
  h.create('source', 'acp-goose')

  const fork = await forkConversation(h.deps, h.row('source'), 'owner', { throughSeq: h.seqs('source')[0]! })

  const { text } = h.db.select().from(conversationHandoffs).where(eq(conversationHandoffs.conversationId, fork.id)).get()!
  assert.match(text, /^# Continuing a conversation with Goose$/m)
  assert.doesNotMatch(text, /acp-/)
})

test('a fork and a new session of the same conversation hand its thread over once, with what it continued', async (t) => {
  const h = await harness(t)
  h.create('source', 'acp-goose')
  h.db.insert(conversationHandoffs).values({ conversationId: 'source', fromConversationId: 'earlier', throughSeq: 7, budgetTokens: 1, text: 'The house has two floors.', createdAt: 1 }).run()
  const context = (id: string) => h.db.select().from(conversationHandoffs).where(eq(conversationHandoffs.conversationId, id)).get()!.text
  const once = (id: string) => {
    for (const words of ['The house has two floors.', 'Keep the beige office', 'Later choice to leave out']) assert.equal(context(id).split(words).length, 2, `${id}: ${words}`)
  }

  assert.equal(carryConversation(h.db, h.log, 'source'), true)
  once('source')
  const fork = await forkConversation(h.deps, h.row('source'), 'owner', { throughSeq: h.row('source').lastSeq })
  once(fork.id)
  // The journal of the fork has the thread of its source.
  assert.equal(carryConversation(h.db, h.log, fork.id), true)
  once(fork.id)
  assert.match(context(fork.id), new RegExp(`id ${fork.id}`))
})

test('a cut past the end or a refusal by the CLI leaves nothing behind', async (t) => {
  const h = await harness(t)
  h.create('source', 'codex', { agentSessionId: 'native' })
  const before = h.db.select().from(conversations).all().length

  await assert.rejects(
    forkConversation(h.deps, h.row('source'), 'owner', { throughSeq: h.row('source').lastSeq + 1 }),
    { status: 400, code: 'fork_point_unknown' },
  )
  h.failNextFork()
  await assert.rejects(
    forkConversation(h.deps, h.row('source'), 'owner', { throughSeq: h.row('source').lastSeq }),
    { status: 400, code: 'fork_failed', message: 'The CLI refused the cut.' },
  )
  assert.equal(h.db.select().from(conversations).all().length, before)
})

test('a fork takes its list excerpt, unread marker and live counts from the retained prefix, not the source row', async (t) => {
  const h = await harness(t)
  // Background work and a loop running in the source, which a fork does not inherit.
  h.create('source', 'codex', { agentSessionId: 'native', backgroundCount: 2, loopCount: 1 })
  h.log.append('source', { type: 'message.completed', messageId: 'answer', role: 'assistant', parentToolCallId: null, blocks: [{ type: 'text', text: 'Beige it is' }] })
  // A sub-agent's message has no place in the session list.
  h.log.append('source', { type: 'message.completed', messageId: 'side', role: 'assistant', parentToolCallId: 'task-1', blocks: [{ type: 'text', text: 'Sub-agent notes' }] })
  const cut = h.log.append('source', { type: 'turn.completed', stopReason: 'end_turn', costUsd: 0, inputTokens: 0, outputTokens: 0, durationMs: 0 } as never).seq
  // Past the cut: a later message and a request that marks the source unread.
  h.log.append('source', { type: 'message.completed', messageId: 'later', role: 'assistant', parentToolCallId: null, blocks: [{ type: 'text', text: 'Painted it green' }] })
  h.log.append('source', { type: 'permission.requested', requestId: 'p1', toolName: 'Bash', input: { command: 'ls' } } as never)
  const source = h.row('source')
  assert.equal(source.lastExcerpt, 'Painted it green')
  assert.ok(source.lastNotableSeq > cut)

  const fork = await forkConversation(h.deps, source, 'member', { throughSeq: cut })

  const stored = h.row(fork.id)
  assert.deepEqual(fork, stored, 'the fork returned is the row as stored')
  assert.equal(stored.lastExcerpt, 'Beige it is')
  assert.equal(stored.lastExcerptRole, 'assistant')
  assert.equal(stored.lastNotableSeq, cut, 'the copied turn end, not the source request past the cut')
  assert.equal(stored.backgroundCount, 0)
  assert.equal(stored.loopCount, 0)
})

/** A source long enough for several slices of the journal copy (1,000 rows each). */
function longSource(h: Awaited<ReturnType<typeof harness>>) {
  h.create('source', 'codex', { agentSessionId: 'native' })
  h.log.appendBatch('source', Array.from({ length: 2500 }, (_, index) => ({
    ts: 10 + index,
    event: { type: 'message.completed', messageId: `step${index}`, role: 'assistant', parentToolCallId: null, blocks: [{ type: 'text', text: `Beige wall, coat ${index}` }] },
  })))
  return h.row('source')
}

/** Journal rows without a conversation: a fork's copy in progress, under the id it will have. */
const copying = (h: Awaited<ReturnType<typeof harness>>) =>
  h.db.all<{ id: string }>(sql`SELECT DISTINCT conversation_id AS id FROM events WHERE conversation_id NOT IN (SELECT id FROM conversations)`).map((row) => row.id)

async function midCopy(h: Awaited<ReturnType<typeof harness>>, fork: Promise<unknown>): Promise<string> {
  let settled = false
  void fork.then(() => { settled = true }, () => { settled = true })
  while (copying(h).length === 0 && !settled) await new Promise((resolve) => setImmediate(resolve))
  assert.equal(settled, false, 'the copy ended before it could be seen')
  return copying(h)[0]!
}

test('a fork stays out of lists, search and reads until its whole journal is copied', async (t) => {
  const h = await harness(t)
  const source = longSource(h)
  const listed = () => h.db.select({ id: conversations.id }).from(conversations).all().map((row) => row.id).sort()
  const before = listed()

  const forking = forkConversation(h.deps, source, 'member', { throughSeq: source.lastSeq })
  const id = await midCopy(h, forking)
  assert.ok(h.seqs(id).length < source.lastSeq, 'part of the journal is written')
  assert.deepEqual(listed(), before, 'no row to list yet')
  assert.ok(searchMessages(h.db, 'member', 'beige', 10_000).every((hit) => hit.conversationId === 'source'), 'search finds the source only')
  assert.equal(canReadConversation(h.db, id, 'member'), false, 'nor can a reader or the hub open it')

  const fork = await forking
  assert.equal(fork.id, id)
  assert.equal(fork.lastSeq, source.lastSeq)
  assert.equal(h.seqs(fork.id).length, source.lastSeq)
  assert.ok(searchMessages(h.db, 'member', 'beige', 10_000).some((hit) => hit.conversationId === fork.id))
  assert.equal(canReadConversation(h.db, id, 'member'), true)
})

test('a daemon stopping mid-copy answers 503 and leaves no fork, no journal rows and no record', async (t) => {
  const h = await harness(t)
  const source = longSource(h)
  const before = h.db.select().from(conversations).all().length

  const forking = forkConversation(h.deps, source, 'member', { throughSeq: source.lastSeq })
  await midCopy(h, forking)
  await h.log.stopCopies()
  await assert.rejects(forking, { status: 503, code: 'fork_interrupted' })

  assert.equal(h.db.select().from(conversations).all().length, before)
  assert.deepEqual(copying(h), [])
  assert.equal(h.db.select().from(conversationHandoffs).all().length, 0)
  assert.equal(h.db.select().from(appSettings).all().filter((row) => row.key.startsWith('forkCopy:')).length, 0)
})
