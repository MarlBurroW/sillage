import { EventEmitter, once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AttachmentStore } from '../src/attachments/store.js'
import type { OutgoingAttachment } from '../src/agents/types.js'
import { QuotaBoard } from '../src/quotas/board.js'
import { EventLog } from '../src/events/event-log.js'
import { AppEvents } from '../src/events/app-events.js'
import type { Runtime } from '../src/machines/operations.js'
import { staticCapabilities, builtinAgentSchema, DEFAULT_CLAUDE_CONFIG, machineComposerSchema, sillageEventSchema, type MachineControl, type MachineToolRef, machineReplies, type AgentUsage, type QuotaReadCost, type AgentConfig, type AgentKind, type MachineAction } from '@sillage/protocol'
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import { conversationProjectMoves, conversations, machineGrants, machineLinks, mcpServers, openDatabase, personalWorkspaces, projects, runMigrations, topics, users, worktrees } from '@sillage/db'
import { MachinesService } from '../src/machines/service.js'
import { MessageQueue } from '../src/sessions/message-queue.js'
import { ACTIVITY, AUTH, CLAIM, type PeerRequest } from '../src/machines/transport.js'

const origin = 'https://mac.example.ts.net'
function host(t: TestContext, peer?: PeerRequest) {
  const { db, sqlite } = openDatabase(':memory:')
  t.after(() => sqlite.close())
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  for (const id of ['one', 'two']) {
    db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', createdAt: 1 }).run()
    db.insert(projects).values({ id, ownerId: id, name: id, workspacePath: '/' + id, createdAt: 1, visibility: 'private' }).run()
  }
  return { db, service: new MachinesService(db, Buffer.alloc(32, 1), peer) }
}

test('one-use grants, account isolation, bounded activity, access changes and revocation', async t => {
  const { service: target, db } = host(t)
  let credential = ''
  const source = host(t, async (address, endpoint, token, _cert, payload) => {
    assert.equal(address, origin)
    if (endpoint === CLAIM) return target.claim(token)
    credential = token
    return target.feed(token, payload)
  })
  const local = source.service
  assert.throws(() => target.invite('one', origin, 'two', 'PC'))
  db.update(projects).set({ visibility: 'shared' }).run()
  for (let i = 0; i < 60; i++) {
    db.insert(conversations).values({ id: String(i), projectId: i === 1 ? 'one' : 'two', userId: i === 2 ? 'two' : 'one',
      title: 'work', status: i < 4 ? 'awaiting_input' : 'idle', archivedAt: i === 3 ? 100 : null,
      config: '{}', agent: 'codex', createdAt: i, updatedAt: i }).run()
  }
  const { code } = target.invite('one', origin, 'two', 'PC')
  const token = code.split(' ')[2]!
  assert.throws(() => target.feed(token))
  await assert.rejects(target.connect('one', code), { code: 'machine_self' })
  const { id } = await local.connect('two', code)
  assert.throws(() => target.claim(token))
  assert.throws(() => target.feed(token))
  assert.equal(local.list('one', null).links.length, 0)
  await assert.rejects(local.activity('one', id))
  assert.throws(() => local.remove('one', 'links', id))
  assert.throws(() => local.setPins('one', id, ['two']))
  assert.equal(local.list('two', null).links[0]!.pins, null)
  local.setPins('two', id, ['two', 'two'])
  assert.deepEqual(local.list('two', null).links[0]!.pins, ['two'])
  local.setPins('two', id, [])
  assert.deepEqual(local.list('two', null).links[0]!.pins, [])
  db.update(projects).set({ color: '#0077cc' }).run()
  const catalog = await local.activity('two', id, { action: 'list', catalog: true, offset: 0 })
  assert.ok('projects' in catalog)
  assert.deepEqual(catalog.projects, [{ id: 'two', name: 'two', color: '#0077cc', running: 0, awaiting: 1 }])
  assert.deepEqual(catalog.sessions, [])
  assert.deepEqual(catalog.agents, [])
  const result = await local.activity('two', id)
  assert.ok('sessions' in result)
  assert.equal(result.more, true)
  assert.equal(result.sessions.length, 50)
  assert.deepEqual(result.sessions.slice(0, 2).map(s => s.id), ['0', '59'])
  assert.deepEqual(Object.keys(result.sessions[0]!).sort(), ['agent', 'id', 'projectId', 'status', 'title', 'updatedAt'])
  assert.ok(credential && !JSON.stringify(source.db.select().from(machineLinks).all()).includes(credential))
  assert.ok(!JSON.stringify(db.select().from(machineGrants).all()).includes(credential))
  db.update(projects).set({ visibility: 'private' }).run()
  await assert.rejects(local.activity('two', id))
  db.update(projects).set({ visibility: 'shared' }).run()
  const grant = target.list('one', origin).grants[0]!
  assert.equal(grant.expiresAt, null)
  assert.throws(() => target.remove('two', 'grants', grant.id))
  target.remove('one', 'grants', grant.id)
  await assert.rejects(local.activity('two', id))
  local.remove('two', 'links', id)
  assert.equal(local.list('two', null).links.length, 0)
})

test('expired or cancelled invitations cannot be redeemed', t => {
  const { db, service } = host(t)
  const issue = () => service.invite('one', origin, 'one', 'Mac').code.split(' ')[2]!
  const cancelled = issue()
  service.remove('one', 'grants', service.list('one', origin).grants[0]!.id)
  assert.throws(() => service.claim(cancelled))
  const expired = issue()
  db.update(machineGrants).set({ expiresAt: 1 }).where(eq(machineGrants.userId, 'one')).run()
  assert.throws(() => service.claim(expired))
  assert.deepEqual(service.list('one', origin).grants, [])
})

test('only machine credentials can read a feed and invalid actions stay out of request validation logs', t => {
  const { service } = host(t)
  const code = service.invite('one', origin, null, 'Mac').code.split(' ')[2]!
  const { token } = service.claim(code)
  const malformed = { action: 'send', text: 'private draft' }
  for (const header of ['', 'Bearer ' + token, AUTH + code, AUTH + randomUUID()]) {
    assert.throws(() => service.receive(ACTIVITY, header, malformed), { code: 'unauthorized' })
  }
  assert.throws(() => service.receive(ACTIVITY, AUTH + token, malformed), { code: 'machine_refused' })
  assert.throws(() => service.receive(ACTIVITY, AUTH + token, { action: 'list' }, true), { code: 'unauthorized' })
  assert.throws(() => service.receive('/api/projects', AUTH + token, {}), { code: 'unauthorized' })
})

// An opt-in integration check in an isolated network namespace, never on a developer's LAN.
test('two TLS peers, wrong machine, disconnect, restart and revoke', { skip: process.env.TEST_MACHINE_LAN !== 'isolated' }, async t => {
  const a = host(t)
  const b = host(t)
  const first = '192.168.201.1'
  const second = '192.168.201.2'
  try {
    await a.service.lan.set(first)
    await b.service.lan.set(second)
    const { code } = a.service.invite('one', null, null, 'Peer', false, true)
    assert.throws(() => a.service.claim(code.split(' ')[2]!), 'a LAN invitation cannot be used on the web listener')
    await assert.rejects(b.service.connect('one', code, second), { code: 'machine_offline' })
    const { id } = await b.service.connect('one', code)
    assert.ok('sessions' in await b.service.activity('one', id))
    await assert.rejects(b.service.relocation.change('two', id, first), { code: 'machine_missing' })
    await assert.rejects(b.service.relocation.change('one', id, second), { code: 'machine_offline' })
    await assert.rejects(b.service.relocation.change('one', id, '127.0.0.1'), { code: 'machine_host' })
    await b.service.relocation.change('one', id, first)
    assert.ok('sessions' in await b.service.activity('one', id))
    await a.service.lan.set(null)
    await assert.rejects(b.service.activity('one', id), { code: 'machine_offline' })
    await a.service.lan.set(first)
    assert.ok('sessions' in await b.service.activity('one', id))
    a.service.remove('one', 'grants', a.service.list('one', null).grants[0]!.id)
    await assert.rejects(b.service.activity('one', id), { code: 'machine_denied' })
    const request = await b.service.lan.pairings.begin('one', first)
    const incoming = a.service.list('one', null, true).lan!.requests[0]!
    assert.equal(a.service.list('two', null, false).lan, null)
    assert.match(request.verification, /^[0-9A-F]{4} [0-9A-F]{4} [0-9A-F]{4}$/)
    assert.equal(incoming.verification, request.verification)
    await assert.rejects(b.service.finish('one', request.id), { code: 'machine_denied' })
    a.service.approve('one', incoming.id, 'one', 'Laptop', true)
    assert.throws(() => a.service.approve('one', incoming.id, 'one', 'Again', true))
    await assert.rejects(b.service.finish('two', request.id), { code: 'machine_expired' })
    const result = await b.service.finish('one', request.id)
    assert.ok('sessions' in await b.service.activity('one', result.id))
    await assert.rejects(b.service.finish('one', request.id), { code: 'machine_expired' })
  } finally { await Promise.all([a.service.lan.stop(), b.service.lan.stop()]) }
})

