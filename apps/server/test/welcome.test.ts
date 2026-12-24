import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import { eq } from 'drizzle-orm'
import { conversations, openDatabase, runMigrations, users } from '@sillage/db'
import {
  DEFAULT_CLAUDE_CONFIG,
  DEFAULT_CODEX_CONFIG,
  DEFAULT_ONBOARDING,
  featureOn,
  type AgentConfig,
  type AgentKind,
  type ConversationDto,
  type InstanceProfile,
  type InterfaceLandmark,
} from '@sillage/protocol'
import { applyEvent, emptyChatState, type WelcomeCardItem } from '@sillage/protocol/chat-state'
import { toCodexThreadConfig } from '../src/agents/codex/mcp.js'
import { PendingInteractions } from '../src/agents/interactions.js'
import { builtinMcpServer } from '../src/agents/mcp-builtin.js'
import type { AgentRegistry } from '../src/agents/registry.js'
import type { PermissionDecision, RunnerContext } from '../src/agents/types.js'
import type { Config } from '../src/config.js'
import { EventLog } from '../src/events/event-log.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerWelcomeRoutes } from '../src/http/routes/welcome.js'
import type { Notifications } from '../src/notifications/dispatcher.js'
import { AgentRequests } from '../src/sessions/agent-requests.js'
import type { SessionManager } from '../src/sessions/session-manager.js'
import { readUserSettings, writeOnboarding } from '../src/settings/user-settings.js'
import { WelcomeConversations, pendingWelcomeCards } from '../src/welcome/cards.js'
import { welcomePlan } from '../src/welcome/plan.js'
import { welcomeConfig, welcomeToolDecision } from '../src/welcome/policy.js'
import { AppEvents } from '../src/events/app-events.js'

/**
 * The welcome conversation (card 285): Sillage opens it with its own card, the agent then shows
 * settings cards, sets things for a person who could not judge them, and points at the interface.
 * Its tools exist there only, and it never asks the person for a permission.
 */
async function harness(t: TestContext, { profile = 'server' as InstanceProfile, admin = true, watching = 1 } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-welcome-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const dbPath = join(dir, 'test.sqlite')
  const { db, sqlite } = openDatabase(dbPath)
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'Owner', passwordHash: '', isAdmin: admin, createdAt: 1 }).run()
  db.insert(users).values({ id: 'other', username: 'other', displayName: 'Other', passwordHash: '', createdAt: 1 }).run()
  // An ordinary personal discussion, where the welcome tools do not exist.
  db.insert(conversations).values({
    id: 'plain', projectId: null, userId: 'owner', agent: 'claude', title: 'Discussion', status: 'idle', config: '{}', createdAt: 1, updatedAt: 1,
  } as typeof conversations.$inferInsert).run()

  const sent: { to: string; text: string }[] = []
  const sessions = {
    assertCliEnabled(agent: AgentKind) { if (agent === 'grok') throw new Error('grok is disabled') },
    async sendMessage(to: string, _id: string, text: string) { sent.push({ to, text }) },
    notifyRequest() {},
  } as unknown as SessionManager
  const registry = { adapter: () => ({ resolveDefaults: async (config: AgentConfig) => config }) } as unknown as AgentRegistry
  const log = new EventLog(db)
  const ctx = {
    db,
    config: {
      paths: { data: dir, memory: join(dir, 'memory') },
      retention: { autoArchiveDays: 0, autoArchiveSchedule: '0 3 * * *' },
      limits: { maxConcurrentSessions: 4 },
      server: { publicUrl: '' },
    } as unknown as Config,
  }
  const welcome = new WelcomeConversations(ctx, log, sessions, new AppEvents(), registry, profile)

  const settingsPushed: string[] = []
  const highlights: { userId: string; conversationId: string; landmark: InterfaceLandmark; caption: string }[] = []
  const notifications = {
    settingsChanged(userId: string) { settingsPushed.push(userId) },
    highlight(userId: string, conversationId: string, landmark: InterfaceLandmark, caption: string) {
      highlights.push({ userId, conversationId, landmark, caption })
      return watching
    },
  } as unknown as Notifications
  const appearancePushed: string[] = []
  const requests = new AgentRequests(ctx, { events: new AppEvents(), sessions, registry, log, notifications, welcome, appearanceChanged: (userId) => appearancePushed.push(userId) })

  const app = Fastify()
  app.addHook('preHandler', async (request) => {
    const id = request.headers['x-user'] === 'other' ? 'other' : 'owner'
    request.user = db.select().from(users).where(eq(users.id, id)).get()
  })
  registerErrorHandler(app)
  registerWelcomeRoutes(app, ctx, welcome)
  t.after(() => app.close())

  const start = async (agent: AgentKind = 'claude') => {
    const response = await app.inject({ method: 'POST', url: '/api/welcome', payload: { agent, title: 'Bienvenue' } })
    assert.equal(response.statusCode, 201, response.body)
    return response.json<ConversationDto>()
  }

  // Through the real MCP server, as the agent of a personal discussion calls it.
  const mcp = async (conversationId: string, name: string, args: object, { welcomeEnv = true } = {}) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('../src/mcp/sillage-mcp.mjs', import.meta.url))], {
      env: {
        ...process.env, SILLAGE_MCP_DB: dbPath, SILLAGE_MCP_PROJECT: '', SILLAGE_MCP_PERSONAL: '1', SILLAGE_MCP_CONVERSATION: conversationId,
        SILLAGE_MCP_MEMORY_ROOT: join(dir, 'memory'), ...(welcomeEnv ? { SILLAGE_MCP_WELCOME: '1' } : {}),
      },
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
  const listTools = (conversationId: string, welcomeEnv: boolean) => new Promise<string[]>((done, fail) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('../src/mcp/sillage-mcp.mjs', import.meta.url))], {
      env: {
        ...process.env, SILLAGE_MCP_DB: dbPath, SILLAGE_MCP_PROJECT: '', SILLAGE_MCP_PERSONAL: '1', SILLAGE_MCP_CONVERSATION: conversationId,
        ...(welcomeEnv ? { SILLAGE_MCP_WELCOME: '1' } : {}),
      },
    })
    let stdout = ''
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString()
      if (!stdout.includes('\n')) return
      child.kill()
      done((JSON.parse(stdout).result.tools as { name: string }[]).map((tool) => tool.name))
    })
    child.on('error', fail)
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n')
  })
  const cards = (conversationId: string) => {
    let state = emptyChatState()
    for (const entry of log.latest(conversationId, ['welcome.card_requested', 'welcome.card_resolved'], 100).reverse()) {
      state = applyEvent(state, entry.seq, entry.ts, entry.event)
    }
    return state.items.filter((item): item is WelcomeCardItem => item.kind === 'welcome_card')
  }
  return { db, log, app, welcome, sent, settingsPushed, appearancePushed, highlights, start, mcp, listTools, cards }
}

