import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { conversationHandoffs, conversations, machineGrants } from '@sillage/db'
import { machineReplies, staticCapabilities, type AgentConfig, type AgentKind, type MachineAction } from '@sillage/protocol'
import { revision } from '../src/machines/composer.js'
import { readUserSettings } from '../src/settings/user-settings.js'
import { suggestions } from '../src/machines/commands.js'
import { machineFilesPair } from './machine-files-support.js'

const scope = { projectId: 'project', sessionId: 'session', worktreeId: null, agent: 'claude', account: null } as const
const command = { name: 'review', description: 'Check the diff', argumentHint: '[path]', aliases: ['check'] }

test('a command list is requested from just the destination, never from a read-only link', async t => {
  const { call, view, plain, log, other, runtime, timeline } = await machineFilesPair(t)
  const roots: string[] = []
  Object.assign(runtime.registry, { adapter: () => ({
    capabilities: () => staticCapabilities('claude'),
    commands: async (root: string) => {
      roots.push(root)
      return { commands: [{ ...command, name: 'fromBranch' }], fetchedAt: 1 }
    },
  }) })
  Object.assign(runtime.sessions, { assertCliEnabled() {} })
  const pick = { ...scope, action: 'commands' as const }
  assert.deepEqual(machineReplies.commands.parse(await call(pick)).commands, [])
  log.append('session', { type: 'commands.updated', commands: [command, { ...command, name: 'model' }] })
  assert.deepEqual(machineReplies.commands.parse(await call(pick, plain)).commands, [command])
  assert.equal((await timeline()).page?.shortcuts?.commands, true)
  assert.equal((await timeline(view)).page?.shortcuts, undefined)
  await assert.rejects(call(pick, view))
  await assert.rejects(call({ ...pick, agent: 'codex' }))
  await assert.rejects(call({ ...pick, projectId: 'other' }))
  await assert.rejects(call({ ...pick, worktreeId: 'tree' }))
  const draft = { ...pick, sessionId: null, worktreeId: 'tree' }
  await assert.rejects(call({ ...draft, worktreeId: 'missing' }))
  await assert.rejects(call(draft, view))
  assert.deepEqual(roots, [])
  assert.equal(machineReplies.commands.parse(await call(draft, plain)).commands[0]?.name, 'fromBranch')
  assert.deepEqual(roots, [other])
})

test('suggestions are bounded and never truncate the name inserted into the field', () => {
  const raw = [{ ...command, name: 'bad name' }, { ...command, name: 'v'.repeat(257) },
    { ...command, description: 'x'.repeat(4000), aliases: ['yes', 'bad alias'] }]
  const result = suggestions(raw)
  assert.equal(result.more, true)
  assert.deepEqual(result.commands, [{ ...command, description: 'x'.repeat(2048), aliases: ['yes'] }])
  const huge = suggestions(Array.from({ length: 1100 }, (_, i) => ({ ...command, name: 'task-' + i })))
  assert.equal(huge.commands.length, 1000)
  assert.equal(huge.more, true)
})

test('compact checks access, settings, last events and idle state again after a cold start', async t => {
  const { db, call, view, timeline, runtime, sent, log } = await machineFilesPair(t)
  let started = 0
  let change = false
  Object.assign(runtime.sessions, { async compact(id: string, current: () => boolean) {
    assert.equal(id, 'session')
    if (change) db.update(conversations).set({ status: 'running' }).where(eq(conversations.id, id)).run()
    if (!current()) return false
    started++
    return true
  } })
  log.append('session', { type: 'commands.updated', commands: [{ ...command, name: 'compact' }] })
  const { revision, page } = await timeline()
  assert.ok(page?.shortcuts?.compact && revision)
  const compact = { kind: 'compact' as const, turn: page.turn, revision, cursor: page.cursor }
  const act = (input: Partial<typeof compact> = {}, link?: typeof view) => call({
    action: 'control', id: 'session', projectId: 'project', command: { ...compact, ...input },
  }, link).then(row => machineReplies.control.parse(row).outcome)
  await assert.rejects(act({}, view))
  assert.equal(await act({ revision: '0'.repeat(64) }), 'changed')
  assert.equal(await act({ turn: compact.turn + 1 }), 'changed')
  assert.equal(await act({ cursor: 0 }), 'changed')
  assert.equal(await act(), 'ok')
  change = true
  assert.equal(await act(), 'unavailable')
  assert.equal(await act(), 'changed')
  assert.equal(started, 1)
  assert.deepEqual(sent, [])
})