test('all-project links use the target CLI, send into an existing session and return only main-thread text', async t => {
  const { db } = host(t)
  const log = new EventLog(db)
  const sent: string[] = []
  const runtime = {
    log, events: new AppEvents(), worktreeStatus: { known: () => null },
    registry: {
      all: () => builtinAgentSchema.options.map(kind => ({ kind })),
      adapter: () => ({ resolveDefaults: async (config: unknown) => config }),
    },
    sessions: {
      assertCliEnabled() {},
      sendMessage: async (id: string, messageId: string, text: string) => {
        sent.push(text)
        log.append(id, { type: 'message.completed', messageId, role: 'user', parentToolCallId: null, blocks: [{ type: 'text', text }] })
      },
    },
  } as unknown as Runtime
  const destination = new MachinesService(db, Buffer.alloc(32, 2), undefined, runtime)
  const { service, db: source } = host(t, async (_, path, token, _cert, payload) =>
    destination.receive(path, 'SillageMachine ' + token, payload))
  const connect = async (write: boolean, project: string | null) => {
    const { code } = destination.invite('one', origin, project, 'Remote machine', write)
    return (await service.connect('two', code)).id
  }
  const link = await connect(true, null)
  const readOnly = await connect(false, 'one')
  const listing = await service.activity('two', link)
  assert.ok('projects' in listing)
  assert.deepEqual(listing.projects.map(p => p.id), ['one'])
  const start = { action: 'start', agent: 'codex', projectId: 'one', clientMessageId: randomUUID(), text: 'Start on Mac' } as const
  await assert.rejects(service.activity('two', readOnly, start))
  await assert.rejects(service.activity('two', link, { ...start, projectId: 'two' }))
  for (const agent of builtinAgentSchema.options) {
    const result = await service.activity('two', link, { ...start, agent, clientMessageId: randomUUID() })
    assert.ok('id' in result)
    assert.equal(db.select().from(conversations).where(eq(conversations.id, result.id)).get()?.agent, agent)
  }
  assert.equal(source.select().from(conversations).all().length, 0)
  const id = db.select().from(conversations).get()!.id
  const send = { action: 'send', projectId: 'one', id, clientMessageId: randomUUID(), text: 'Follow up' } as const
  await assert.rejects(service.activity('two', readOnly, send))
  await assert.rejects(service.activity('two', link, { ...send, projectId: null }))
  await assert.rejects(service.activity('two', link, { action: 'thread', projectId: 'two', id }))
  await service.activity('two', link, send)
  assert.equal(sent.length, 7)
  const append = (text: string, parentToolCallId: string | null) => log.append(id, { type: 'message.completed',
    messageId: randomUUID(), role: 'assistant', parentToolCallId, blocks: [{ type: 'text', text }] })
  append('Private subagent work', 'tool')
  append('Done', null)
  const thread = await service.activity('two', readOnly, { action: 'thread', projectId: 'one', id })
  assert.ok('messages' in thread)
  assert.deepEqual(thread.messages.map(m => m.text), ['Start on Mac', 'Follow up', 'Done'])
  assert.equal(thread.writable, false)
  assert.equal(thread.pending, false)
  const queue = new MessageQueue(db, log)
  const queued = queue.accept(id, { clientMessageId: randomUUID(), text: 'Not delivered yet', attachments: [], mentions: [], skills: [] }, 'queued')
  const waiting = await service.activity('two', readOnly, { action: 'thread', projectId: 'one', id })
  assert.ok('messages' in waiting && waiting.pending)
  assert.deepEqual(waiting.messages, thread.messages, 'a pending message stays on the host until delivered')
  queue.cancel(id, queued)
  for (let i = 0; i < 61; i++) append('Reply ' + i, null)
  const latest = await service.activity('two', readOnly, { action: 'thread', projectId: 'one', id })
  assert.ok('messages' in latest && latest.before)
  assert.equal(latest.messages.length, 60)
  assert.equal(latest.messages[0]?.text, 'Reply 1')
  const older = await service.activity('two', readOnly, { action: 'thread', projectId: 'one', id, before: latest.before })
  assert.ok('messages' in older)
  assert.deepEqual(older.messages.map(m => m.text), ['Start on Mac', 'Follow up', 'Done', 'Reply 0'])
  assert.equal(older.before, null)
  for (let i = 0; i < 4; i++) append('a'.repeat(65_000), null)
  const bounded = await service.activity('two', readOnly, { action: 'thread', projectId: 'one', id })
  assert.ok('messages' in bounded)
  assert.deepEqual(bounded.messages.map(m => m.text.length), [64_000, 64_000, 64_000])
  assert.equal(bounded.before, bounded.messages[0]!.seq)
  db.insert(conversationProjectMoves).values({ id: randomUUID(), conversationId: id, fromProjectId: 'one',
    fromCwd: '/one', toProjectId: 'two', createdAt: Date.now() }).run()
  await assert.rejects(service.activity('two', link, { ...send, clientMessageId: randomUUID() }))
  assert.equal(sent.length, 7, 'a pending move cannot take a remote write into a different project')
  db.delete(conversationProjectMoves).where(eq(conversationProjectMoves.conversationId, id)).run()
  db.update(conversations).set({ archivedAt: 123 }).where(eq(conversations.id, id)).run()
  await assert.rejects(service.activity('two', link, send))
  await assert.rejects(service.activity('two', link, { action: 'thread', projectId: 'one', id }))
})

async function composerPair(t: TestContext) {
  const { db } = host(t)
  const log = new EventLog(db)
  const state = {
    quota: 'free' as QuotaReadCost | null, reads: [] as (string | null)[], descriptions: 0, active: 0,
    probes: 0, reloads: 0, offline: false, stalled: false, large: false, guest: true,
    duringProbe: () => {}, applied: null as AgentConfig | null,
  }
  const quotas = new QuotaBoard(db, log)
  const usage = (agent: AgentKind, account: string | null): AgentUsage => ({
    agent, fetchedAt: Date.now(), limitsAvailable: true, plan: 'Pro',
    windows: [{ id: 'five_hour', label: '5 h', resetsAt: null, utilization: account ? 0.21 : 0.89 }],
    credits: { label: 'PRIVATE', utilization: 0.1, detail: 'PRIVATE', enabled: true },
    resetCredits: { available: 2, nextExpiresAt: null, title: 'PRIVATE', description: 'PRIVATE' },
  })
  const read = async (agent: AgentKind, account: string | null) => {
    state.reads.push(account)
    state.duringProbe()
    if (state.offline) throw new Error('PRIVATE')
    return usage(agent, account)
  }
  const runtime = {
    log, quotas, events: new AppEvents(), worktreeStatus: { known: () => null }, prices: null,
    config: { mcp: { sillageServer: true }, skills: { library: true } },
    accounts: { get: () => ({
      list: (user: string) => user === 'one' ? [
        { id: 'guest', label: 'Studio', ready: state.guest, quota: state.quota, credential: 'PRIVATE' },
        { id: 'logged-out', label: 'PRIVATE', ready: false },
      ] : [],
      resolve: () => ({ missing: 'agent_account_not_found', message: 'PRIVATE', refuse: true }),
      credential: (user: string, id: string) => user === 'one' && id === 'guest' ? 'PRIVATE' : null,
    }) },
    sandboxSupport: { read: async () => ({ state: 'available', reason: 'PRIVATE', checkedAt: 1 }) },
    registry: {
      all: () => builtinAgentSchema.options.map(kind => ({ kind })),
      adapter: (kind: AgentKind) => ({
        label: 'Studio editor', kind, capabilities: () => staticCapabilities(kind),
        cli: { isEnabled: false, describe: async () => {
          state.descriptions++
          state.duringProbe()
          return { version: '2.1', installed: kind !== 'grok', binary: 'PRIVATE', path: '/PRIVATE' }
        } },
        usage: () => read(kind, null),
        usageForAccount: (id: string, credential: string) => {
          assert.equal(credential, 'PRIVATE')
          return read(kind, id)
        },
        resolveDefaults: async (config: AgentConfig) => config,
        models: async (credential?: string) => {
          state.probes++
          state.duringProbe()
          if (state.stalled) return new Promise<never>(() => {})
          if (state.offline) throw new Error('PRIVATE')
          const names = state.large ? Array.from({ length: 450 }, (_, i) => String(i)) : ['base', credential === 'PRIVATE' ? 'studio' : 'big']
          return {
            account: { organization: 'PRIVATE' }, recent: ['PRIVATE'], agents: [{ name: 'PRIVATE' }],
            outputStyles: ['Brief'], fastMode: { available: true, reason: 'PRIVATE' }, fetchedAt: 123,
            modes: [{ mode: 'plan', label: 'Plan' }],
            models: names.map((value, i) => ({
              value, displayName: value, hint: null, description: state.large ? 'x'.repeat(5000) : '', isDefault: i === 0, supportsFastMode: true,
              defaultEffort: 'medium', efforts: ['medium', 'high', 'xhigh'].map(level => ({ value: level, label: level, hint: null })),
              serviceTiers: [{ id: 'fast', name: 'Fast', description: '' }], contextWindow: 200_000,
            })),
            options: [{ id: 'verbose', role: 'other', type: 'boolean', current: false, choices: [], source: 'config', name: 'Verbose', description: null }],
          }
        },
      }),
    },
    sessions: {
      useCli() { state.active++; return () => { state.active-- } },
      assertCliEnabled() {}, appliedConfig: () => state.applied, reloadConfig: async () => { state.reloads++ },
      sendMessage: async (id: string, clientMessageId: string, text: string, attachments: OutgoingAttachment[] = []) => {
        new MessageQueue(db, log).accept(id, { clientMessageId, text, attachments, mentions: [], skills: [] }, 'queued')
      },
    },
  } as unknown as Runtime
  const destination = new MachinesService(db, Buffer.alloc(32, 2), undefined, runtime)
  const { db: local, service } = host(t, async (_, path, token, _cert, payload) =>
    destination.receive(path, AUTH + token, payload))
  const connect = async (write: boolean) => (await service.connect('two',
    destination.invite('one', origin, 'one', 'Mac', write).code)).id
  const writable = await connect(true)
  const readOnly = await connect(false)
  const call = (action: MachineAction, link = writable) => service.activity('two', link, action)
  const settings = async (agent: AgentKind, id?: string, account?: string) => {
    const data = await call({ action: 'settings', projectId: 'one', id, agent, account })
    return machineComposerSchema.parse(data)
  }
  const stored = (id: string) => JSON.parse(db.select().from(conversations).where(eq(conversations.id, id)).get()!.config)
  return { db, local, call, settings, state, stored, readOnly, quotas, usage, destination, service, runtime }
}

