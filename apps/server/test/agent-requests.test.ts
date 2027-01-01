import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import {
  agentRequests,
  cardNotes,
  cardRefs,
  cardRelations,
  cardTagLinks,
  cardTags,
  cards,
  conversations,
  events,
  openDatabase,
  previewLabels,
  projects,
  runMigrations,
  topics,
  userSettings,
  users,
} from '@sillage/db'
import { parseSessionMessage, type AgentConfig, type AgentModelDto } from '@sillage/protocol'
import type { AgentRegistry } from '../src/agents/registry.js'
import { AppEvents } from '../src/events/app-events.js'
import { EventLog } from '../src/events/event-log.js'
import type { Config } from '../src/config.js'
import type { SessionManager } from '../src/sessions/session-manager.js'
import { AgentRequests, matchEffort, matchModel } from '../src/sessions/agent-requests.js'
import { adoptSessionTitle } from '../src/conversations/title.js'
import { liveSessionContext, projectOverview } from '../src/agents/overview.js'
import { recordSeen, seenPreviews } from '../src/previews/targets.js'
import { createTopic } from '../src/topics/topics.js'

const model = (value: string, displayName: string, efforts: string[], isDefault = false): AgentModelDto => ({
  value,
  displayName,
  description: '',
  hint: null,
  isDefault,
  efforts: efforts.map((effort) => ({ value: effort, label: effort, hint: null })),
  defaultEffort: efforts.includes('medium') ? 'medium' : (efforts[0] ?? null),
  supportsFastMode: false,
})

const CATALOG: Record<string, AgentModelDto[]> = {
  claude: [
    model('default', 'Default', ['low', 'medium', 'high', 'xhigh', 'max'], true),
    model('opus', 'Opus', ['low', 'medium', 'high', 'xhigh', 'max']),
  ],
  codex: [
    model('gpt-5.5', 'GPT-5.5', ['low', 'medium', 'high', 'xhigh'], true),
    model('astra-1', 'Astra', ['low', 'medium', 'high']),
  ],
}

async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-agent-requests-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const dbPath = join(dir, 'test.sqlite')
  const { db, sqlite } = openDatabase(dbPath)
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())

  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'owner', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'project', name: 'project', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  const conversation = (id: string, agent: 'claude' | 'codex' = 'claude') =>
    db.insert(conversations).values({
      id, projectId: 'project', userId: 'owner', title: `Session ${id}`, agent, config: '{}', status: 'running',
      createdAt: 1, updatedAt: Date.now(),
    }).run()

  const sent: { to: string; text: string }[] = []
  const gestures: string[] = []
  const titleEvents: { conversationId: string; title: string }[] = []
  const events = new AppEvents()
  events.on('title', (event) => titleEvents.push(event))
  let steerWorks = false
  const sessions = {
    async sendMessage(to: string, _id: string, text: string) {
      sent.push({ to, text })
    },
    async steer(to: string, _id: string, text: string) {
      if (!steerWorks) return false
      gestures.push(`steer ${to}: ${text}`)
      return true
    },
    async interrupt(to: string) {
      gestures.push(`interrupt ${to}`)
    },
    resolvePermission(to: string, requestId: string, decision: { decision: string; scope: string; option?: string }) {
      gestures.push(`permission ${to} ${requestId} ${[decision.decision, decision.scope, decision.option].filter(Boolean).join('/')}`)
      return true
    },
    async answerQuestion(to: string, requestId: string, answer: { answers: Record<string, string[]> }) {
      gestures.push(`answer ${to} ${requestId} ${JSON.stringify(answer.answers)}`)
      return true
    },
    modelsFor: (_userId: string, config: AgentConfig) => registry.adapter(config.agent).models(),
  } as unknown as SessionManager
  // Per-CLI catalog latency, standing in for a cold probe that boots a CLI.
  const catalogDelay: Record<string, number> = {}
  const registry = {
    adapter: (agent: string) => ({
      models: async () => {
        if (catalogDelay[agent]) await new Promise((done) => setTimeout(done, catalogDelay[agent]))
        return { models: CATALOG[agent] }
      },
      // CLI substitutes its model for empty model names, like the real adapter.
      resolveDefaults: async (config: AgentConfig) =>
        config.model ? config : { ...config, model: CATALOG[agent]?.[0]?.value ?? '' },
    }),
  } as unknown as AgentRegistry
  const config = { paths: { worktrees: join(dir, 'worktrees'), data: join(dir, 'data') }, server: { port: 7317 } } as unknown as Config
  const log = new EventLog(db)
  const requests = new AgentRequests({ db, config }, { sessions, registry, events, log })

  /** Calls the real MCP server while the daemon sweeps. Empty `from` uses global mode as `owner`, with the project passed explicitly. */
  const mcp = async (from: string, name: string, args: object, project = 'project') => {
    const env = from
      ? { SILLAGE_MCP_PROJECT: project, SILLAGE_MCP_CONVERSATION: from }
      : { SILLAGE_MCP_USER: 'owner' }
    const child = spawn(process.execPath, [fileURLToPath(new URL('../src/mcp/sillage-mcp.mjs', import.meta.url))], {
      env: { ...process.env, SILLAGE_MCP_DB: dbPath, ...env },
    })
    let stdout = ''
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString() })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) + '\n')

    const deadline = Date.now() + 10000
    while (!stdout.includes('\n') && Date.now() < deadline) {
      await requests.sweep()
      await new Promise((done) => setTimeout(done, 50))
    }
    child.kill()
    return JSON.parse(stdout).result as { content: { text: string }[]; isError?: boolean }
  }

  return { db, dir, requests, conversation, mcp, sent, gestures, log, events, titleEvents, setSteer: (value: boolean) => { steerWorks = value }, setCatalogDelay: (agent: string, ms: number) => { catalogDelay[agent] = ms } }
}