test('Sillage opens the conversation with its greeting and the profile card, and asks before acting', async (t) => {
  const { db, log, start, cards } = await harness(t)
  // Started from the first run's agents step: the tour ends there, its answers kept.
  writeOnboarding(db, 'owner', { ...DEFAULT_ONBOARDING, pending: true, step: 2, answers: { ...DEFAULT_ONBOARDING.answers, welcomeAgent: 'claude' } })
  const claude = await start('claude')
  const { onboarding } = readUserSettings(db, 'owner')
  assert.deepEqual({ pending: onboarding.pending, step: onboarding.step, agent: onboarding.answers.welcomeAgent }, { pending: false, step: 0, agent: 'claude' })
  assert.equal(claude.welcome, true)
  assert.equal(claude.projectId, null)
  const row = db.select().from(conversations).where(eq(conversations.id, claude.id)).get()!
  assert.equal(JSON.parse(row.config).permissionMode, 'manual')
  assert.equal(row.status, 'idle', 'no CLI runs before the first answer')
  const [opening] = pendingWelcomeCards(log, claude.id)
  assert.deepEqual({ card: opening?.card, opening: opening?.opening }, { card: 'profile', opening: true })
  assert.deepEqual(cards(claude.id).map((item) => [item.card, item.status, item.opening]), [['profile', 'pending', true]])

  // Codex also runs read-only: a write would need an approval, which the welcome policy refuses.
  const codex = JSON.parse(db.select().from(conversations).where(eq(conversations.id, (await start('codex')).id)).get()!.config)
  assert.deepEqual({ approval: codex.askForApproval, sandbox: codex.sandbox }, { approval: 'untrusted', sandbox: 'read-only' })
})

test('a CLI switched off cannot open it', async (t) => {
  const { app } = await harness(t)
  const refused = await app.inject({ method: 'POST', url: '/api/welcome', payload: { agent: 'grok', title: 'Bienvenue' } })
  assert.notEqual(refused.statusCode, 201)
})