test('the composer runs in the destination account and never forwards paths, MCP transports or CLI login metadata', async t => {
  const { db, local, call, settings, state, stored, readOnly } = await composerPair(t)
  const preset = { ...DEFAULT_CLAUDE_CONFIG, model: 'base', maxTurns: 7, additionalDirectories: ['/PRIVATE'], maxBudgetUsd: 2 }
  db.update(projects).set({ defaultConfig: JSON.stringify({ claude: preset }) }).where(eq(projects.id, 'one')).run()
  for (const projectId of [null, 'one', 'two']) {
    db.insert(mcpServers).values({ id: projectId ?? 'global', projectId, name: projectId === 'two' ? 'PRIVATE' : projectId ?? 'Docs',
      transport: '{"command":"PRIVATE"}', createdAt: 1, updatedAt: 1 }).run()
  }
  const request = { action: 'settings', agent: 'claude', projectId: 'one' } as const
  await assert.rejects(call(request, readOnly))
  await assert.rejects(call({ ...request, projectId: 'two' }))
  await assert.rejects(call({ ...request, projectId: null }))
  await assert.rejects(call({ ...request, account: 'logged-out' }))
  assert.equal(state.probes, 0)
  const draft = await settings('claude')
  assert.equal(JSON.stringify(draft).includes('PRIVATE'), false)
  assert.deepEqual(draft.accounts, [{ id: 'guest', label: 'Studio', quota: 'free' }])
  assert.deepEqual(draft.servers.map(row => row.id).sort(), ['global', 'one'])
  assert.ok(draft.config.agent === 'claude' && draft.config.maxBudgetUsd === 2)
  assert.equal(draft.config.maxTurns, null)
  assert.equal(draft.catalog?.models[1]?.value, 'big')
  assert.equal((await settings('claude', undefined, 'guest')).catalog?.models[1]?.value, 'studio')
  const launch = { action: 'launch', agent: 'claude', projectId: 'one', revision: draft.revision,
    clientMessageId: randomUUID(), text: 'Start on Mac', changes: {
      account: 'guest', model: 'studio', effort: 'high', permissionMode: 'plan', maxBudgetUsd: 5, mcpServers: ['global'],
      advisorModel: 'studio', outputStyle: 'Brief', bashSandbox: true, fastMode: true,
    } } as const
  for (const changes of [{ agent: 'codex' }, { maxBudgetUsd: -2 }, { maxTurns: 1 }, { account: 'not-mine' }, { model: 'not-listed' },
    { additionalDirectories: ['/tmp'] }, { mcpServers: ['two'] }, { mcpServers: ['one'] }, { neverAskInBypass: true }, { account: 'guest', model: 'big' }]) {
    await assert.rejects(call({ ...launch, changes }))
  }
  await assert.rejects(call(launch, readOnly))
  const created = await call(launch)
  assert.ok('id' in created)
  const { id } = created
  assert.deepEqual(stored(id), { ...preset, ...launch.changes })
  state.applied = preset
  const opened = await settings('claude', id)
  assert.equal(JSON.stringify(opened).includes('PRIVATE'), false)
  assert.equal(opened.applied?.model, 'base')
  const edit = { action: 'configure', agent: 'claude', projectId: 'one', id, revision: opened.revision, changes: { maxBudgetUsd: 10 } } as const
  await assert.rejects(call(edit, readOnly))
  await assert.rejects(call({ ...edit, agent: 'codex' }))
  await assert.rejects(call({ ...edit, projectId: 'two' }))
  const changed = await call(edit)
  assert.ok('revision' in changed && changed.revision !== edit.revision)
  assert.equal(state.reloads, 1)
  await assert.rejects(call({ action: 'send', projectId: 'one', id, revision: edit.revision,
    clientMessageId: randomUUID(), text: 'I still see the previous budget' }))
  await assert.rejects(call(edit), 'a stale client must reload')
  await call(launch)
  assert.equal(stored(id).maxBudgetUsd, 10, 'a retried first send does not revert later edits')
  assert.equal(db.select().from(conversations).all().length, 1)
  assert.equal(local.select().from(conversations).all().length, 0)
  assert.deepEqual(stored(id).additionalDirectories, ['/PRIVATE'])
  const thread = await call({ action: 'thread', id, projectId: 'one' }, readOnly)
  assert.ok('messages' in thread && !thread.revision && !('config' in thread.session))
  assert.equal((await settings('claude')).config.model, 'base')
  state.offline = true
  const fallback = await settings('claude', id)
  assert.equal(fallback.catalog, null)
  assert.equal(fallback.config.model, 'studio')
  await call({ ...edit, revision: fallback.revision, changes: { maxBudgetUsd: null } })
  assert.equal(stored(id).maxBudgetUsd, null)
})

test('each CLI uses its own settings and rechecks authorization after a remote catalog probe', async t => {
  const { db, call, settings, state, stored } = await composerPair(t)
  for (const [agent, changes] of [
    ['codex', { model: 'big', reasoningEffort: 'high', sandbox: 'read-only', askForApproval: 'untrusted', collaborationMode: 'plan', serviceTier: 'fast' }],
    ['opencode', { variant: 'high', primaryAgent: 'plan', permissions: { bash: 'deny', edit: 'ask', webfetch: 'allow' } }],
    ['grok', { reasoningEffort: 'high', webSearch: false, permissionMode: 'plan' }],
    ['antigravity', { model: 'big', permissionMode: 'auto_edit' }],
    ['copilot', { mode: 'plan', allowAll: 'auto', autoTier: 'balance' }],
    ['acp-editor', { options: { verbose: true } }],
  ] as const) {
    const { revision } = await settings(agent)
    const launch = { action: 'launch', text: 'Hello', clientMessageId: randomUUID(), projectId: 'one', agent, revision, changes } as const
    if (agent === 'acp-editor') await assert.rejects(call({ ...launch, changes: { options: { unlisted: true } } }))
    if (agent === 'codex') {
      await assert.rejects(call({ ...launch, changes: { reasoningEffort: 'unsupported' } }))
      await assert.rejects(call({ ...launch, changes: { serviceTier: 'unsupported' } }))
    }
    const result = await call(launch)
    assert.ok('id' in result)
    const saved = stored(result.id)
    for (const [key, value] of Object.entries(changes)) assert.deepEqual(saved[key], value)
    if (agent === 'codex') {
      const session = await settings(agent, result.id)
      await call({ action: 'configure', id: result.id, projectId: 'one', agent, revision: session.revision, changes: { serviceTier: 'default' } })
      assert.equal(stored(result.id).serviceTier, 'default', 'standard speed remains available beside faster tiers')
    }
  }
  const list = await call({ action: 'list', projectId: 'one', offset: 0 })
  assert.ok('sessions' in list)
  assert.deepEqual(list.customAgents, [{ agent: 'acp-editor', label: 'Studio editor' }])
  const { revision } = await settings('claude')
  state.duringProbe = () => db.delete(machineGrants).run()
  await assert.rejects(call({ action: 'launch', agent: 'claude', text: 'No', clientMessageId: randomUUID(), projectId: 'one', revision, changes: { model: 'big' } }))
  assert.equal(db.select().from(conversations).all().length, 6)
})