test('an owner session attaches a disk folder for every project member', async (t) => {
  const { db, dir, conversation, mcp, events } = await harness(t)
  conversation('owner-session')
  conversation('member-session')
  db.insert(users).values({ id: 'other', username: 'other', displayName: 'Other', isAdmin: true, passwordHash: '', createdAt: 1 }).run()
  db.update(conversations).set({ userId: 'other' }).where(eq(conversations.id, 'member-session')).run()
  db.update(projects).set({ visibility: 'shared' }).where(eq(projects.id, 'project')).run()

  const folder = join(dir, 'experiment')
  await mkdir(folder)
  let refreshes = 0
  events.on('listsChanged', () => { refreshes++ })
  assert.equal((await mcp('member-session', 'attach_project_folder', { path: folder })).isError, true)
  assert.equal((await mcp('', 'attach_project_folder', { project: 'project', path: folder })).isError, true)
  assert.equal((await mcp('owner-session', 'attach_project_folder', { path: join(dir, 'missing') })).isError, true)
  for (const path of [folder, folder + '/.']) {
    const attached = await mcp('owner-session', 'attach_project_folder', { path })
    assert.ok(!attached.isError, attached.content[0]?.text)
  }
  assert.ok(refreshes > 0)
  const listed = await mcp('member-session', 'list_project_folders', {})
  assert.equal(listed.content[0]?.text, await realpath(folder))
  db.update(projects).set({ visibility: 'private' }).where(eq(projects.id, 'project')).run()
  assert.equal((await mcp('member-session', 'list_project_folders', {})).isError, true)
})

test('a request a previous daemon claimed is closed as interrupted, never run again', async (t) => {
  const { db, requests, conversation } = await harness(t)
  conversation('a')
  db.insert(agentRequests).values({
    id: 'cut', projectId: 'project', conversationId: 'a', kind: 'rename_session',
    payload: JSON.stringify({ title: 'Renamed after the restart' }), createdAt: Date.now(), claimedAt: Date.now(),
  }).run()
  db.insert(agentRequests).values({
    id: 'waiting', projectId: 'project', conversationId: 'a', kind: 'rename_session',
    payload: JSON.stringify({ title: 'Picked up after the restart' }), createdAt: Date.now(),
  }).run()

  requests.start()
  t.after(() => requests.stop())
  const cut = db.select().from(agentRequests).where(eq(agentRequests.id, 'cut')).get()!
  assert.ok(cut.settledAt)
  assert.equal(cut.isError, true)
  assert.match(cut.result ?? '', /Interrupted/)

  await requests.sweep()
  // The interrupted one stays undone; the one nobody had claimed runs normally.
  assert.equal(db.select().from(conversations).where(eq(conversations.id, 'a')).get()!.title, 'Picked up after the restart')
  assert.ok(db.select().from(agentRequests).where(eq(agentRequests.id, 'waiting')).get()!.claimedAt)
})

test('a request kind this daemon does not know is refused by name, not answered with the model catalog', async (t) => {
  const { db, requests, conversation } = await harness(t)
  conversation('a')
  db.insert(agentRequests).values({
    id: 'unknown', projectId: 'project', conversationId: 'a', kind: 'summon_dragon' as never, payload: '{}', createdAt: Date.now(),
  }).run()
  await requests.sweep()
  const row = db.select().from(agentRequests).where(eq(agentRequests.id, 'unknown')).get()!
  assert.equal(row.isError, true)
  assert.match(row.result ?? '', /does not handle “summon_dragon”/)
})

test('a caller that stops waiting withdraws an unclaimed request, so a retry cannot run it twice', async (t) => {
  const { db, dir, requests, conversation } = await harness(t)
  conversation('a')
  // No sweep while the tool waits: the daemon is busy or restarting.
  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/mcp/sillage-mcp.mjs', import.meta.url))], {
    env: { ...process.env, SILLAGE_MCP_DB: join(dir, 'test.sqlite'), SILLAGE_MCP_PROJECT: 'project', SILLAGE_MCP_CONVERSATION: 'a', SILLAGE_MCP_REQUEST_WAIT_MS: '300' },
  })
  let stdout = ''
  child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString() })
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'rename_session', arguments: { title: 'Too late' } } }) + '\n')
  const deadline = Date.now() + 10000
  while (!stdout.includes('\n') && Date.now() < deadline) await new Promise((done) => setTimeout(done, 50))
  child.kill()
  const reply = JSON.parse(stdout).result as { content: { text: string }[]; isError?: boolean }
  assert.equal(reply.isError, true)
  assert.match(reply.content[0]!.text, /cancelled and nothing happened/)

  await requests.sweep()
  assert.equal(db.select().from(conversations).where(eq(conversations.id, 'a')).get()!.title, 'Session a')
  assert.match(db.select().from(agentRequests).get()!.result ?? '', /Cancelled/)
})

test('an agent names only its own session and broadcasts the title without changing its activity', async (t) => {
  const { db, conversation, mcp, titleEvents, events } = await harness(t)
  conversation('self')
  conversation('peer')
  const before = db.select().from(conversations).where(eq(conversations.id, 'self')).get()!
  const renamed = await mcp('self', 'rename_session', { title: '  Refonte de la sidebar  ' })
  assert.equal(renamed.isError, undefined, renamed.content[0]?.text)
  const current = db.select().from(conversations).where(eq(conversations.id, 'self')).get()!
  assert.equal(current.title, 'Refonte de la sidebar')
  assert.equal(current.titleSetByAgent, true)
  assert.equal(current.titleSetByUser, false)
  assert.equal(current.updatedAt, before.updatedAt)
  assert.deepEqual(titleEvents, [{ conversationId: 'self', title: current.title }])
  assert.equal(adoptSessionTitle(db, events, 'self', 'Native CLI summary', 'cli'), 'protected')
  await mcp('self', 'rename_session', { title: current.title })
  assert.equal(titleEvents.length, 1)

  for (const args of [{ title: '' }, { title: 'x'.repeat(61) }, { title: 'Two\nlines' }, { title: 'Bad\u0000title' }, { title: 'Peer', session: 'peer' }]) {
    assert.equal((await mcp('self', 'rename_session', args)).isError, true, JSON.stringify(args))
  }
  assert.equal(db.select().from(conversations).where(eq(conversations.id, 'peer')).get()?.title, 'Session peer')
  assert.equal(db.select().from(conversations).where(eq(conversations.id, 'self')).get()?.title, current.title)
  const changedSubject = await mcp('self', 'rename_session', { title: 'Corriger la connexion' })
  assert.equal(changedSubject.isError, undefined)
  assert.equal(titleEvents.at(-1)?.title, 'Corriger la connexion')
  assert.equal((await mcp('', 'rename_session', { project: 'project', title: 'Global' })).isError, true)
})