test('an added agent cannot open it: nobody can promise that it only reads', async (t) => {
  const { app, db, sent } = await harness(t)
  const before = db.select().from(conversations).all()
  const refused = await app.inject({ method: 'POST', url: '/api/welcome', payload: { agent: 'acp-goose', title: 'Bienvenue' } })
  assert.equal(refused.statusCode, 400)
  assert.deepEqual([refused.json().error.code, refused.json().error.params], ['agent_builtin_only', { agent: 'acp-goose' }])
  assert.deepEqual([db.select().from(conversations).all(), sent], [before, []])
})

test('answering a card sends the message to the agent and closes it; only the owner answers, once', async (t) => {
  const { app, log, sent, start, cards } = await harness(t)
  const { id } = await start()
  const { requestId } = pendingWelcomeCards(log, id)[0]!
  const url = `/api/conversations/${id}/welcome/${requestId}`

  const stranger = await app.inject({ method: 'POST', url, headers: { 'x-user': 'other' }, payload: { outcome: 'answered', message: 'hi' } })
  assert.equal(stranger.statusCode, 404, 'a private conversation is invisible to another account')
  assert.equal((await app.inject({ method: 'POST', url: `/api/conversations/${id}/welcome/nope`, payload: { outcome: 'answered' } })).statusCode, 404)

  const answered = await app.inject({ method: 'POST', url, payload: { outcome: 'answered', message: 'Je suis développeur.' } })
  assert.equal(answered.statusCode, 204, answered.body)
  assert.deepEqual(sent, [{ to: id, text: 'Je suis développeur.' }])
  assert.deepEqual(cards(id).map((item) => [item.status, item.summary]), [['answered', 'Je suis développeur.']])
  assert.equal((await app.inject({ method: 'POST', url, payload: { outcome: 'answered', message: 'again' } })).statusCode, 404)
  assert.equal(sent.length, 1)
})

test('the agent shows one card at a time; a new card closes the unanswered one', async (t) => {
  const { log, start, mcp, cards } = await harness(t)
  const { id } = await start()

  const shown = await mcp(id, 'show_welcome_card', { card: 'appearance' })
  assert.equal(shown.isError, undefined, shown.content[0]?.text)
  assert.match(shown.content[0]!.text, /appearance card is shown .*under everything you write in this turn.*end your turn/)
  assert.deepEqual(cards(id).map((item) => [item.card, item.status]), [['profile', 'superseded'], ['appearance', 'pending']])

  assert.equal((await mcp(id, 'show_welcome_card', { card: 'nope' })).isError, true)
  const empty = await mcp(id, 'show_welcome_card', { card: 'instructions' })
  assert.equal(empty.isError, true)
  assert.match(empty.content[0]!.text, /draft as `content`/)

  assert.equal((await mcp(id, 'show_welcome_card', { card: 'instructions', content: '- Réponds en français.\n' })).isError, undefined)
  const [instructions] = pendingWelcomeCards(log, id)
  assert.deepEqual({ card: instructions?.card, content: instructions?.content }, { card: 'instructions', content: '- Réponds en français.' })
  assert.equal(pendingWelcomeCards(log, id).length, 1)
})

test('the address card is for hosted instances, remote access for Desktop', async (t) => {
  const server = await harness(t, { profile: 'server', admin: true })
  const serverId = (await server.start()).id
  assert.equal((await server.mcp(serverId, 'show_welcome_card', { card: 'address' })).isError, undefined)
  assert.match((await server.mcp(serverId, 'show_welcome_card', { card: 'remote' })).content[0]!.text, /Desktop only/)

  // Members too: the card shows them how to follow from a phone, the address being read-only.
  const member = await harness(t, { profile: 'server', admin: false })
  assert.equal((await member.mcp((await member.start()).id, 'show_welcome_card', { card: 'address' })).isError, undefined)

  const desktop = await harness(t, { profile: 'desktop', admin: true })
  const desktopId = (await desktop.start()).id
  assert.equal((await desktop.mcp(desktopId, 'show_welcome_card', { card: 'remote' })).isError, undefined)
  assert.equal((await desktop.mcp(desktopId, 'show_welcome_card', { card: 'address' })).isError, true)

  // The plan never offers what the server would refuse.
  assert.match(welcomePlan({ profile: 'desktop', isAdmin: true }), /`remote` card/)
  assert.match(welcomePlan({ profile: 'server', isAdmin: true }), /`address` card, where the administrator confirms/)
  const plan = welcomePlan({ profile: 'server', isAdmin: false })
  assert.match(plan, /`address` card, where they find/)
  assert.doesNotMatch(plan, /`remote` card|administrator confirms/)

  // Third audit: a newcomer asking for help with a newsletter met network settings on Server.
  for (const [profile, isAdmin] of [['desktop', true], ['server', true], ['server', false]] as const) {
    assert.match(welcomePlan({ profile, isAdmin }), /Skip this step for a non-technical person unless they ask how to follow from their phone/, `${profile} ${isAdmin}`)
  }
})