test('a stale draft or a missing account never launches a different configuration', async t => {
  const { db, call, settings, state } = await composerPair(t)
  const { revision } = await settings('claude')
  db.update(projects).set({ defaultConfig: JSON.stringify({ ...DEFAULT_CLAUDE_CONFIG, account: 'logged-out', maxBudgetUsd: 5 }) })
    .where(eq(projects.id, 'one')).run()
  const draft = await settings('claude')
  assert.equal(draft.catalog, null, 'the host refused to substitute its own login')
  assert.equal(state.probes, 1)
  assert.notEqual(draft.revision, revision)
  const start = { action: 'launch', agent: 'claude', text: 'Start', clientMessageId: randomUUID(),
    projectId: 'one', revision, changes: { maxBudgetUsd: 10 } } as const
  await assert.rejects(call(start))
  await assert.rejects(call({ ...start, revision: draft.revision }), 'a fresh revision still cannot pick a different login')
  assert.equal(db.select().from(conversations).all().length, 0)
  assert.ok('id' in await call({ ...start, revision: draft.revision, changes: { account: null } }))
  state.duringProbe = () => { state.guest = false }
  await assert.rejects(settings('claude', undefined, 'guest'), 'an account removed during the probe contributes no models')
})

test('a concurrent budget change is returned with its current revision, but an account change invalidates the probe', async t => {
  const { db, settings, state } = await composerPair(t)
  const initial = await settings('claude')
  const preset = (change: Partial<typeof DEFAULT_CLAUDE_CONFIG>) =>
    db.update(projects).set({ defaultConfig: JSON.stringify({ ...DEFAULT_CLAUDE_CONFIG, ...change }) }).where(eq(projects.id, 'one')).run()
  state.duringProbe = () => preset({ maxBudgetUsd: 2 })
  const fresh = await settings('claude')
  assert.ok(fresh.config.agent === 'claude' && fresh.config.maxBudgetUsd === 2)
  assert.notEqual(fresh.revision, initial.revision)
  assert.equal(fresh.revision, (await settings('claude')).revision)
  state.duringProbe = () => preset({ account: 'guest' })
  await assert.rejects(settings('claude'))
})

test('slow and oversized model catalogs leave the other controls available before the LAN timeout', async t => {
  const { settings, state } = await composerPair(t)
  state.large = true
  const large = await settings('claude')
  assert.equal(large.catalog, null)
  assert.equal(large.accounts[0]?.id, 'guest')
  state.stalled = true
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const pending = settings('claude')
  await new Promise<void>(resolve => setImmediate(resolve))
  t.mock.timers.tick(6000)
  const slow = await pending
  assert.equal(slow.catalog, null)
  assert.deepEqual(slow.config, large.config)
  assert.equal(slow.sandbox?.state, 'available')
  state.stalled = state.large = false
  assert.equal((await settings('claude')).catalog?.models[0]?.value, 'base')
})

test('only an all-project writer can start a personal discussion in a new host directory, exactly once', async t => {
  const { db, local, service, destination, runtime, call } = await composerPair(t)
  const data = await mkdtemp(join(tmpdir(), 'sillage-personal-'))
  t.after(() => rm(data, { recursive: true, force: true }))
  Object.assign(runtime.config, { paths: { data } })
  Object.assign(runtime, { attachments: new AttachmentStore(db, join(data, 'attachments')) })
  const all = async (write: boolean, files: boolean) => (await service.connect('two',
    destination.invite('one', origin, null, 'Mac', write, false, files).code)).id
  const writer = await all(true, true)
  const reader = await all(false, true)
  const noFiles = await all(true, false)
  const list = { action: 'list', projectId: null, offset: 0 } as const
  assert.equal(machineReplies.list.parse(await call(list, reader)).personalDraft, undefined)
  assert.equal(machineReplies.list.parse(await call(list, writer)).personalDraft, 1)
  const draft = { action: 'draft', projectId: null } as const
  await assert.rejects(call(draft))
  await assert.rejects(call(draft, reader))
  const options = machineReplies.draft.parse(await call(draft, writer))
  assert.ok(options.agents.length)
  assert.deepEqual(options.topics, [])
  assert.deepEqual(options.worktrees, [])
  assert.equal(options.newTopic, undefined)
  assert.equal(options.treeBase, undefined)
  const config = machineComposerSchema.parse(await call({ action: 'settings', agent: 'claude', projectId: null }, writer))
  assert.equal(config.draftCommands, undefined)
  const message = { action: 'launchIn', projectId: null, worktreeId: null, topicId: null,
    clientMessageId: randomUUID(), text: 'Personal notes', agent: 'claude', revision: config.revision, changes: {} } as const
  await assert.rejects(call(message))
  await assert.rejects(call(message, reader))
  await assert.rejects(call({ ...message, worktreeId: 'unrelated' }, writer))
  await assert.rejects(call({ ...message, topicId: 'unrelated' }, writer))
  const upload = { action: 'file', projectId: null, sessionId: null, worktreeId: null,
    request: { kind: 'upload', filename: 'draft.txt', transferId: randomUUID(), total: 1, data: 'YQ==', offset: 0 } } as const
  await assert.rejects(call(upload, noFiles))
  await assert.rejects(call(upload, reader))
  await assert.rejects(call({ ...upload, worktreeId: 'unrelated' }, writer))
  await assert.rejects(call({ ...upload, request: { kind: 'list', source: 'project', path: '', offset: 0 } }, writer))
  const attached = machineReplies.file.parse(await call(upload, writer)).result
  assert.ok(attached.kind === 'attached')
  const post = { action: 'postFiles' as const, attachments: [attached.attachment], message }
  await assert.rejects(call({ ...post, message: { ...message, projectId: 'one' } }, writer))
  assert.deepEqual(db.select().from(personalWorkspaces).all(), [])
  const receipt = { action: 'receipt', projectId: null, id: null, clientMessageId: message.clientMessageId } as const
  await assert.rejects(call(receipt))
  assert.equal(machineReplies.receipt.parse(await call(receipt, writer)).receivedIn, null)
  const { id } = machineReplies.postFiles.parse(await call(post, writer))
  assert.equal(machineReplies.receipt.parse(await call(receipt, writer)).receivedIn, id)
  assert.deepEqual(await call(post, writer), { id, outcome: 'ok' })
  const [dir] = db.select().from(personalWorkspaces).all()
  assert.ok(dir && dir.userId === 'one' && dir.path === join(data, 'discussions', 'one', dir.id))
  assert.ok((await stat(dir.path)).isDirectory())
  assert.equal(db.select().from(personalWorkspaces).all().length, 1)
  const [row] = db.select().from(conversations).where(eq(conversations.id, id)).all()
  assert.ok(row && row.workspaceId === dir.id && row.userId === 'one' && row.projectId === null)
  assert.deepEqual(local.select().from(personalWorkspaces).all(), [])
  const visible = machineReplies.list.parse(await call(list, reader))
  assert.deepEqual(visible.sessions.map(row => row.id), [id])
  assert.ok(!JSON.stringify(visible).includes(data))
})