test('an agent titles or hides its own dev servers, keeping what it does not restate', async (t) => {
  const { db, conversation, mcp } = await harness(t)
  conversation('self')
  const label = () => db.select().from(previewLabels).all().map(({ conversationId, port, title, hidden }) => ({ conversationId, port, title, hidden }))
  const pathOf = () => db.select().from(previewLabels).get()?.path

  const titled = await mcp('self', 'describe_preview', { port: 54_321, title: '  Maquette de la sidebar  ' })
  assert.equal(titled.isError, undefined, titled.content[0]?.text)
  // Nothing listens there in the test: the label waits for the server.
  assert.match(titled.content[0]!.text, /“Maquette de la sidebar”.*applies once it does/)
  assert.deepEqual(label(), [{ conversationId: 'self', port: 54_321, title: 'Maquette de la sidebar', hidden: false }])

  await mcp('self', 'describe_preview', { port: 54_321, show: false })
  assert.deepEqual(label(), [{ conversationId: 'self', port: 54_321, title: 'Maquette de la sidebar', hidden: true }])
  await mcp('self', 'describe_preview', { port: 54_321, title: 'API' })
  assert.deepEqual(label(), [{ conversationId: 'self', port: 54_321, title: 'API', hidden: true }])

  // A page to open, kept by later calls that do not restate it; `/` returns to the root.
  assert.match((await mcp('self', 'describe_preview', { port: 54_321, path: '/settings?tab=2', show: true })).content[0]!.text, /on \/settings\?tab=2/)
  await mcp('self', 'describe_preview', { port: 54_321, title: 'Réglages' })
  assert.equal(pathOf(), '/settings?tab=2')
  await mcp('self', 'describe_preview', { port: 54_321, path: '/' })
  assert.equal(pathOf(), null)
  // Nothing listened: no "stopped" line will claim it ran.
  assert.equal(db.select().from(previewLabels).get()?.seenAt, null)

  for (const args of [{}, { port: 0 }, { port: 70_000 }, { port: '5173' }, { port: 5173, title: '' }, { port: 5173, title: 'x'.repeat(61) }, { port: 5173, show: 'no' }, { port: 5173, path: 'settings' }, { port: 5173, path: '//evil.example' }, { port: 5173, path: '/\\evil.example' }, { port: 5173, path: '/a b' }]) {
    assert.equal((await mcp('self', 'describe_preview', args)).isError, true, JSON.stringify(args))
  }
  // A sessionless client has no thread to present a server in.
  assert.equal((await mcp('', 'describe_preview', { project: 'project', port: 5173 })).isError, true)
  assert.equal(label().length, 1)

  // The thread shows a server once the agent names it: presenting one without a title is refused,
  // while taking an untitled one away is fine.
  const untitled = await mcp('self', 'describe_preview', { port: 6000, path: '/demo' })
  assert.equal(untitled.isError, true)
  assert.match(untitled.content[0]!.text, /title/)
  assert.equal(label().length, 1)
  assert.equal((await mcp('self', 'describe_preview', { port: 6001, show: false })).isError, undefined)
})

test('only titled servers leave a "stopped" line once seen', async (t) => {
  const { db, conversation, mcp } = await harness(t)
  conversation('self')
  const target = (port: number) => ({ port, label: 'node', command: null, projectId: 'project', conversationId: 'self', conversationTitle: null, title: null, path: null, hidden: false, address: null, stopId: null })
  await mcp('self', 'describe_preview', { port: 5173, title: 'Maquette' })
  await mcp('self', 'describe_preview', { port: 8080, title: 'API', show: false })
  // Seen listening: the titled app, a hidden API, and throwaway helpers the agent never described.
  recordSeen({ db }, [target(5173), target(8080), target(3001), target(45_421)])
  assert.equal(db.select().from(previewLabels).all().filter((row) => row.seenAt !== null).length, 4)
  assert.deepEqual(seenPreviews({ db }, 'self'), [{ port: 5173, title: 'Maquette' }])
  // Titling a helper later brings its line back.
  await mcp('self', 'describe_preview', { port: 3001, title: 'Rendu du film' })
  assert.deepEqual(seenPreviews({ db }, 'self'), [{ port: 3001, title: 'Rendu du film' }, { port: 5173, title: 'Maquette' }])
})

test('human titles win over both explicit agent titles and delayed native CLI suggestions', async (t) => {
  const { db, conversation, mcp, events, titleEvents } = await harness(t)
  conversation('self')
  assert.equal(adoptSessionTitle(db, events, 'self', 'Native summary', 'cli'), 'updated')
  // Claiming an identical provisional title must still protect it from native summaries.
  await mcp('self', 'rename_session', { title: 'Native summary' })
  assert.equal(db.select().from(conversations).get()?.titleSetByAgent, true)
  db.update(conversations).set({ title: 'Mon titre personnel', titleSetByUser: true, titleSetByAgent: false }).run()
  titleEvents.length = 0
  const denied = await mcp('self', 'rename_session', { title: 'Agent title' })
  assert.equal(denied.isError, undefined)
  assert.match(denied.content[0]!.text, /user chose the title/)
  assert.equal(adoptSessionTitle(db, events, 'self', 'Late CLI summary', 'cli'), 'protected')
  assert.equal(db.select().from(conversations).get()?.title, 'Mon titre personnel')
  assert.deepEqual(titleEvents, [])
  assert.equal(adoptSessionTitle(db, events, 'deleted', 'Late summary', 'cli'), 'missing')
})