test('a linked side question is private, interruptible and bound to the same native context through the reply', async t => {
  const { db, view, call, link, timeline, runtime, log, sent, client } = await machineFilesPair(t)
  const attach = (agentSessionId: string) => db.update(conversations).set({ agentSessionId }).where(eq(conversations.id, 'session')).run()
  let executed = 0
  let change = false
  let active!: () => void
  const started = new Promise<void>(resolve => { active = resolve })
  const body = { question: 'Status?', history: [{ question: 'Where?', answer: 'On the build host.' }] }
  const action = { action: 'aside', id: 'session', projectId: 'project', body } as const
  Object.assign(runtime.sessions, { async askSideQuestion(id: string, question: string, history: unknown, signal: AbortSignal, check: () => void) {
    check()
    executed++
    assert.equal(id, 'session')
    if (question === 'Wait') {
      active()
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
      signal.throwIfAborted()
    }
    assert.equal(question, body.question)
    assert.deepEqual(history, body.history)
    if (change) attach('a-different-context')
    return 'Private answer'
  } })
  log.append('session', { type: 'commands.updated', commands: [] })
  assert.equal((await timeline()).page?.shortcuts?.sideQuestion, false)
  await assert.rejects(call(action))
  attach('native')
  const before = await timeline()
  assert.equal(before.page?.shortcuts?.sideQuestion, true)
  assert.ok(!JSON.stringify(before).includes('native'))
  await assert.rejects(call(action, view))
  await assert.rejects(call({ ...action, projectId: null }))
  await assert.rejects(call({ ...action, body: { ...body, history: Array(15).fill({ question: 'Past', answer: 'x'.repeat(16000) }) } }))
  assert.equal(executed, 0)
  assert.equal(machineReplies.aside.parse(await call(action)).answer, 'Private answer')
  assert.deepEqual(await timeline(), before)
  const controller = new AbortController()
  const pending = client.activity('two', link, { ...action, body: { ...body, question: 'Wait' } }, controller.signal)
  await started
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  change = true
  await assert.rejects(call(action))
  assert.equal(executed, 3)
  assert.deepEqual(sent, [])
})

async function linkedHistory(t: TestContext) {
  const pair = await machineFilesPair(t)
  const { runtime, log, db, timeline, call } = pair
  const native: number[] = []
  const copies: string[] = []
  const during = { run() {} }
  Object.assign(runtime.sessions, {
    assertCliEnabled() {},
    async forkSession(id: string, last: number) {
      assert.equal(id, 'session')
      native.push(last)
      during.run()
      return 'new-native'
    },
    async inheritCheckpoints(from: string, to: string) {
      assert.equal(from, 'session')
      copies.push(to)
    },
  })
  Object.assign(runtime.registry, { adapter: (agent: AgentKind) => ({
    capabilities: () => staticCapabilities(agent),
    resolveDefaults: async (config: AgentConfig) => { during.run(); return config },
  }) })
  db.update(conversations).set({ worktreeId: 'tree', agentSessionId: 'first-native' }).where(eq(conversations.id, 'session')).run()
  const message = (role: 'user' | 'assistant', text: string, parentToolCallId: string | null = null) =>
    log.append('session', { type: 'message.completed', messageId: randomUUID(), role, parentToolCallId, blocks: [{ type: 'text', text }] })
  message('user', 'Plan the agenda')
  message('assistant', 'A permanent response')
  message('user', 'Internal request', 'private')
  message('user', 'Try again')
  message('assistant', 'Excluded from the branch')
  const head = await timeline()
  assert.ok(head.page?.continuations && head.revision)
  const last = head.page.items.at(-2)!
  assert.ok(last.kind === 'message' && last.role === 'user')
  const common = { projectId: 'project', source: 'session' }
  const fork = { ...common, action: 'fork', requestId: randomUUID(), position: last.position, seq: last.seq, revision: head.revision } as const
  const handoff = { ...common, action: 'handoff', requestId: randomUUID(), agent: 'codex', cursor: head.page.cursor,
    budgetTokens: 8000, changes: {}, revision: revision(readUserSettings(db, 'one').agentDefaults.codex) } as const
  const run = async (action: Extract<MachineAction, { action: 'fork' | 'handoff' }>, link = pair.plain) =>
    machineReplies[action.action].parse(await call(action, link)).result
  const rows = () => db.select().from(conversations).all()
  const revoke = () => db.update(machineGrants).set({ writable: false, accessVersion: 1 }).run()
  return { ...pair, native, copies, message, during, fork, handoff, run, rows, revoke }
}

test('a linked fork requires a visible user message and copies only its prefix once', async t => {
  const { run, fork, view, timeline, rows, native, copies, log, sent } = await linkedHistory(t)
  assert.equal((await timeline(view)).page?.continuations, undefined)
  await assert.rejects(run(fork, view))
  await assert.rejects(run({ ...fork, projectId: null }))
  await assert.rejects(run({ ...fork, source: 'missing' }))
  for (const change of [{ position: 2, seq: 2 }, { position: 3, seq: 3 }, { seq: 2 }, { revision: '0'.repeat(64) }]) {
    assert.deepEqual(await run({ ...fork, ...change }), { kind: 'error', code: 'changed' })
  }
  assert.equal(native.length, 0)
  const branch = await run(fork)
  assert.ok(branch.kind === 'created')
  assert.deepEqual(await run(fork), branch)
  // Reopening the connection may refresh the source settings before the retry.
  assert.deepEqual(await run({ ...fork, revision: '1'.repeat(64) }), branch)
  const stored = rows().find(row => row.id === branch.id)!
  assert.equal(stored.forkedFromId, 'session')
  assert.equal(stored.agentSessionId, 'new-native')
  assert.equal(stored.worktreeId, 'tree')
  assert.deepEqual(native, [fork.seq - 1])
  assert.deepEqual(copies, [branch.id])
  const entries = JSON.stringify(log.latest(branch.id, ['message.completed'], 10, { bodies: true }))
  assert.match(entries, /A permanent response/)
  assert.doesNotMatch(entries, /Try again|Excluded from the branch/)
  assert.equal(sent.length, 0)
  assert.equal(rows().length, 3)
})