test('draft context is only requested on a writable project, never by polling, and contains no paths or other users’ activity', async t => {
  const { db, call, state, settings, readOnly } = await composerPair(t)
  for (const project of ['one', 'two']) {
    db.insert(worktrees).values({ id: project, projectId: project, name: project, path: '/PRIVATE', baseRef: 'PRIVATE',
      createdBy: project, createdAt: 1 }).run()
    db.insert(topics).values({ id: project, projectId: project, name: project, nameKey: project, color: '#123abc',
      createdBy: project, createdAt: 1, createdByConversationId: 'PRIVATE' }).run()
  }
  db.insert(worktrees).values({ id: 'old', projectId: 'one', name: 'PRIVATE', path: '/PRIVATE', baseRef: 'PRIVATE',
    createdBy: 'one', createdAt: 1, removedAt: 2 }).run()
  for (const [i, userId] of ['one', 'two', 'one'].entries()) {
    db.insert(conversations).values({ id: String(i), projectId: 'one', userId, agent: 'codex', status: 'idle', config: '{}', createdAt: 1,
      title: 'PRIVATE', archivedAt: i === 2 ? 10 : null, updatedAt: i + 1 }).run()
  }
  const list = { action: 'list', projectId: 'one', offset: 0 } as const
  assert.equal(machineReplies.list.parse(await call(list)).draft, 1)
  assert.equal(machineReplies.list.parse(await call(list, readOnly)).draft, undefined)
  assert.equal(machineReplies.list.parse(await call({ ...list, catalog: true })).draft, undefined)
  const request = { action: 'draft', projectId: 'one' } as const
  await assert.rejects(call(request, readOnly))
  await assert.rejects(call({ ...request, projectId: 'two' }))
  assert.equal(state.descriptions, 0)
  const context = machineReplies.draft.parse(await call(request))
  assert.equal(JSON.stringify(context).includes('PRIVATE'), false)
  assert.equal(context.agents.find(row => row.agent === 'codex')?.lastUsed, 1)
  assert.equal(context.agents.find(row => row.agent === 'grok')?.installed, false)
  assert.deepEqual(context.worktrees, [{ id: 'one', name: 'one' }])
  assert.deepEqual(context.topics, [{ id: 'one', name: 'one', color: '#123abc' }])
  assert.equal(state.probes, 0)
  assert.equal(state.active, 0)
  assert.equal(state.reads.length, 0)

  const { revision } = await settings('claude')
  const launch = { action: 'launchIn', projectId: 'one', worktreeId: 'one', topicId: 'one', agent: 'claude',
    clientMessageId: randomUUID(), text: 'Start in the tree', changes: { maxBudgetUsd: 5 }, revision } as const
  await assert.rejects(call(launch, readOnly))
  await assert.rejects(call({ ...launch, worktreeId: 'two' }))
  await assert.rejects(call({ ...launch, worktreeId: 'old' }))
  await assert.rejects(call({ ...launch, topicId: 'two' }))
  const made = await call(launch)
  assert.ok('id' in made)
  const stored = db.select().from(conversations).where(eq(conversations.id, made.id)).get()!
  assert.equal(stored.worktreeId, 'one')
  assert.equal(stored.topicId, 'one')
  assert.equal(JSON.parse(stored.config).maxBudgetUsd, 5)
  assert.deepEqual(await call(launch), made)
  await assert.rejects(call({ ...launch, worktreeId: null }))
  state.duringProbe = () => { db.update(worktrees).set({ removedAt: 100 }).run() }
  await assert.rejects(call({ ...launch, clientMessageId: randomUUID(), changes: { model: 'big' } }))
  assert.equal(db.select().from(conversations).all().length, 4)
})

test('remote quotas are per account, share the target’s free-read cache, and expose no credits', async t => {
  const { call, state, readOnly, quotas } = await composerPair(t)
  const own = { action: 'usage', agent: 'claude', projectId: 'one', account: null } as const
  for (const action of [own, { ...own, account: 'guest' }]) await assert.rejects(call(action, readOnly))
  await assert.rejects(call({ ...own, projectId: 'two' }))
  await assert.rejects(call({ ...own, agent: 'opencode' }))
  await assert.rejects(call({ ...own, account: 'logged-out' }))
  await assert.rejects(call({ ...own, account: 'other' }))
  assert.equal(state.reads.length, 0)
  const first = machineReplies.usage.parse(await call(own))
  assert.equal(first.usage?.windows[0]?.utilization, 0.89)
  assert.equal(first.usage?.credits, null)
  assert.ok(first.usage && !('resetCredits' in first.usage))
  assert.equal(JSON.stringify(first).includes('PRIVATE'), false)
  assert.deepEqual(await call(own), first)
  const extra = machineReplies.usage.parse(await call({ ...own, account: 'guest' }))
  assert.equal(extra.usage?.windows[0]?.utilization, 0.21)
  assert.deepEqual(state.reads, [null, 'guest'])
  assert.equal(quotas.reading('claude', 'guest').usage?.credits?.label, 'PRIVATE')
  assert.equal(state.active, 0)
  assert.equal(state.probes, 0)
})

test('a linked editor refuses a draft or quota addressed to another project, login or CLI', async t => {
  const { service: target } = host(t)
  let answer: unknown
  const { service } = host(t, async (_, path, token) => path === CLAIM ? target.claim(token) : answer)
  const link = await service.connect('two', target.invite('one', origin, 'one', 'Mac', true).code)
  const call = (action: MachineAction) => service.activity('two', link.id, action)
  const incompatible = { code: 'machine_version' }
  answer = { projectId: 'other', agents: [], worktrees: [], topics: [] }
  await assert.rejects(call({ action: 'draft', projectId: 'one' }), incompatible)
  const action = { action: 'usage', projectId: 'one', agent: 'codex', account: 'work' } as const
  const usage = { agent: 'codex', fetchedAt: 123, plan: 'Pro', credits: null, limitsAvailable: true, windows: [] }
  const current = { agent: 'codex', account: 'work', projectId: 'one', usage }
  for (const mismatch of [{ projectId: 'other' }, { account: null }, { agent: 'grok' }, { usage: { ...usage, agent: 'claude' } }]) {
    answer = { ...current, ...mismatch }
    await assert.rejects(call(action), incompatible)
  }
  answer = { ...current, usage: { ...usage, resetCredits: { available: 2 }, email: 'PRIVATE' } }
  assert.deepEqual(await call(action), current)
})

test('remote quota reads never spend a turn, query API keys or retry a failing CLI in a loop', async t => {
  const { call, state, quotas, usage } = await composerPair(t)
  const extra = { action: 'usage', agent: 'claude', projectId: 'one', account: 'guest' } as const
  state.quota = 'turn'
  assert.equal(machineReplies.usage.parse(await call(extra)).usage, null)
  quotas.recordRead('claude', 'guest', { ...usage('claude', 'guest'), fetchedAt: 5 })
  const known = machineReplies.usage.parse(await call(extra))
  assert.equal(known.usage?.windows[0]?.utilization, 0.21)
  assert.equal(known.usage?.fetchedAt, 5)
  state.quota = null
  await assert.rejects(call(extra))
  assert.equal(state.reads.length, 0)
  state.offline = true
  const own = { ...extra, account: null }
  assert.equal(machineReplies.usage.parse(await call(own)).usage, null)
  await call(own)
  assert.deepEqual(state.reads, [null])
  assert.equal(state.active, 0)
})

test('a removed account and a grant revoked while checking CLIs or quotas invalidate the reply', async t => {
  const { db, call, state } = await composerPair(t)
  const action = { action: 'usage', agent: 'codex', projectId: 'one', account: 'guest' } as const
  state.duringProbe = () => { state.guest = false }
  await assert.rejects(call(action))
  state.duringProbe = () => { db.delete(machineGrants).run() }
  await assert.rejects(call({ ...action, account: null }))
  const again = await composerPair(t)
  again.state.duringProbe = () => { again.db.delete(machineGrants).run() }
  await assert.rejects(again.call({ action: 'draft', projectId: 'one' }))
})

async function linkedTurn(t: TestContext) {
  const { db } = host(t)
  const log = new EventLog(db)
  t.after(() => log.thread.stop())
  const id = 'conversation'
  db.insert(conversations).values({ id, userId: 'one', projectId: 'one', title: 'Review', status: 'running',
    agent: 'claude', config: JSON.stringify(DEFAULT_CLAUDE_CONFIG), createdAt: 1, updatedAt: 1 }).run()
  const calls: unknown[][] = []
  const record = (kind: string) => (...args: unknown[]) => { calls.push([kind, ...args]); return true }
  let steer = true
  const runtime = {
    log, events: new AppEvents(), worktreeStatus: { known: () => null },
    registry: { all: () => [], adapter: () => ({ capabilities: () => ({ steer, stopBackgroundTask: true }) }) },
    sessions: {
      resolvePermission: record('permission'), answerQuestion: record('question'), reviewPlan: record('plan'),
      resolveElicitation: record('elicitation'), cancelQueued: record('cancel'), resumeQueued: record('resume'),
      steerQueued: async (...args: unknown[]) => { record('steerQueued')(...args); return 'steered' },
      interrupt: record('stop'), stopBackgroundTask: record('stopBackground'), steer: record('steer'), leaveModelFallback: record('leaveFallback'),
    },
    webhooks: { taskStopped: record('webhook') },
  } as unknown as Runtime
  const target = new MachinesService(db, Buffer.alloc(32, 2), undefined, runtime)
  const { service } = host(t, async (_, path, token, _cert, payload, signal) => target.receive(path, AUTH + token, payload, false, signal))
  const connect = async (write: boolean) => (await service.connect('two', target.invite('one', origin, 'one', 'Mac', write).code)).id
  const link = await connect(true)
  const read = await connect(false)
  const append = (event: unknown) => log.append(id, sillageEventSchema.parse(event))
  const timeline = async (options: Partial<Extract<MachineAction, { action: 'timeline' }>> = {}, key = link, signal?: AbortSignal) =>
    machineReplies.timeline.parse(await service.activity('two', key, { action: 'timeline', id, projectId: 'one', ...options }, signal))
  const control = async (command: MachineControl, key = link) =>
    machineReplies.control.parse(await service.activity('two', key, { action: 'control', id, projectId: 'one', command })).outcome
  append({ type: 'message.completed', messageId: 'm', role: 'user', parentToolCallId: null,
    blocks: [{ type: 'text', text: 'Start' }, { type: 'image', mimeType: 'image/png', url: '/api/private' }] })
  append({ type: 'turn.started' })
  const expand = async (ref: MachineToolRef, key = link) =>
    machineReplies.toolBody.parse(await service.activity('two', key, { action: 'toolBody', id, projectId: 'one', ref }))
  return { db, log, target, link, read, id, append, timeline, control, expand, calls, disableSteer: () => { steer = false } }
}