test('the agent sets a person\'s own settings, as the screens would, but never the mode without safeguards', async (t) => {
  const { db, start, mcp, settingsPushed, appearancePushed } = await harness(t)
  const { id } = await start()

  const theme = await mcp(id, 'apply_user_setting', { setting: 'theme', value: 'dark' })
  assert.equal(theme.isError, undefined, theme.content[0]?.text)
  assert.equal(readUserSettings(db, 'owner').appearance?.theme, 'dark')
  assert.equal((await mcp(id, 'apply_user_setting', { setting: 'ambience', value: 'neutral' })).isError, undefined)
  assert.equal(readUserSettings(db, 'owner').appearance?.values.tint, 0)
  assert.equal(readUserSettings(db, 'owner').appearance?.theme, 'dark', 'the ambience keeps the theme')
  assert.deepEqual(appearancePushed, ['owner', 'owner'])

  assert.equal((await mcp(id, 'apply_user_setting', { setting: 'permission', value: 'auto' })).isError, undefined)
  const settings = readUserSettings(db, 'owner')
  assert.equal((settings.agentDefaults.claude as typeof DEFAULT_CLAUDE_CONFIG | undefined)?.permissionMode, 'auto')
  assert.equal((settings.agentDefaults.codex as typeof DEFAULT_CODEX_CONFIG | undefined)?.askForApproval, 'on-request')
  assert.equal(settings.onboarding.answers.permission, 'auto')
  assert.equal(JSON.parse(db.select().from(conversations).where(eq(conversations.id, id)).get()!.config).permissionMode, 'manual',
    'this conversation keeps asking')

  const bypass = await mcp(id, 'apply_user_setting', { setting: 'permission', value: 'bypass' })
  assert.equal(bypass.isError, true)
  assert.match(bypass.content[0]!.text, /Only the person/)
  assert.equal((await mcp(id, 'apply_user_setting', { setting: 'password', value: 'x' })).isError, true)

  assert.equal((await mcp(id, 'apply_user_setting', { setting: 'project_memory', value: 'native' })).isError, undefined)
  assert.equal(readUserSettings(db, 'owner').projectDefaults.memoryMode, 'native')
  assert.ok(settingsPushed.length >= 4, 'open tabs reload the settings')

  // "I'm not technical", written rather than answered on the card: recorded as the card would, so
  // the interface takes the same preset.
  assert.equal(readUserSettings(db, 'owner').onboarding.answers.profile, null)
  assert.equal(featureOn(readUserSettings(db, 'owner'), 'terminals'), true, 'no profile: everything on')
  assert.equal((await mcp(id, 'apply_user_setting', { setting: 'profile', value: 'nonTechnical' })).isError, undefined)
  assert.equal(readUserSettings(db, 'owner').onboarding.answers.profile, 'nonTechnical')
  assert.equal(featureOn(readUserSettings(db, 'owner'), 'terminals'), false)
  assert.equal(readUserSettings(db, 'owner').onboarding.answers.permission, 'auto', 'the other answers stay')
  assert.equal((await mcp(id, 'apply_user_setting', { setting: 'profile', value: 'expert' })).isError, true)
})

test('the agent points at a part of the interface in the person\'s open windows', async (t) => {
  const shown = await harness(t)
  const { id } = await shown.start()
  const result = await shown.mcp(id, 'show_interface', { element: 'palette', caption: 'Tout se trouve ici.' })
  assert.match(result.content[0]!.text, /sees it highlighted/)
  assert.deepEqual(shown.highlights, [{ userId: 'owner', conversationId: id, landmark: 'palette', caption: 'Tout se trouve ici.' }])
  assert.equal((await shown.mcp(id, 'show_interface', { element: 'settings', caption: 'x' })).isError, true)
  assert.equal((await shown.mcp(id, 'show_interface', { element: 'rail', caption: '' })).isError, true)

  const away = await harness(t, { watching: 0 })
  const awayId = (await away.start()).id
  assert.match((await away.mcp(awayId, 'show_interface', { element: 'rail', caption: 'Ici.' })).content[0]!.text, /Nothing was shown/)
})