test('a lost grant during a native fork prevents the new session from being revealed', async t => {
  const { run, fork, revoke, during, rows } = await linkedHistory(t)
  during.run = revoke
  await assert.rejects(run(fork))
  assert.equal(rows().length, 2)
})

test('linked handoffs preserve context, budget and worktree without delivering a new turn', async t => {
  const { db, run, call, handoff, view, rows, message, sent } = await linkedHistory(t)
  await assert.rejects(run(handoff, view))
  await assert.rejects(run({ ...handoff, projectId: 'elsewhere' }))
  await assert.rejects(run({ ...handoff, agent: 'claude' }))
  await assert.rejects(run({ ...handoff, revision: '0'.repeat(64) }))
  await assert.rejects(run({ ...handoff, changes: { additionalDirectories: ['/PRIVATE'] } }))
  const next = await run(handoff)
  assert.ok(next.kind === 'created')
  assert.deepEqual(await run(handoff), next)
  assert.equal(sent.length, 0)
  const row = rows().find(row => row.id === next.id)!
  assert.equal(row.worktreeId, 'tree')
  assert.equal(row.agent, 'codex')
  assert.equal(row.userId, 'one')
  assert.equal(row.lastSeq, 0)
  const context = db.select().from(conversationHandoffs).get()!
  assert.equal(context.budgetTokens, 8000)
  assert.equal(context.conversationId, next.id)
  assert.equal(context.fromConversationId, 'session')
  assert.equal(context.throughSeq, handoff.cursor)
  assert.match(context.text, /Plan the agenda/)
  assert.match(context.text, /Excluded from the branch/)
  assert.doesNotMatch(JSON.stringify(next), /Plan the agenda/)
  const current = async (link?: typeof view) => machineReplies.timeline.parse(await call({
    action: 'timeline', projectId: 'project', id: next.id,
  }, link))
  const intro = await current()
  assert.deepEqual(intro.continuation, { id: 'session', title: 'session', agent: 'claude', budgetTokens: 8000 })
  assert.doesNotMatch(JSON.stringify(intro), /Plan the agenda/)
  assert.equal((await current(view)).continuation, undefined)
  db.update(conversations).set({ archivedAt: 1 }).where(eq(conversations.id, 'session')).run()
  assert.equal((await current()).continuation, undefined)
  db.update(conversations).set({ archivedAt: null }).where(eq(conversations.id, 'session')).run()
  message('user', 'Another turn')
  // A watch refresh advanced the source while the initial acknowledgement was lost.
  assert.deepEqual(await run({ ...handoff, cursor: handoff.cursor + 1 }), next)
  assert.deepEqual(await run({ ...handoff, requestId: randomUUID() }), { kind: 'error', code: 'changed' })
  assert.equal(rows().length, 3)
})

test('handoff rechecks the grant and the original conversation after resolving target defaults', async t => {
  const { run, handoff, message, revoke, during, rows, timeline } = await linkedHistory(t)
  during.run = () => message('user', 'This just arrived')
  assert.deepEqual(await run(handoff), { kind: 'error', code: 'changed' })
  during.run = revoke
  await assert.rejects(run({ ...handoff, cursor: (await timeline()).page!.cursor }))
  assert.equal(rows().length, 2)
})

test('handoff choices only describe installed and enabled alternatives on the host', async t => {
  const { runtime, call, view } = await linkedHistory(t)
  const probes: string[] = []
  Object.assign(runtime.registry, {
    all: () => ['claude', 'codex', 'opencode', 'grok'].map(kind => ({ kind })),
    adapter: (agent: AgentKind) => ({ cli: { describe: () => {
      probes.push(agent)
      return { installed: agent !== 'opencode', version: '1.2.3', path: '/private/path' }
    } } }),
  })
  Object.assign(runtime.sessions, {
    useCli() { return () => {} },
    assertCliEnabled(agent: AgentKind) { if (agent === 'grok') throw new Error('disabled') },
  })
  const request = { action: 'targets', id: 'session', projectId: 'project' } as const
  await assert.rejects(call(request, view))
  await assert.rejects(call({ ...request, projectId: 'other' }))
  assert.equal(probes.length, 0)
  assert.deepEqual(await call(request), { id: 'session', projectId: 'project', agents: [{ agent: 'codex', version: '1.2.3' }] })
})