test('linked turns follow partial text, tool changes and the queue, with text only on read-only links', async t => {
  const { timeline, read, append, control, calls, disableSteer } = await linkedTurn(t)
  append({ type: 'thinking.delta', messageId: 'a', text: 'Thinking', parentToolCallId: null })
  append({ type: 'message.delta', messageId: 'a', text: 'Par', parentToolCallId: null })
  const { page: first, revision } = await timeline()
  assert.ok(first && revision && first.turnRunning && first.canSteer)
  assert.equal(first.delta, false)
  assert.equal(first.items.length, 2)
  assert.doesNotMatch(JSON.stringify(first), /api\/private/)
  const waiting = timeline({ after: first.cursor, wait: true })
  append({ type: 'message.delta', messageId: 'a', text: 'tial', parentToolCallId: null })
  const patch = (await waiting).page!
  assert.equal(patch.delta, true)
  assert.ok(patch.items.length === 1 && patch.items[0]?.kind === 'message')
  assert.equal(patch.items[0].streamingText, 'Partial')
  append({ type: 'tool.started', name: 'Bash', toolCallId: 'tool', input: {
    command: 'pwd', token: 'secret', args: ['Bearer secret', 'https://app.example/?code=secret'],
  }, parentToolCallId: null })
  append({ type: 'message.queued', queueId: 'queued', text: 'Next', attachmentCount: 0 })
  const tool = (await timeline({ after: patch.cursor })).page!
  assert.equal(tool.items.at(-1)?.kind, 'tool')
  assert.equal(tool.queued[0]?.text, 'Next')
  assert.doesNotMatch(JSON.stringify(tool), /secret/)
  append({ type: 'tool.completed', toolCallId: 'tool', output: '/tmp/'.repeat(40_000), durationMs: 234, isError: false })
  const update = (await timeline({ after: tool.cursor })).page!
  const item = update.items[0]
  assert.ok(item?.kind === 'tool' && item.status === 'done' && item.outputRef && !item.outputBytes)
  assert.equal(item.position, tool.items.at(-1)?.position)
  assert.equal((await timeline({ after: update.cursor })).page?.items.length, 0)
  const snapshot = await timeline({}, read)
  assert.equal(snapshot.writable, false)
  assert.doesNotMatch(JSON.stringify(snapshot), /"Thinking"|Bash|Next|secret|\/tmp\/|api\/private/)
  assert.equal(snapshot.page?.canSteer, false)
  await assert.rejects(control({ kind: 'stop', turn: first.turn }, read))
  await assert.rejects(timeline({ projectId: 'two' }))
  const steer = { kind: 'steer', turn: first.turn, revision, clientMessageId: randomUUID(), text: 'One more thing' } as const
  assert.equal(await control(steer), 'ok')
  assert.equal(await control({ kind: 'steerQueued', queueId: 'queued', turn: first.turn }), 'ok')
  assert.equal(await control({ kind: 'cancelQueued', queueId: 'queued' }), 'ok')
  assert.equal(await control({ kind: 'resumeQueued', queueId: 'q', recoveryToken: randomUUID() }), 'ok')
  disableSteer()
  assert.equal(await control(steer), 'unavailable')
  append({ type: 'turn.completed', stopReason: 'end', costUsd: 0, inputTokens: 0, outputTokens: 0 })
  append({ type: 'turn.started' })
  assert.equal(await control({ kind: 'stop', turn: first.turn }), 'changed')
  const fresh = (await timeline()).page!
  assert.equal(await control({ kind: 'stop', turn: fresh.turn }), 'ok')
  assert.deepEqual(calls.map(call => call[0]), ['steer', 'steerQueued', 'cancel', 'resume', 'stop', 'webhook'])
  assert.deepEqual(calls.at(-1)?.[2], { kind: 'user', id: 'one', label: 'one' })
})

test('linked subagent threads only expose children of the selected spawn, including nested work and later progress', async t => {
  const { timeline, read, append, expand } = await linkedTurn(t)
  const spawn = (id: string, parentToolCallId: string | null) => {
    const { seq } = append({ type: 'tool.started', name: 'Agent', toolCallId: id, input: { description: 'Check the build' }, parentToolCallId })
    return { id, position: seq }
  }
  const main = spawn('first', null)
  append({ type: 'task.started', taskId: 'running', kind: 'agent', description: 'Check the build', toolCallId: main.id })
  append({ type: 'message.queued', queueId: 'pending', text: 'Root queue', attachmentCount: 0 })
  append({ type: 'message.delta', messageId: 'work', text: 'First words', parentToolCallId: main.id })
  const other = spawn('other', null)
  append({ type: 'message.delta', messageId: 'else', text: 'Other words', parentToolCallId: other.id })
  const nested = spawn('tool-child', main.id)
  const large = 'line '.repeat(4000) + 'sentinel'
  const { seq } = append({ type: 'tool.started', toolCallId: 'inspect', name: 'Read',
    input: { content: large, token: 'private' }, parentToolCallId: nested.id })
  const root = (await timeline()).page!
  assert.equal(root.subagents, 1)
  assert.doesNotMatch(JSON.stringify(root), /First words|Other words|tool-child|private|inspect/)
  const first = await timeline({ parent: main })
  assert.deepEqual(first.parent, main)
  assert.equal(first.page?.items.length, 2)
  assert.match(JSON.stringify(first.page), /First words/)
  assert.doesNotMatch(JSON.stringify(first.page), /Other words|Root queue|inspect|private/)
  const tool = (await timeline({ parent: nested })).page?.items[0]
  assert.ok(tool?.kind === 'tool' && tool.inputRef)
  assert.deepEqual(tool.inputRef.parent, nested)
  assert.equal(tool.position, seq)
  assert.doesNotMatch(JSON.stringify(tool), /private|sentinel/)
  assert.deepEqual((await expand(tool.inputRef)).value, { content: large, token: '[redacted]' })
  await assert.rejects(expand({ ...tool.inputRef, parent: main }))
  await assert.rejects(expand({ ...tool.inputRef, parent: undefined }))
  await assert.rejects(timeline({ parent: { id: 'inspect', position: seq } }))
  await assert.rejects(timeline({ parent: { ...main, id: other.id } }))
  await assert.rejects(timeline({ parent: main, projectId: 'two' }))
  await assert.rejects(timeline({ parent: main }, read))
  assert.equal((await timeline({}, read)).page?.subagents, undefined)

  append({ type: 'task.progress', taskId: 'running', activity: 'Checking', summary: 'Almost ready', toolUses: 3, totalTokens: 812, durationMs: 473 })
  const patch = (await timeline({ after: root.cursor })).page!
  const changed = patch.items[0]
  assert.ok(changed?.kind === 'tool' && changed.id === main.id)
  assert.equal(changed.task?.totalTokens, 812)
  assert.equal(changed.task?.summary, 'Almost ready')
  append({ type: 'message.delta', messageId: 'work', text: ' continue', parentToolCallId: main.id })
  const delta = (await timeline({ parent: main, after: first.page!.cursor })).page!
  assert.ok(delta.delta && delta.items.length === 1)
  assert.match(JSON.stringify(delta.items), /First words continue/)
  append({ type: 'tool.completed', toolCallId: main.id, output: 'finished', durationMs: 500, isError: false })
  append({ type: 'task.completed', taskId: 'running', status: 'completed', summary: 'OK' })
  const second = spawn(main.id, null)
  append({ type: 'message.delta', messageId: 'next', text: 'Second run', parentToolCallId: main.id })
  assert.doesNotMatch(JSON.stringify((await timeline({ parent: main })).page), /Second run/)
  const reused = (await timeline({ parent: second })).page!
  assert.equal(reused.items.length, 1)
  assert.match(JSON.stringify(reused), /Second run/)
  assert.doesNotMatch(JSON.stringify(reused), /First words|tool-child/)
})