test('every CLI receives a naming instruction, respecting manual titles and disabled MCP', async (t) => {
  const { db, conversation, events } = await harness(t)
  conversation('self')
  const overview = (sillageMcp = true) => liveSessionContext(db, { projectId: 'project', conversationId: 'self', sillageMcp, activity: sillageMcp }) ?? ''
  for (const agent of ['claude', 'codex', 'opencode', 'grok'] as const) {
    db.update(conversations).set({ agent }).run()
    assert.match(overview(), /call the `sillage` server's `rename_session`/)
  }
  assert.doesNotMatch(overview(false), /rename_session/)
  adoptSessionTitle(db, events, 'self', 'Refonte de la sidebar', 'agent')
  assert.match(overview(), /Keep it unless the main subject changes/)
  db.update(conversations).set({ titleSetByUser: true }).run()
  assert.doesNotMatch(overview(), /rename_session/)
})

test('the system-prompt overview stays identical while titles and neighbors change, so resumes hit the prompt cache', async (t) => {
  const { db, conversation, events } = await harness(t)
  conversation('self')
  const stable = () => projectOverview(db, { projectId: 'project', conversationId: 'self', sillageMcp: true })
  const before = stable()
  adoptSessionTitle(db, events, 'self', 'Refonte de la sidebar', 'agent')
  conversation('neighbor')
  db.update(conversations).set({ status: 'running', updatedAt: Date.now() }).where(eq(conversations.id, 'neighbor')).run()
  assert.equal(stable(), before)
  // The moving part carries what changed instead.
  const live = liveSessionContext(db, { projectId: 'project', conversationId: 'self', sillageMcp: true, activity: true }) ?? ''
  assert.match(live, /1 currently working/)
  assert.match(live, /Keep it unless the main subject changes/)
})

test('matchModel finds a model by the name the user says, and never guesses between two', () => {
  assert.equal(matchModel(CATALOG.codex!, 'Astra')?.value, 'astra-1')
  assert.equal(matchModel(CATALOG.codex!, 'gpt-5.5')?.value, 'gpt-5.5')
  assert.equal(matchModel(CATALOG.codex!, 'astr')?.value, 'astra-1')
  assert.equal(matchModel(CATALOG.claude!, 'u'), null)
  assert.equal(matchModel(CATALOG.codex!, 'nope'), null)
})

test('matchEffort maps max to the highest level the model accepts', () => {
  assert.equal(matchEffort(['low', 'medium', 'high', 'xhigh'], 'max'), 'xhigh')
  assert.equal(matchEffort(['low', 'medium', 'high', 'xhigh', 'max'], 'max'), 'max')
  assert.equal(matchEffort(['low', 'medium'], 'high'), null)
})

test('start_session launches a session with the requested CLI, model and effort', async (t) => {
  const { db, conversation, mcp, sent } = await harness(t)
  conversation('parent')

  const result = await mcp('parent', 'start_session', {
    prompt: 'Corriger le titre tronqué dans la sidebar.',
    agent: 'codex',
    model: 'Astra',
    effort: 'max',
  })
  assert.equal(result.isError, undefined, result.content[0]?.text)
  assert.match(result.content[0]!.text, /Session started/)

  const request = db.select().from(agentRequests).get()!
  const launched = db.select().from(conversations).where(eq(conversations.id, request.launchedConversationId!)).get()!
  assert.equal(launched.agent, 'codex')
  assert.equal(launched.title, 'Corriger le titre tronqué dans la sidebar.')
  assert.equal(launched.originTransport, null)
  assert.equal(launched.titleSetByUser, false)
  const config = JSON.parse(launched.config) as AgentConfig
  assert.equal(config.model, 'astra-1')
  assert.equal(config.agent === 'codex' && config.reasoningEffort, 'high')

  // Missions arrive enveloped and signed by delegating sessions.
  const envelope = parseSessionMessage(sent[0]!.text)
  assert.equal(sent[0]!.to, launched.id)
  assert.equal(envelope?.kind, 'launch')
  assert.equal(envelope?.from, 'parent')
  assert.equal(envelope?.body, 'Corriger le titre tronqué dans la sidebar.')
})

test('start_session names the models that exist when asked for one that does not', async (t) => {
  const { conversation, mcp } = await harness(t)
  conversation('parent')

  const result = await mcp('parent', 'start_session', { prompt: 'x', agent: 'codex', model: 'gpt-9' })
  assert.equal(result.isError, true)
  assert.match(result.content[0]!.text, /astra-1 \(Astra\)/)
})

test('start_session links a card and moves it to in progress', async (t) => {
  const { db, conversation, mcp } = await harness(t)
  conversation('parent')
  db.insert(cards).values({
    id: 'card', projectId: 'project', number: 7, title: 'Bug', description: '', column: 'todo',
    position: 1, createdBy: 'owner', createdAt: 1, updatedAt: 1,
  }).run()

  const result = await mcp('parent', 'start_session', { prompt: 'Traiter la carte.', card: 7 })
  assert.match(result.content[0]!.text, /card:7/)
  assert.equal(db.select().from(cards).get()?.column, 'in_progress')
  const request = db.select().from(agentRequests).get()!
  assert.equal(db.select().from(conversations).where(eq(conversations.id, request.launchedConversationId!)).get()?.cardId, 'card')
})

test('start_session refuses deep launch chains but not many launches from one session', async (t) => {
  const { db, conversation, mcp } = await harness(t)
  for (const id of ['root', 'child', 'grandchild']) conversation(id)
  const launched = (from: string, to: string | null, at = Date.now()) =>
    db.insert(agentRequests).values({
      id: `${from}-${to ?? Math.random()}`, projectId: 'project', conversationId: from, kind: 'start_session',
      payload: '{}', createdAt: at, settledAt: at, result: 'ok', isError: false, launchedConversationId: to,
    }).run()
  launched('root', 'child')
  launched('child', 'grandchild')

  const deep = await mcp('grandchild', 'start_session', { prompt: 'encore' })
  assert.equal(deep.isError, true)
  assert.match(deep.content[0]!.text, /Launch chains/)

  for (let i = 0; i < 20; i++) launched('root', null)
  const many = await mcp('root', 'start_session', { prompt: 'encore une' })
  assert.equal(many.isError, undefined, many.content[0]?.text)
})

test('create_card opens a todo card and says which session opened it', async (t) => {
  const { db, conversation, mcp } = await harness(t)
  conversation('parent')

  const result = await mcp('parent', 'create_card', { title: 'Titre tronqué', description: 'Voir la sidebar.' })
  assert.equal(result.isError, undefined, result.content[0]?.text)
  const card = db.select().from(cards).get()!
  assert.equal(card.number, 1)
  assert.equal(card.column, 'todo')
  assert.equal(db.select().from(cardNotes).get()?.conversationId, 'parent')
})

test('a global MCP client launches sessions and opens cards in the name of its account', async (t) => {
  const { db, mcp, sent } = await harness(t)

  const launch = await mcp('', 'start_session', { project: 'project', prompt: 'Relire la doc.', agent: 'codex' })
  assert.equal(launch.isError, undefined, launch.content[0]?.text)
  assert.match(launch.content[0]!.text, /decline extra tool permissions without waiting/)
  const request = db.select().from(agentRequests).get()!
  assert.equal(request.conversationId, '')
  assert.equal(request.userId, 'owner')
  const launched = db.select().from(conversations).where(eq(conversations.id, request.launchedConversationId!)).get()!
  assert.equal(launched.userId, 'owner')
  assert.equal(launched.agent, 'codex')
  assert.equal(launched.originLabel, 'MCP (stdio)')
  assert.equal(launched.originTransport, 'mcp')
  assert.equal(launched.createdByTokenId, null)
  // Without source sessions, missions arrive bare rather than with dangling envelopes.
  assert.equal(sent[0]!.text, 'Relire la doc.')
  assert.equal(parseSessionMessage(sent[0]!.text), null)

  const created = await mcp('', 'create_card', { project: 'project', title: 'Doc à relire' })
  assert.equal(created.isError, undefined, created.content[0]?.text)
  const card = db.select().from(cards).get()!
  assert.equal(card.createdBy, 'owner')
  assert.equal(db.select().from(cardNotes).all().length, 0)

  const decision = await mcp('', 'request_decision', { project: 'project', question: 'Quoi ?' })
  assert.equal(decision.isError, true)
})

test('a global MCP client writes to, steers, interrupts and answers its own sessions', async (t) => {
  const { db, conversation, mcp, sent, gestures, log, setSteer } = await harness(t)
  conversation('idle-one')
  conversation('busy-one')
  db.update(conversations).set({ status: 'idle' }).where(eq(conversations.id, 'idle-one')).run()
  db.insert(users).values({ id: 'other', username: 'other', displayName: 'other', passwordHash: '', createdAt: 1 }).run()
  db.insert(conversations).values({
    id: 'theirs', projectId: 'project', userId: 'other', title: 'Not mine', agent: 'claude', config: '{}', status: 'idle',
    createdAt: 1, updatedAt: Date.now(),
  }).run()

  // Sessions cannot use these actions: they have send_session_message.
  assert.equal((await mcp('busy-one', 'message_session', { session: 'idle-one', body: 'x' })).isError, true)
  // Other accounts' sessions do not exist for this client.
  assert.equal((await mcp('', 'message_session', { project: 'project', session: 'theirs', body: 'x' })).isError, true)
  assert.equal((await mcp('', 'message_session', { project: 'project', session: 'idle-one', body: '' })).isError, true)

  const idle = await mcp('', 'message_session', { project: 'project', session: 'idle-one', body: 'Reprends.' })
  assert.match(idle.content[0]!.text, /resuming/)
  const busy = await mcp('', 'message_session', { project: 'project', session: 'busy-one', body: 'Plus tard.' })
  assert.match(busy.content[0]!.text, /queued/)
  assert.deepEqual(sent.map((entry) => entry.text), ['Reprends.', 'Plus tard.'])

  const missed = await mcp('', 'steer_session', { project: 'project', session: 'busy-one', body: 'Arrête les tests.' })
  assert.match(missed.content[0]!.text, /ordinary message/)
  assert.equal(sent.at(-1)!.text, 'Arrête les tests.')
  setSteer(true)
  const steered = await mcp('', 'steer_session', { project: 'project', session: 'busy-one', body: 'Vraiment.' })
  assert.match(steered.content[0]!.text, /steered/)
  assert.equal(gestures.at(-1), 'steer busy-one: Vraiment.')

  assert.match((await mcp('', 'interrupt_session', { project: 'project', session: 'idle-one' })).content[0]!.text, /nothing to interrupt/)
  assert.match((await mcp('', 'interrupt_session', { project: 'project', session: 'busy-one' })).content[0]!.text, /interrupted/)
  assert.equal(gestures.at(-1), 'interrupt busy-one')

  // Without open requests there is nothing to answer; otherwise responses follow request types.
  assert.equal((await mcp('', 'reply_session', { project: 'project', session: 'busy-one', decision: 'allowed' })).isError, true)
  log.append('busy-one', { type: 'permission.requested', requestId: 'perm-1', toolName: 'Bash', input: { command: 'rm -rf dist' } } as never)
  const wrong = await mcp('', 'reply_session', { project: 'project', session: 'busy-one', answers: { q: ['x'] } })
  assert.equal(wrong.isError, true)
  const allowed = await mcp('', 'reply_session', { project: 'project', session: 'busy-one', decision: 'allowed', scope: 'session' })
  assert.equal(allowed.isError, undefined, allowed.content[0]?.text)
  assert.equal(gestures.at(-1), 'permission busy-one perm-1 allowed/session')
  await mcp('', 'reply_session', { project: 'project', session: 'busy-one', decision: 'allowed', option: 'proceed_always_user' })
  assert.equal(gestures.at(-1), 'permission busy-one perm-1 allowed/once/proceed_always_user')
  log.append('busy-one', { type: 'permission.resolved', requestId: 'perm-1', decision: 'allowed', decidedBy: 'owner' } as never)
  log.append('busy-one', { type: 'question.requested', requestId: 'q-1', questions: [{ id: 'color', header: 'Couleur', question: 'Laquelle ?', options: [{ label: 'bleu', description: '' }], multiSelect: false, allowOther: false }] } as never)
  const answered = await mcp('', 'reply_session', { project: 'project', session: 'busy-one', request_id: 'q-1', answers: { color: ['bleu'] } })
  assert.equal(answered.isError, undefined, answered.content[0]?.text)
  assert.equal(gestures.at(-1), 'answer busy-one q-1 {"color":["bleu"]}')
})

test('list_models shows the catalog and the defaults a launch would use', async (t) => {
  const { conversation, mcp } = await harness(t)
  conversation('parent')

  const result = await mcp('parent', 'list_models', { agent: 'codex' })
  assert.match(result.content[0]!.text, /defaults: model gpt-5\.5/)
  assert.match(result.content[0]!.text, /`astra-1` \(Astra\)/)
})

test('any project session can edit a card and add notes without being attached', async (t) => {
  const { db, conversation, mcp } = await harness(t)
  conversation('author')
  conversation('editor', 'codex')
  await mcp('author', 'create_card', { title: 'Initial', description: 'À compléter' })
  await mcp('author', 'create_card', { title: 'Référence' })
  const edited = await mcp('editor', 'update_card', { number: 1, title: 'Corrigé', description: 'Voir card:2, PR #1' })
  assert.equal(edited.isError, undefined, edited.content[0]?.text)
  const card = db.select().from(cards).where(eq(cards.number, 1)).get()!
  assert.equal(card.title, 'Corrigé')
  assert.equal(card.description, 'Voir card:2, PR #1')
  assert.equal(db.select().from(cardRefs).all().length, 1)
  const noted = await mcp('editor', 'add_card_note', { number: 1, body: 'Complément' })
  assert.equal(noted.isError, undefined, noted.content[0]?.text)
  assert.ok(db.select().from(cardNotes).all().some(n => n.body === 'Complément' && n.conversationId === 'editor'))
  assert.equal(db.select().from(conversations).where(eq(conversations.id, 'editor')).get()!.cardId, null)
  const cleared = await mcp('editor', 'update_card', { number: 1, description: '' })
  assert.equal(cleared.isError, undefined)
  assert.equal(db.select().from(cardRefs).all().length, 0)
  assert.equal(db.select().from(cards).where(eq(cards.id, card.id)).get()!.title, 'Corrigé')
  for (const args of [{ number: 1 }, { number: 1, title: ' ' }, { number: 1, description: 'x'.repeat(20001) }, { number: 999, title: 'Absent' }]) {
    assert.equal((await mcp('editor', 'update_card', args)).isError, true)
  }
  db.insert(projects).values({ id: 'other-project', name: 'Other', workspacePath: '/other', ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  db.insert(cards).values({ id: 'foreign', projectId: 'other-project', number: 99, title: 'Privé', description: '', column: 'todo', position: 1, createdBy: 'owner', createdAt: 1, updatedAt: 1 }).run()
  assert.equal((await mcp('editor', 'update_card', { number: 99, title: 'Interdit' })).isError, true)
  assert.equal((await mcp('editor', 'add_card_note', { number: 99, body: 'Interdit' })).isError, true)
  assert.equal(db.select().from(cards).where(eq(cards.id, 'foreign')).get()!.title, 'Privé')
  const global = await mcp('', 'update_card', { project: 'project', number: 1, title: 'Global' })
  assert.equal(global.isError, undefined, global.content[0]?.text)
})

test('MCP : relations depuis toute session du projet et lecture des deux sens', async t => {
  const { db, conversation, mcp } = await harness(t)
  conversation('author')
  conversation('peer', 'codex')
  await mcp('author', 'create_card', { title: 'Parent' })
  await mcp('author', 'create_card', { title: 'Enfant' })
  const linked = await mcp('peer', 'link_cards', { number: 2, target: 1, kind: 'child' })
  assert.equal(linked.isError, undefined, linked.content[0]?.text)
  assert.match((await mcp('peer', 'read_card', { number: 1 })).content[0]!.text, /Contains card:2/)
  assert.match((await mcp('peer', 'read_card', { number: 2 })).content[0]!.text, /Child of card:1/)
  assert.equal((await mcp('peer', 'link_cards', { number: 1, target: 1, kind: 'blocks' })).isError, true)
  assert.equal((await mcp('peer', 'link_cards', { number: 1, target: 99, kind: 'related' })).isError, true)
  const removed = await mcp('', 'unlink_cards', { project: 'project', number: 1, target: 2, kind: 'parent' })
  assert.equal(removed.isError, undefined, removed.content[0]?.text)
  assert.equal(db.select().from(cardRelations).all().length, 0)
})

test('MCP : les erreurs de ciblage indiquent la carte et le paramètre de la session', async t => {
  const { conversation, mcp } = await harness(t)
  conversation('editor')
  await mcp('editor', 'create_card', { title: 'Locale' })
  for (const [tool, fields] of [['add_card_note', { body: 'Note' }], ['update_issue', { state: 'closed' }]] as const) {
    const absent = await mcp('editor', tool, { ...fields, number: 99 })
    assert.equal(absent.isError, true)
    assert.match(absent.content[0]!.text, /No card number 99/)
    const invalid = await mcp('editor', tool, { ...fields, number: 'incorrect' })
    assert.equal(invalid.isError, true)
    assert.match(invalid.content[0]!.text, /`number`/)
  }
  const local = await mcp('editor', 'update_issue', { number: 1, state: 'closed' })
  assert.equal(local.isError, true)
  assert.match(local.content[0]!.text, /card:1 does not track a GitHub issue/)
})

test('attach_card links the session to a card, advances todo work and broadcasts the change', async (t) => {
  const { db, conversation, mcp, events } = await harness(t)
  conversation('worker')
  await mcp('worker', 'create_card', { title: 'Première' })
  await mcp('worker', 'create_card', { title: 'Seconde' })
  let lists = 0
  events.on('listsChanged', () => { lists += 1 })

  const attached = await mcp('worker', 'attach_card', { number: 1 })
  assert.equal(attached.isError, undefined, attached.content[0]?.text)
  assert.match(attached.content[0]!.text, /card:1 “Première”, moved to in progress/)
  assert.equal(db.select().from(conversations).where(eq(conversations.id, 'worker')).get()?.cardId, db.select().from(cards).where(eq(cards.number, 1)).get()?.id)
  assert.equal(db.select().from(cards).where(eq(cards.number, 1)).get()?.column, 'in_progress')
  assert.match((await mcp('worker', 'list_cards', {})).content[0]!.text, /card:1 .*this conversation's card/)

  db.update(cards).set({ column: 'review' }).where(eq(cards.number, 2)).run()
  const replaced = await mcp('worker', 'attach_card', { number: 2 })
  assert.match(replaced.content[0]!.text, /replacing card:1/)
  assert.equal(db.select().from(cards).where(eq(cards.number, 2)).get()?.column, 'review')

  const detached = await mcp('worker', 'detach_card', {})
  assert.match(detached.content[0]!.text, /detached from card:2/)
  assert.equal(db.select().from(conversations).where(eq(conversations.id, 'worker')).get()?.cardId, null)
  assert.equal(lists, 3)

  assert.equal((await mcp('worker', 'attach_card', { number: 99 })).isError, true)
  assert.equal((await mcp('worker', 'attach_card', {})).isError, true)
  assert.equal((await mcp('', 'attach_card', { project: 'project', number: 1 })).isError, true)
})

test('agents tag cards from the shared catalog and create tags only while the project allows it', async (t) => {
  const { db, conversation, mcp } = await harness(t)
  conversation('author')
  const created = await mcp('author', 'create_card', { title: 'Crash', tags: ['Bug', 'ui'] })
  assert.equal(created.isError, undefined, created.content[0]?.text)
  assert.match(created.content[0]!.text, /New tag\(s\) created: Bug, ui/)
  assert.equal(db.select().from(cardTags).all().length, 2)
  assert.equal(db.select().from(cardTags).all().find((tag) => tag.name === 'Bug')?.createdByConversationId, 'author')

  // Case-insensitive reuse rather than a near-duplicate.
  await mcp('author', 'create_card', { title: 'Autre', tags: ['bug'] })
  assert.equal(db.select().from(cardTags).all().length, 2)
  const listed = (await mcp('author', 'list_cards', { tag: 'BUG' })).content[0]!.text
  assert.match(listed, /2 card\(s\) tagged “BUG”/)
  assert.match(listed, /card:1 \[[^\]]+\] Crash \{Bug, ui\}/)
  assert.match(listed, /- Bug \(2 card\(s\)\)/)
  assert.match((await mcp('author', 'read_card', { number: 1 })).content[0]!.text, /Tags: Bug, ui/)

  db.update(projects).set({ agentCardTags: false }).run()
  const refused = await mcp('author', 'update_card', { number: 1, tags: ['Bug', 'perf'] })
  assert.equal(refused.isError, true)
  assert.match(refused.content[0]!.text, /Unknown tag\(s\): perf.*Bug, ui/)
  assert.equal(db.select().from(cardTagLinks).all().length, 3)

  const cleared = await mcp('author', 'update_card', { number: 1, tags: [] })
  assert.match(cleared.content[0]!.text, /Tags cleared/)
  assert.equal(db.select().from(cardTagLinks).all().length, 1)
  assert.equal((await mcp('author', 'update_card', { number: 1, tags: Array.from({ length: 9 }, (_, i) => `t${i}`) })).isError, true)
})

test('a slow request does not hold the other sessions’ requests', async (t) => {
  const { conversation, mcp, setCatalogDelay } = await harness(t)
  conversation('slow')
  conversation('quick')
  // Only `list_models` reads catalogs; with the sequential sweep, the rename behind it waited for the whole probe.
  // Order, not a duration: a loaded machine can slow the rename past any fixed budget, but a
  // sequential sweep can only answer it after the probe.
  setCatalogDelay('claude', 4000)
  let slowDone = false
  const pending = mcp('slow', 'list_models', { agent: 'claude' }).finally(() => { slowDone = true })
  const quick = await mcp('quick', 'rename_session', { title: 'Vite' })
  assert.equal(quick.isError, undefined, quick.content[0]?.text)
  assert.equal(slowDone, false, 'the rename waited for the catalog probe')
  const slow = await pending
  assert.match(slow.content[0]!.text, /`opus` \(Opus\)/)
})

test('list_models skips disabled and hidden CLIs instead of probing them', async (t) => {
  const { db, conversation, mcp } = await harness(t)
  conversation('parent')
  db.insert(userSettings).values({ userId: 'owner', data: JSON.stringify({ hiddenAgents: ['codex'] }) }).run()
  const all = await mcp('parent', 'list_models', {})
  assert.match(all.content[0]!.text, /## codex\nHidden by the user/)
  assert.match(all.content[0]!.text, /## claude — defaults/)
  const explicit = await mcp('parent', 'list_models', { agent: 'codex' })
  assert.match(explicit.content[0]!.text, /`astra-1` \(Astra\)/)
})

test('a project session acts on another project only once its project allows it', async (t) => {
  const { db, dir, conversation, mcp, sent: delivered } = await harness(t)
  conversation('self')
  db.insert(projects).values({ id: 'other', name: 'Other', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  db.insert(conversations).values({
    id: 'there', projectId: 'other', userId: 'owner', title: 'Session there', agent: 'claude', config: '{}', status: 'idle',
    createdAt: 1, updatedAt: Date.now(),
  }).run()
  const out = (result: { content: { text: string }[] }) => result.content[0]!.text

  // Closed by default: every way of reaching the other project names the setting.
  for (const [name, args] of [
    ['start_session', { project: 'Other', prompt: 'Fill in the timesheet.' }],
    ['list_sessions', { project: 'Other' }],
    ['search_history', { project: 'other', query: 'anything' }],
  ] as const) {
    const refused = await mcp('self', name, args)
    assert.equal(refused.isError, true, name)
    assert.match(out(refused), /Act on my other projects/, name)
  }
  assert.match(out(await mcp('self', 'read_conversation', { id: 'session:there' })), /belongs to project “Other”\. .*Act on my other projects/)
  assert.match(out(await mcp('self', 'list_projects', {})), /can only act within its own project/)
  // The home project by name is not another project.
  assert.equal((await mcp('self', 'list_sessions', { project: 'project' })).isError, undefined)

  db.update(projects).set({ crossProjects: true }).where(eq(projects.id, 'project')).run()
  assert.match(out(await mcp('self', 'list_projects', {})), /lets its sessions act on these projects/)
  assert.match(out(await mcp('self', 'list_sessions', { project: 'Other', within_minutes: 60 })), /Session there/)
  assert.match(out(await mcp('self', 'read_conversation', { id: 'there' })), /call again with project="Other"/)
  assert.equal((await mcp('self', 'read_conversation', { id: 'there', project: 'Other' })).isError, undefined)

  const started = await mcp('self', 'start_session', { project: 'Other', prompt: 'Fill in the timesheet.' })
  assert.equal(started.isError, undefined, out(started))
  assert.match(out(started), /notify_when_done with this ID and project="Other"/)
  const launched = db.select().from(conversations).where(eq(conversations.projectId, 'other')).all().find((row) => row.id !== 'there')!
  assert.equal(launched.userId, 'owner')
  assert.equal(launched.worktreeId, null)
  const mission = parseSessionMessage(delivered.find((entry) => entry.to === launched.id)?.text ?? '')
  assert.equal(mission?.project, 'project')

  // Messages carry where they come from, and the recipient can answer without the setting.
  const sent = await mcp('self', 'send_session_message', { project: 'Other', to: 'there', body: 'Which card did you close?' })
  assert.equal(sent.isError, undefined, out(sent))
  assert.equal((await mcp('there', 'send_session_message', { to: 'self', body: 'Card #4.' }, 'other')).isError, undefined)
  assert.equal((await mcp('there', 'list_sessions', { project: 'project' }, 'other')).isError, true)

  // Turning it off applies to the next call of a running session.
  db.update(projects).set({ crossProjects: false }).where(eq(projects.id, 'project')).run()
  assert.match(out(await mcp('self', 'list_sessions', { project: 'Other' })), /Act on my other projects/)
})

test('the daemon refuses an archived project to other sessions, even without the MCP check', async (t) => {
  const { db, dir, conversation, requests, mcp } = await harness(t)
  conversation('self')
  db.insert(projects).values({ id: 'other', name: 'Other', workspacePath: dir, ownerId: 'owner', visibility: 'private', archivedAt: 1, createdAt: 1 }).run()
  db.update(projects).set({ crossProjects: true }).where(eq(projects.id, 'project')).run()
  // The MCP already hides archived projects by name; a request naming one reaches the daemon
  // when written straight to the queue. Archived reads as dormant, as for the scheduler (card #117).
  db.insert(agentRequests).values({ id: 'forged', projectId: 'other', conversationId: 'self', userId: 'owner', kind: 'start_session', payload: JSON.stringify({ prompt: 'x' }), createdAt: Date.now() }).run()
  await requests.sweep()
  const row = db.select().from(agentRequests).where(eq(agentRequests.id, 'forged')).get()!
  assert.equal(row.isError, true)
  assert.match(row.result ?? '', /Project “Other” is archived/)

  // A session already inside an archived project carries on there.
  db.update(projects).set({ archivedAt: 1 }).where(eq(projects.id, 'project')).run()
  const own = await mcp('self', 'start_session', { prompt: 'Keep going.' })
  assert.equal(own.isError, undefined, own.content[0]?.text)
})

test('the daemon refuses a cross-project request when the setting is off, even without the MCP check', async (t) => {
  const { db, dir, conversation, requests } = await harness(t)
  conversation('self')
  db.insert(projects).values({ id: 'other', name: 'Other', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  db.insert(agentRequests).values({ id: 'forged', projectId: 'other', conversationId: 'self', userId: 'owner', kind: 'start_session', payload: JSON.stringify({ prompt: 'x' }), createdAt: Date.now() }).run()
  await requests.sweep()
  const row = db.select().from(agentRequests).where(eq(agentRequests.id, 'forged')).get()!
  assert.equal(row.isError, true)
  assert.match(row.result ?? '', /Act on my other projects/)
})

test('work_log sums active time per day and project, leaving long pauses out', async (t) => {
  const { db, dir, conversation, mcp } = await harness(t)
  conversation('self')
  db.insert(projects).values({ id: 'other', name: 'Other', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  db.update(projects).set({ crossProjects: true }).where(eq(projects.id, 'project')).run()
  const day = new Date(2026, 10, 18, 9, 0).getTime()
  db.insert(conversations).values({
    id: 'there', projectId: 'other', userId: 'owner', title: 'Timesheet export', agent: 'codex', config: '{}', status: 'idle',
    createdAt: day, updatedAt: day + 3 * 3600_000,
  }).run()
  const minutes = [0, 4, 8, 12, 60, 63] // 12 min of work, a 48 min pause, then 3 more
  minutes.forEach((minute, seq) => db.insert(events).values({ conversationId: 'there', seq: seq + 1, ts: day + minute * 60_000, type: 'tool.started', payload: '{}' }).run())

  const log = (await mcp('self', 'work_log', { from: '2026-11-18', to: '2026-11-18' })).content[0]!.text
  assert.match(log, /## 2026-11-18 — 15 min active/)
  assert.match(log, /- Other: 15 min \(09:00–10:03\)/)
  assert.match(log, /session:there “Timesheet export” \(codex\): 15 min/)

  db.update(projects).set({ crossProjects: false }).where(eq(projects.id, 'project')).run()
  const closed = (await mcp('self', 'work_log', { from: '2026-11-18', to: '2026-11-18' })).content[0]!.text
  assert.doesNotMatch(closed, /Timesheet export/)
  assert.match(closed, /Only this project is listed\. .*Act on my other projects/)
  assert.equal((await mcp('self', 'work_log', { from: '2026-11-18', to: '2026-10-01' })).isError, true)
})

test('agents file their own session under a topic and keep delegated work and cards in it', async (t) => {
  const { db, conversation, mcp, events } = await harness(t)
  conversation('lead')
  conversation('other')
  let lists = 0
  events.on('listsChanged', () => { lists += 1 })
  const kafka = createTopic(db, events, 'project', { name: 'Migration Kafka' }, { userId: 'owner', conversationId: null })
  const topicOf = (id: string) => db.select({ topicId: conversations.topicId }).from(conversations).where(eq(conversations.id, id)).get()?.topicId

  // Names match regardless of case: an agent reuses the heading rather than adding a twin.
  const filed = await mcp('lead', 'set_topic', { topic: 'migration KAFKA' })
  assert.equal(filed.isError, undefined, filed.content[0]?.text)
  assert.match(filed.content[0]!.text, /under topic “Migration Kafka”/)
  assert.equal(topicOf('lead'), kafka.id)
  assert.ok(lists > 0, 'session lists refresh')
  assert.equal(db.select().from(topics).all().length, 1)

  // Delegated work and noted cards land under the delegating session's topic unless told otherwise.
  const started = await mcp('lead', 'start_session', { prompt: 'Écrire le runbook.' })
  assert.match(started.content[0]!.text, /Filed under topic “Migration Kafka”/)
  const child = db.select().from(agentRequests).where(eq(agentRequests.kind, 'start_session')).get()!.launchedConversationId!
  assert.equal(topicOf(child), kafka.id)
  const noted = await mcp('lead', 'create_card', { title: 'Rejouer la DLQ' })
  assert.match(noted.content[0]!.text, /Topic: Migration Kafka\./)
  const card = db.select().from(cards).where(eq(cards.title, 'Rejouer la DLQ')).get()!
  assert.equal(card.topicId, kafka.id)

  // A new name creates the topic; `@none` takes the card out of every topic.
  const moved = await mcp('lead', 'update_card', { number: card.number, topic: 'Astreinte' })
  assert.match(moved.content[0]!.text, /Topic: Astreinte \(new topic, created for it\)/)
  const oncall = db.select().from(topics).where(eq(topics.name, 'Astreinte')).get()!
  assert.equal(oncall.createdByConversationId, 'lead')
  assert.equal(db.select().from(cards).get()?.topicId, oncall.id)
  assert.match((await mcp('lead', 'read_card', { number: card.number })).content[0]!.text, /Topic: Astreinte;/)
  assert.match((await mcp('lead', 'list_cards', {})).content[0]!.text, /Rejouer la DLQ \(topic “Astreinte”\)/)
  await mcp('lead', 'update_card', { number: card.number, topic: '@none' })
  assert.equal(db.select().from(cards).get()?.topicId, null)

  // A card's topic wins over the delegating session's when launching it.
  db.update(cards).set({ topicId: oncall.id }).where(eq(cards.id, card.id)).run()
  await mcp('lead', 'start_session', { prompt: 'Traiter la carte.', card: card.number })
  const launched = db.select().from(conversations).where(eq(conversations.cardId, card.id)).get()!
  assert.equal(launched.topicId, oncall.id)

  assert.match((await mcp('other', 'list_sessions', { within_minutes: 1440 })).content[0]!.text, /topic “Migration Kafka”/)
  const context = liveSessionContext(db, { projectId: 'project', conversationId: 'lead', sillageMcp: true, activity: true }) ?? ''
  assert.match(context, /filed under topic “Migration Kafka” in the session list, beside “[^”]+” \(session:/)
  assert.match(context, /Project topics, the groups of sessions and cards in the session list: “Astreinte”, “Migration Kafka”\./)
  assert.match(context, /file this session with `set_topic` only when the user asks/)

  const out = await mcp('lead', 'set_topic', { topic: '@none' })
  assert.match(out.content[0]!.text, /outside every topic/)
  assert.equal(topicOf('lead'), null)
  assert.equal((await mcp('lead', 'set_topic', { topic: '' })).isError, true)
})