test('its tools exist in the welcome conversation only', async (t) => {
  const { start, mcp, listTools } = await harness(t)
  const { id } = await start()
  const welcomeTools = ['show_welcome_card', 'apply_user_setting', 'show_interface']
  const offered = await listTools(id, true)
  for (const tool of welcomeTools) assert.ok(offered.includes(tool), tool)
  const plain = await listTools('plain', false)
  for (const tool of welcomeTools) assert.ok(!plain.includes(tool), tool)

  assert.equal((await mcp('plain', 'show_welcome_card', { card: 'appearance' }, { welcomeEnv: false })).isError, true)
  // The daemon checks the conversation, whatever the environment says.
  const forged = await mcp('plain', 'apply_user_setting', { setting: 'theme', value: 'dark' })
  assert.equal(forged.isError, true)
  assert.match(forged.content[0]!.text, /welcome conversation only/)
})

test('Sillage\'s tools run without a card, anything else is refused without one', async () => {
  assert.equal(welcomeToolDecision('mcp__sillage__show_welcome_card').decision, 'allowed')
  assert.equal(welcomeToolDecision('sillage/read_instructions').decision, 'allowed')
  assert.equal(welcomeToolDecision('Bash').decision, 'denied')
  assert.equal(welcomeToolDecision('mcp__github__create_issue').decision, 'denied')
  // An account that skips every safeguard still gets asked here, and the policy answers.
  const asking = welcomeConfig({ ...DEFAULT_CLAUDE_CONFIG, permissionMode: 'bypassPermissions' }) as typeof DEFAULT_CLAUDE_CONFIG
  assert.equal(asking.permissionMode, 'manual')

  const emitted: string[] = []
  const interactions = new PendingInteractions({
    autoPermission: welcomeToolDecision,
    setStatus() {},
    emit: (event: { type: string }) => emitted.push(event.type),
  } as unknown as RunnerContext, () => true)
  const decision = await new Promise<PermissionDecision | null>((done) => interactions.requestPermission({ toolName: 'Bash', input: { command: 'ls' } }, done))
  assert.equal(decision?.decision, 'denied')
  assert.deepEqual(emitted, [], 'no permission card')
  assert.equal(interactions.hasBlocking, false)
})

test('Codex approves every Sillage tool in the welcome conversation, only naming elsewhere', () => {
  const server = (welcome: boolean) => builtinMcpServer({
    enabled: true, config: DEFAULT_CODEX_CONFIG, databasePath: '/tmp/db', projectId: null, conversationId: 'c', memoryDir: null, welcome,
  } as Parameters<typeof builtinMcpServer>[0])!
  const tools = (welcome: boolean) => {
    const servers = toCodexThreadConfig([server(welcome)]).mcp_servers as Record<string, { tools?: Record<string, unknown> }>
    return Object.keys(Object.values(servers)[0]!.tools ?? {})
  }
  assert.deepEqual(tools(false).sort(), ['rename_session', 'set_topic'])
  for (const tool of ['show_welcome_card', 'apply_user_setting', 'show_interface', 'read_instructions']) assert.ok(tools(true).includes(tool), tool)
})

test('the features card is an overview; no card asks to set a feature up', async (t) => {
  const { log, start, mcp, cards } = await harness(t, { profile: 'server', admin: true })
  const { id } = await start()
  assert.match((await mcp(id, 'show_welcome_card', { card: 'features' })).content[0]!.text, /features card is shown \(.*nothing to decide/)
  assert.equal((await mcp(id, 'show_welcome_card', { card: 'setup' })).isError, true)

  // A card an earlier version posted still folds, and the next card closes it.
  log.append(id, { type: 'welcome.card_requested', requestId: 'old-setup', card: 'setup', content: null, opening: false })
  assert.deepEqual(cards(id).map((item) => [item.card, item.status]), [['profile', 'superseded'], ['features', 'pending'], ['setup', 'pending']])
  assert.equal((await mcp(id, 'show_welcome_card', { card: 'recap' })).isError, undefined)
  assert.deepEqual(pendingWelcomeCards(log, id).map((card) => card.card), ['recap'])
})

test('the plan shows the features overview to everyone and leaves setups to when a feature is wanted', () => {
  for (const isAdmin of [true, false]) {
    const plan = welcomePlan({ profile: 'server', isAdmin })
    assert.match(plan, /`features` card, whatever the profile/)
    assert.doesNotMatch(plan, /`setup` card/)
    assert.match(plan, /`propose_feature` and `asked: true`/)
    assert.match(plan, /Point to such a card by what it does, never by where it is/)
  }
})