test('stopping a linked subagent is scoped to the current detached run, not the turn or a reused task', async t => {
  const { append, timeline, control, read, calls } = await linkedTurn(t)
  const parent = { id: 'check', position: append({ type: 'tool.started', parentToolCallId: null,
    name: 'Agent', input: { description: 'Build' }, toolCallId: 'check' }).seq }
  const task = { type: 'task.started', taskId: 'worker', kind: 'agent', description: 'Compile', toolCallId: 'check', runId: 'first' }
  append(task)
  const target = async () => (await timeline({ parent })).page?.stopAgent
  assert.equal(await target(), undefined)
  append({ type: 'tool.completed', toolCallId: 'check', output: 'detached', isError: false, durationMs: 200 })
  assert.equal(await target(), undefined)
  append({ type: 'background.updated', tasks: [{ id: 'worker', kind: 'agent', description: 'Compile' }] })
  const ready = await target()
  assert.ok(ready)
  const stop = { kind: 'stopAgent', target: ready } as const
  await assert.rejects(control(stop, read))
  assert.equal(await control({ ...stop, target: { ...ready, taskId: 'another' } }), 'changed')
  append({ ...task, runId: 'next' })
  assert.equal((await target())?.runId, 'next')
  assert.equal(await control(stop), 'changed')
  assert.deepEqual(calls, [])
  const current = { ...stop, target: (await target())! }
  assert.equal(await control(current), 'ok')
  assert.deepEqual(calls, [['stopBackground', 'conversation', 'worker']])
  append({ type: 'background.updated', tasks: [] })
  await timeline({ parent })
  assert.equal(await control(current), 'changed')
  assert.equal(calls.length, 1)
})

test('child loaders page only inside their own scope and cannot disclose orphan rows', async t => {
  const { timeline, append } = await linkedTurn(t)
  const call = (id: string, parentToolCallId: string | null) => ({ id, position: append({
    type: 'tool.started', name: 'Task', toolCallId: id, input: {}, parentToolCallId,
  }).seq })
  const parent = call('top', null)
  const orphan = call('orphan', 'not-an-agent')
  for (let i = 0; i < 212; i++) append({ type: 'message.completed', messageId: 'child-' + i, role: 'assistant',
    parentToolCallId: parent.id, blocks: [{ type: 'text', text: 'Result ' + i }] })
  const tail = (await timeline({ parent })).page!
  assert.ok(tail.before)
  const start = (await timeline({ parent, before: tail.before })).page!
  assert.equal(start.items.length + tail.items.length, 212)
  assert.equal(start.before, null)
  assert.equal(start.items[0]?.id, 'child-0')
  await assert.rejects(timeline({ parent: orphan }))
})

test('a long running command keeps showing its newest lines over the link', async t => {
  const { timeline, read, append } = await linkedTurn(t)
  append({ type: 'tool.started', name: 'Bash', toolCallId: 'live', input: { command: 'pnpm test' }, parentToolCallId: null })
  for (let i = 0; i < 10; i++) append({ type: 'tool.output_delta', toolCallId: 'live', chunk: 'line\n'.repeat(1200) })
  const first = (await timeline()).page!
  append({ type: 'tool.output_delta', toolCallId: 'live', chunk: 'Last passing test ✓\n' })
  const fresh = (await timeline({ after: first.cursor })).page!
  assert.equal(fresh.items.length, 1)
  const tool = fresh.items[0]
  assert.ok(tool?.kind === 'tool' && tool.status === 'running' && typeof tool.output === 'string')
  assert.ok(tool.output.startsWith('…\n') && tool.output.endsWith('Last passing test ✓\n'))
  assert.ok(tool.output.length <= 12_000)
  assert.equal(tool.outputLightened, undefined, 'the host has not pruned a running task')
  assert.doesNotMatch(JSON.stringify(await timeline({}, read)), /Last passing test/)
})

test('expanding a linked tool reads only its main-thread references, bounded, with structured secrets masked', async t => {
  const { timeline, append, expand, read } = await linkedTurn(t)
  const long = 'a'.repeat(10_000) + ' end'
  append({ type: 'tool.started', name: 'Write', toolCallId: 'file', input: { file_path: 'test', content: long }, parentToolCallId: null })
  append({ type: 'tool.completed', toolCallId: 'file', output: { body: long, token: 'private' }, durationMs: 42, isError: false })
  const tool = (await timeline()).page!.items.at(-1)
  assert.ok(tool?.kind === 'tool' && tool.inputRef && tool.outputRef)
  assert.doesNotMatch(JSON.stringify(tool), /private| end/)
  const input = await expand(tool.inputRef)
  assert.equal(input.truncated, false)
  assert.deepEqual(input.value, { file_path: 'test', content: long })
  const output = await expand(tool.outputRef)
  assert.deepEqual(output.value, { body: long, token: '[redacted]' })
  await assert.rejects(expand(tool.inputRef, read))
  await assert.rejects(expand({ ...tool.outputRef, seq: tool.inputRef.seq }))
  await assert.rejects(expand({ ...tool.outputRef, field: 'input' }))
  const hidden = append({ type: 'tool.started', name: 'Write', toolCallId: 'child', input: { content: long }, parentToolCallId: 'sub' })
  append({ type: 'tool.started', name: 'Read', toolCallId: 'large', input: { path: 'image' }, parentToolCallId: null })
  append({ type: 'tool.completed', toolCallId: 'large', output: 'xyz'.repeat(200_000), durationMs: 12, isError: false })
  const large = (await timeline()).page!.items.at(-1)
  assert.ok(large?.kind === 'tool' && large.outputRef)
  await assert.rejects(expand({ field: 'input', position: hidden.seq, seq: hidden.seq }))
  const limited = await expand(large.outputRef)
  assert.ok(limited.truncated && JSON.stringify(limited).length < 1024)
})

test('linked answers use the host identity, prompt kind and opening position, never a secret, URL or stale prompt', async t => {
  const { timeline, append, control, calls, read } = await linkedTurn(t)
  const question = { type: 'question.requested', requestId: 'q', questions: [{ id: 'lang', header: 'Lang', question: 'Which?' }] }
  append(question)
  append({ type: 'permission.requested', requestId: 'p', toolName: 'Bash', input: { command: 'pwd' }, suggestions: [], neverAskOffer: true })
  append({ type: 'plan.review_requested', requestId: 'r', plan: 'Plan text' })
  append({ type: 'elicitation.requested', requestId: 'e', message: 'A form', mode: 'form', serverName: 'test' })
  append({ type: 'elicitation.requested', requestId: 'url', message: 'Sign in', mode: 'url', serverName: 'test', url: 'https://private.example' })
  append({ type: 'permission.requested', requestId: 'protected', toolName: 'WebFetch',
    input: { url: 'https://private.example/callback?token=hidden' }, suggestions: [] })
  append({ ...question, requestId: 's', questions: [{ id: 'secret', header: 'Secret', question: 'Password', secret: true }] })
  const page = (await timeline()).page!
  assert.ok(page.hostOnly)
  assert.doesNotMatch(JSON.stringify(page), /Sign in|private.example|Password|neverAskOffer/)
  assert.doesNotMatch(JSON.stringify(await timeline({}, read)), /Plan text|Which|Password|pwd|A form/)
  const position = (id: string) => page.items.find(item => item.id === id)!.position
  const command = { kind: 'question', requestId: 'q', position: position('q'),
    body: { status: 'answered', answers: { lang: ['fr'] as string[] }, decidedBy: 'fake' } } as const
  await assert.rejects(control(command, read))
  assert.equal(await control({ ...command, requestId: 'p', position: position('p') }), 'expired')
  assert.equal(await control({ ...command, requestId: 's', position: page.cursor }), 'expired')
  assert.equal(await control(command), 'ok')
  assert.equal(await control({ kind: 'permission', requestId: 'p', position: position('p'), body: { decision: 'allowed', scope: 'once' } }), 'ok')
  assert.equal(await control({ kind: 'plan', requestId: 'r', position: position('r'), body: { decision: 'approved', followUpMode: null } }), 'ok')
  assert.equal(await control({ kind: 'elicitation', requestId: 'e', position: position('e'), body: { action: 'accept', content: {} } }), 'ok')
  append({ type: 'question.resolved', requestId: 'q', status: 'answered', answers: {}, decidedBy: 'one' })
  append(question)
  assert.equal(await control(command), 'expired')
  assert.deepEqual(calls.map(call => call[0]), ['question', 'permission', 'plan', 'elicitation'])
  for (const call of calls) assert.equal((call[3] as { decidedBy: string }).decidedBy, 'one')
})

test('a linked read in flight cannot deliver a patch after revocation', async t => {
  const { timeline, target, append } = await linkedTurn(t)
  const first = (await timeline()).page!
  const pending = timeline({ after: first.cursor, wait: true })
  for (const grant of target.list('one', null).grants) target.remove('one', 'grants', grant.id)
  append({ type: 'message.delta', messageId: 'a', text: 'After revocation', parentToolCallId: null })
  await assert.rejects(pending)
})

test('linked readers share projection progress and closing one releases its own subscription', async t => {
  const { timeline, append, log } = await linkedTurn(t)
  const { page } = await timeline()
  let waiting = 0
  const onReady = log.thread.onReady.bind(log.thread)
  t.mock.method(log.thread, 'onReady', (id: string, callback: () => void) => {
    const off = onReady(id, callback)
    waiting++
    return () => { waiting--; off() }
  })
  append({ type: 'message.delta', messageId: 'live', text: 'Fresh text', parentToolCallId: null })
  const cancel = new AbortController()
  const first = timeline({ after: page!.cursor }, undefined, cancel.signal)
  const second = timeline({ after: page!.cursor })
  assert.equal(waiting, 2)
  cancel.abort()
  assert.equal(waiting, 1)
  await first
  const update = (await second).page!.items[0]
  assert.ok(update?.kind === 'message' && update.streamingText === 'Fresh text')
  assert.equal(waiting, 0)
})

test('closing a linked reader releases its long poll without waiting for the CLI or timeout', async t => {
  const { timeline, log } = await linkedTurn(t)
  const { page } = await timeline()
  let subscribed = 0
  const subscribe = log.subscribe.bind(log)
  t.mock.method(log, 'subscribe', (id: string, listener: Parameters<typeof log.subscribe>[1]) => {
    const off = subscribe(id, listener)
    subscribed++
    return () => { subscribed--; off() }
  })
  const pager = new AbortController()
  const pending = timeline({ wait: true, after: page!.cursor }, undefined, pager.signal)
  assert.equal(subscribed, 1)
  pager.abort()
  assert.equal(subscribed, 0)
  assert.deepEqual((await pending).page?.items, [])
})

test('a pinned LAN peer streams a turn, releases the journal on disconnect and can stop it',
  { skip: process.env.TEST_MACHINE_LAN !== 'isolated' }, async t => {
    const { target, log, id, append, calls } = await linkedTurn(t)
    const { service } = host(t)
    const marks = new EventEmitter()
    const observed = (name: string) => once(marks, name, { signal: AbortSignal.timeout(2200) })
    const subscribe = log.subscribe.bind(log)
    t.mock.method(log, 'subscribe', (key: string, listener: Parameters<typeof log.subscribe>[1]) => {
      const off = subscribe(key, listener)
      marks.emit('open')
      return () => { off(); marks.emit('close') }
    })
    try {
      await target.lan.set('192.168.201.1')
      const { code } = target.invite('one', null, 'one', 'Mac', true, true)
      const { id: link } = await service.connect('two', code)
      const poll = async (after?: number, signal?: AbortSignal) => machineReplies.timeline.parse(
        await service.activity('two', link, { action: 'timeline', id, projectId: 'one', after, wait: after !== undefined }, signal),
      ).page!
      let handshakes = 0
      target.lan['server']!.on('secureConnection', () => { handshakes++ })
      const start = await poll()
      const opened = observed('open')
      const next = poll(start.cursor)
      await opened
      append({ type: 'message.delta', messageId: 'a', text: 'Partial', parentToolCallId: null })
      const patch = await next
      assert.equal(patch.delta, true)
      assert.ok(patch.items[0]?.kind === 'message' && patch.items[0].streamingText === 'Partial')
      assert.equal(handshakes, 1, 'subsequent patches from the same grant share a TLS connection')
      const second = target.invite('one', null, 'one', 'Other reader', false, true)
      const other = await service.connect('two', second.code)
      const secondReader = await service.activity('two', other.id, { action: 'timeline', id, projectId: 'one' })
      assert.equal(machineReplies.timeline.parse(secondReader).writable, false)
      assert.equal(handshakes, 3, 'a claim and a different grant each open their own connection')
      await service.activity('two', link, { action: 'list', offset: 0 })
      assert.equal(handshakes, 4, 'only a timeline may reuse a connection')
      const again = observed('open')
      const controller = new AbortController()
      const aborted = assert.rejects(poll(patch.cursor, controller.signal), { code: 'machine_offline' })
      await again
      assert.equal(handshakes, 4)
      const closed = observed('close')
      controller.abort()
      await Promise.all([closed, aborted])
      const reply = machineReplies.control.parse(await service.activity('two', link, {
        action: 'control', id, projectId: 'one', command: { kind: 'stop', turn: patch.turn },
      }))
      assert.equal(reply.outcome, 'ok')
      assert.deepEqual(calls.map(call => call[0]), ['stop', 'webhook'])
    } finally { await target.lan.stop() }
  })

test('old pending prompts remain reachable, history advances past hidden rows and large gaps reset', async t => {
  const { log, id, timeline, read, append, control } = await linkedTurn(t)
  append({ type: 'question.requested', requestId: 'older', blocking: false, questions: [{ id: 'one', header: 'A', question: 'Choose' }] })
  for (let i = 0; i < 9; i++) append({ type: 'message.completed', messageId: 'm-' + i, role: 'user',
    parentToolCallId: null, blocks: [{ type: 'text', text: 'Question ' + i }] })
  const { page: first } = await timeline()
  const open = first?.items[0]
  assert.ok(open && open.kind === 'question' && first.before && open.position < first.before)
  assert.equal(first.items.length, 7)
  const { page: older } = await timeline({ before: first.before })
  assert.equal(older?.before, null)
  assert.deepEqual(older?.items.map(r => r.id), ['m', 'older', 'm-0', 'm-1', 'm-2'])
  for (let i = 0; i < 201; i++) append({ type: 'message.completed', messageId: 'hidden-' + i, role: 'assistant',
    parentToolCallId: 'child', blocks: [{ type: 'text', text: 'child' }] })
  while (!log.thread.advance(id)) { /* Build synchronously to keep this a paging test. */ }
  assert.deepEqual((await timeline({ after: first.cursor })).page?.items, [])
  assert.equal((await timeline({}, read)).page?.items.length, 6)
  for (let i = 0; i < 201; i++) append({ type: 'message.completed', messageId: 'main-' + i, role: 'assistant',
    parentToolCallId: null, blocks: [{ type: 'text', text: 'Visible' }] })
  while (!log.thread.advance(id)) { /* Multiple projection batches. */ }
  const reset = (await timeline({ after: first.cursor })).page!
  assert.equal(reset.delta, false)
  assert.equal(reset.items.at(-1)?.id, 'main-200')
  assert.equal(reset.items[0]?.id, 'older')
  assert.equal(await control({ kind: 'question', position: open.position, requestId: 'older',
    body: { status: 'answered', answers: { one: ['A'] } } }), 'ok')
})

test('a project move during a linked wait removes write access from prompt, tool and queue', async t => {
  const { db, id, timeline, append, control, calls } = await linkedTurn(t)
  const page = (await timeline()).page!
  const pending = timeline({ after: page.cursor, wait: true })
  db.insert(conversationProjectMoves).values({ id: randomUUID(), conversationId: id, fromProjectId: 'one',
    fromCwd: '/one', toProjectId: 'two', createdAt: Date.now() }).run()
  append({ type: 'message.queued', queueId: 'queued', text: 'Private draft', attachmentCount: 0 })
  append({ type: 'permission.requested', requestId: 'p', toolName: 'Bash', input: { command: 'pwd' }, suggestions: [] })
  const reply = await pending
  assert.ok(!reply.writable && !reply.revision && !reply.page!.canSteer)
  assert.doesNotMatch(JSON.stringify(reply), /Private draft|pwd|Bash/)
  await assert.rejects(control({ kind: 'cancelQueued', queueId: 'queued' }))
  await assert.rejects(control({ kind: 'stop', turn: page.turn }))
  assert.deepEqual(calls, [])
})


test('linked model changes clear with the host and a stale or read-only picker cannot leave a substitute model', async t => {
  const { timeline, read, append, control, calls } = await linkedTurn(t)
  const fallback = { from: 'chosen', to: 'replacement', category: null, until: 'session' }
  append({ type: 'model.fallback', fallback })
  const current = (await timeline()).page!
  assert.deepEqual(current.modelFallback, fallback)
  assert.ok(!(await timeline({}, read)).page!.modelFallback)
  const command = { kind: 'leaveFallback' as const, turn: current.turn, from: fallback.from, to: fallback.to }
  await assert.rejects(control(command, read))
  assert.equal(await control({ ...command, turn: 12345 }), 'changed')
  assert.equal(await control({ ...command, to: 'another' }), 'changed')
  assert.equal(await control(command), 'ok')
  append({ type: 'model.fallback', fallback: null })
  assert.equal((await timeline({ after: current.cursor })).page!.modelFallback, null)
  assert.equal(await control(command), 'changed')
  assert.equal(calls.length, 1)
  assert.equal(calls[0]![0], 'leaveFallback')
})
