import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { eq } from 'drizzle-orm'
import { agentRequests, conversationHandoffs, conversations } from '@sillage/db'
import { ACP_TOOLS_NOTICE, defaultConfigFor, type AcpAgentConfig, type AgentConfig, type McpServerStatus } from '@sillage/protocol'
import { builtinMcpServer } from '../src/agents/mcp-builtin.js'
import { renderHandoffHeader } from '../src/conversations/handoff.js'
import { AppEvents } from '../src/events/app-events.js'
import { GitAccessRequests, pendingGitAccess } from '../src/git-credentials/access-requests.js'
import { writeInstructions } from '../src/instructions/store.js'
import { ensureProjectMemory } from '../src/memory/store.js'
import { AgentRequests } from '../src/sessions/agent-requests.js'
import { acpSessions, GOOSE } from './acp-session-support.js'

/** What a session of an added agent takes from the daemon, and what the daemon learns from it. */

/** An agent whose next process takes the session up again. */
const LOADS = { initialize: { agentCapabilities: { loadSession: true } } }

test('Sillage’s tools are connected once their server says it was started', async (t) => {
  const h = await acpSessions(t)
  await h.add(await h.launch({ mcp: { starts: true } }))
  h.converse('c')
  const requests = new AgentRequests(h, { events: new AppEvents(), sessions: h.sessions, registry: h.registry, log: h.log })
  await h.say('c', 'Hello')
  const servers = (): McpServerStatus[] => h.journal('c').flatMap((event) => (event.type === 'mcp.updated' ? [event.servers] : [])).at(-1) ?? []
  assert.deepEqual(servers().map(({ name, state }) => [name, state]), [['sillage', 'configured']])
  // As the daemon does, twice a second.
  await h.until(() => {
    void requests.sweep()
    return servers()[0]!.state === 'connected'
  }, 'the announcement')
  assert.deepEqual(h.db.select().from(agentRequests).all().map(({ kind, isError, result }) => ({ kind, isError, result })), [{ kind: 'mcp_started', isError: false, result: 'Noted.' }])
  await delay(2_100)
  assert.ok(!h.journal('c').some((event) => event.type === 'agent.notice' && event.code === ACP_TOOLS_NOTICE), 'the agent has them')

  const env = (config: AgentConfig) => {
    const server = builtinMcpServer({ enabled: true, config, databasePath: '', projectId: 'p', conversationId: 'c', memoryDir: null })
    return server?.transport.type === 'stdio' ? server.transport.env.SILLAGE_MCP_ANNOUNCE : null
  }
  assert.deepEqual([env(defaultConfigFor(GOOSE)), env(defaultConfigFor('copilot'))], ['1', undefined], 'the built-in CLIs report their servers')
})

test('what Sillage says of the conversation goes with a message, and again only when it is due', async (t) => {
  const h = await acpSessions(t)
  await h.add(await h.launch(LOADS))
  h.converse('c')
  const remember = async (note: string) => {
    const memory = ensureProjectMemory(h.config.paths.memory, 'p', h.cwd)
    await mkdir(memory, { recursive: true })
    await writeFile(join(memory, 'MEMORY.md'), note)
  }
  h.db.insert(conversationHandoffs).values({ conversationId: 'c', fromConversationId: 'former', throughSeq: 1, budgetTokens: 1, text: 'The former thread.', createdAt: 1 }).run()
  writeInstructions(h.db, null, 'Rule one.', 'owner')
  await remember('Note one.')

  /** What a message held besides its own text. */
  const context = async (text: string) => {
    await h.say('c', text)
    const { received } = (await h.trace()).findLast((entry) => entry.received?.method === 'session/prompt')!
    const [own, ...rest] = received!.params.prompt as { text: string }[]
    assert.ok(own!.text.startsWith(text))
    return rest.map((block) => block.text).join('\n')
  }
  const first = await context('One')
  const at = ['The former thread.', 'Rule one.', 'Note one.', 'The `sillage` server tools provide further context'].map((words) => first.indexOf(words))
  assert.ok(at.every((index) => index >= 0), `all four parts: ${at.join()}`)
  assert.deepEqual(at, [...at].sort((one, other) => one - other), 'in the order of the built-in CLIs')

  await remember('Note two.')
  assert.equal(await context('Two'), '', 'nothing changed but the memory, which its tools read')
  // The next process of the same native session knows what the last one said.
  await h.sessions.releaseRunner('c')
  assert.equal(await context('Three'), '')
  writeInstructions(h.db, null, 'Rule two.', 'owner')
  const changed = await context('Four')
  assert.match(changed, /Rule two\./)
  assert.doesNotMatch(changed, /former thread|Note/)
})

test('a session runs with Sillage’s variables, and gets the account’s GitHub token only if the agent may', async (t) => {
  const h = await acpSessions(t)
  h.gitCredentials.put('owner', 'github.com', 'someone', 'gh-token')
  // Without the sign-in of `gh` on this machine.
  const env = { GH_CONFIG_DIR: h.dir, GIT_CONFIG_COUNT: '1' }
  const traced = { ...LOADS, env: ['GH_TOKEN', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_1', 'SILLAGE_OUTPUT_DIR'] }
  await h.add(await h.launch(traced, { env }))
  h.converse('c')
  const access = new GitAccessRequests(h.log, h.sessions, h.gitCredentials)
  /** The environment of the session that an answer to a Git access card reaches, and what the card told it. */
  const answered = async () => {
    access.request({ id: 'c', userId: 'owner' }, { host: 'github.com' })
    const turns = () => h.journal('c').filter(({ type }) => type === 'turn.completed').length
    const before = turns()
    await access.resolve({ id: 'c', agent: GOOSE }, pendingGitAccess(h.log, 'c')!.requestId, 'added')
    await h.until(() => turns() > before, 'the turn of the answer')
    const trace = await h.trace()
    const [{ text }] = trace.findLast((entry) => entry.received?.method === 'session/prompt')!.received!.params.prompt as [{ text: string }]
    return { env: trace.findLast((entry) => entry.launch)!.launch!.env, gh: /`gh` receives it/.test(text) }
  }
  const { env: { SILLAGE_OUTPUT_DIR: outputs, ...git }, gh } = await answered()
  assert.ok(outputs?.startsWith(h.dir))
  assert.deepEqual({ git, gh }, { git: { GH_TOKEN: null, GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_1: 'credential.helper' }, gh: false })

  h.agents.update(GOOSE, { launch: await h.launch(traced, { env, githubToken: true }) })
  await h.agents.check(GOOSE)
  const given = await answered()
  assert.deepEqual([given.env.GH_TOKEN, given.gh], ['gh-token', true])
})

test('a setting changed during a turn or a start survives what the agent changes meanwhile', async (t) => {
  const h = await acpSessions(t)
  const option = (id: string, category: string, ...values: string[]) => ({ id, name: id, category, type: 'select', currentValue: values[0]!, options: values.map((value) => ({ value, name: value })) })
  const configOptions = [option('model', 'model', 'a', 'b', 'c'), option('mode', 'mode', 'ask', 'plan', 'auto')]
  const wait = 300
  await h.add(await h.launch({
    ...LOADS, session: { configOptions },
    replies: { 'session/set_config_option model': { wait, error: { code: -32603, message: 'No such model for you' } } },
  }))
  /** As the settings route does. */
  const choose = async (id: string, choice: Partial<AcpAgentConfig>) => {
    h.db.update(conversations).set({ config: JSON.stringify({ ...stored(id), ...choice }) }).where(eq(conversations.id, id)).run()
    await h.sessions.reloadConfig(id)
  }
  const stored = (id: string) => JSON.parse(h.row(id).config) as AcpAgentConfig
  const chosen = (id: string) => [stored(id).model, stored(id).mode]
  const set = async () => (await h.trace()).flatMap(({ received }) => (received?.method === 'session/set_config_option' ? [[received.params.configId, received.params.value]] : []))
  const ran = (id: string) => h.journal(id).filter((event) => event.type === 'turn.completed').length

  // The agent leaves its mode by itself while the person's model waits for the end of the turn.
  h.converse('turn')
  const now = { sessionUpdate: 'config_option_update', configOptions: configOptions.map((entry) => ({ ...entry, currentValue: entry.id === 'mode' ? 'auto' : 'a' })) }
  await h.sessions.sendMessage('turn', 'one', `fixture:${JSON.stringify({ steps: [{ wait }, { update: now }] })}`)
  await h.until(() => h.row('turn').status === 'running' && h.journal('turn').some(({ type }) => type === 'session.started'), 'the turn')
  await choose('turn', { model: 'b' })
  await h.until(() => ran('turn') === 1, 'the end of the turn')
  assert.deepEqual(chosen('turn'), ['b', 'auto'])

  // The agent refuses the model while the person chooses a mode.
  h.converse('start', { config: JSON.stringify({ ...defaultConfigFor(GOOSE), model: 'b' }) })
  const before = (await set()).length
  await h.sessions.sendMessage('start', 'one', 'Hello')
  while ((await set()).length === before) await delay(5)
  await choose('start', { mode: 'plan' })
  await h.until(() => ran('start') === 1, 'the end of the turn')
  assert.deepEqual(chosen('start'), ['a', 'plan'])
  await h.say('start', 'Again')
  assert.deepEqual((await set()).at(-1), ['mode', 'plan'])
  assert.deepEqual(chosen('start'), ['a', 'plan'])
})

test('a Stop while the agent starts again drops the message, and what was written since goes once it is there', async (t) => {
  const h = await acpSessions(t)
  await h.add(await h.launch({ ...LOADS, replies: { 'session/load': { wait: 400 }, 'session/prompt': [{ error: { code: -32000, message: 'Authentication required' } }, {}] } }))
  h.converse('c')
  const prompts = async () => (await h.trace()).flatMap(({ received }) => (received?.method === 'session/prompt' ? [(received.params.prompt as { text: string }[])[0]!.text] : []))
  await h.say('c', 'Hello')
  await h.sessions.sendMessage('c', 'stopped', 'Delete everything')
  while ((await h.trace()).filter(({ launch }) => launch).length < 2) await delay(5)
  await h.sessions.interrupt('c')
  assert.equal(h.row('c').status, 'idle')
  await h.sessions.sendMessage('c', 'next', 'Read the notes')
  await h.until(() => h.journal('c').filter(({ type }) => type === 'turn.completed').length === 3, 'the turn of the next message')
  assert.deepEqual((await prompts()).map((text) => text.split('\n')[0]), ['Hello', 'Read the notes'])
  assert.deepEqual(h.journal('c').flatMap((event) => (event.type === 'turn.completed' ? [event.outcome] : [])), ['failed', 'interrupted', 'failed'])
})

test('a message steered into a turn is never lost, and never reaches the agent twice', async (t) => {
  const h = await acpSessions(t)
  await h.add(await h.launch({
    initialize: { ...LOADS.initialize, _meta: { steering: { supported: true } } },
    replies: { '_session/steering': [{}, { wait: 300 }, { result: { outcome: 'queued' } }] },
  }))
  const offered = () => h.registry.adapter(GOOSE).capabilities(null).steer
  assert.equal(offered(), false)
  h.converse('c')
  await h.say('c', 'Hello')
  assert.equal(offered(), true, 'the interface offers what the agent announced')
  const starts = async (id: string, ...steps: object[]) => {
    const from = h.journal('c').length
    await h.sessions.sendMessage('c', id, `fixture:${JSON.stringify({ steps: [{ update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: id } } }, ...steps] })}`)
    await h.until(() => h.journal('c').slice(from).some(({ type }) => type === 'message.delta'), 'the turn')
  }
  const ended = (turns: number) => h.until(() => h.journal('c').filter(({ type }) => type === 'turn.completed').length === turns && h.row('c').status === 'idle', `the end of turn ${turns}`)
  /** How many times the agent got these words, by which method. */
  const got = async (words: string) => (await h.trace()).flatMap(({ received }) => (JSON.stringify(received?.params.prompt ?? '').includes(words) ? [received!.method] : []))
  const shown = (words: string) => h.journal('c').filter((event) => event.type === 'message.completed' && event.role === 'user' && event.blocks.some((block) => block.type === 'text' && block.text === words)).length
  const queued = () => h.journal('c').flatMap((event) => (event.type === 'message.queued' ? [event] : []))

  await starts('taken', { steered: true })
  assert.equal(await h.sessions.steer('c', 'steered', 'And the tests'), true)
  assert.equal(await h.sessions.steer('c', 'steered', 'And the tests'), true, 'the same delivery again')
  await ended(2)
  assert.deepEqual([await got('And the tests'), shown('And the tests')], [['_session/steering'], 1])

  // The turn ends before the agent answers: it says so, and the message opens the next one.
  await starts('over', { wait: 100 })
  await h.sessions.sendMessage('c', 'waiting', 'Then the docs')
  assert.equal(await h.sessions.steerQueued('c', queued().at(-1)!.queueId), 'unavailable')
  await ended(4)
  assert.deepEqual([await got('Then the docs'), shown('Then the docs')], [['_session/steering', 'session/prompt'], 1])

  // Nobody knows what became of it: it waits for the person, whatever ends meanwhile.
  await starts('unknown', { wait: 100 })
  await assert.rejects(h.sessions.steer('c', 'doubtful', 'Then ship it'), { code: 'steer_unacknowledged', status: 409 })
  await ended(5)
  await h.say('c', 'Next')
  assert.deepEqual([await got('Then ship it'), shown('Then ship it')], [['_session/steering'], 0])
  const { queueId, recovery, recoveryToken } = queued().at(-1)!
  assert.equal(recovery, 'uncertain')
  assert.equal(h.sessions.resumeQueued('c', queueId, recoveryToken!), true)
  await ended(7)
  assert.deepEqual([await got('Then ship it'), shown('Then ship it')], [['_session/steering', 'session/prompt'], 1])
})

test('a conversation keeps its title when its agent only repeats what it was sent', async (t) => {
  const h = await acpSessions(t)
  await h.add(await h.launch({ titled: 200 }))
  h.converse('c', { title: 'Paint the wall...' })
  await h.say('c', 'Paint the wall and the ceiling')
  const [first] = (await h.trace()).flatMap(({ received }) => (received?.method === 'session/prompt' ? [received.params.prompt as [{ text: string }]] : []))
  assert.match(first![0].text, /^Paint the wall and the ceiling\n\n<sillage-context>\nSillage context as this session/)
  await delay(100)
  assert.equal(h.row('c').title, 'Paint the wall...')
  await h.say('c', `fixture:${JSON.stringify({ steps: [{ update: { sessionUpdate: 'session_info_update', title: 'Repainting' } }] })}`)
  await h.until(() => h.row('c').title === 'Repainting', 'a title of its own')
})

test('a link is offered in a conversation, and declined in the run of a schedule', async (t) => {
  const h = await acpSessions(t)
  await h.add(await h.launch({}))
  h.converse('attended')
  h.converse('scheduled', { scheduleId: 'every-night' })
  const link = { method: 'elicitation/create', params: { mode: 'url', message: 'Sign in', elicitationId: 'e', url: 'https://example.com/device' } }
  const asks = `fixture:${JSON.stringify({ steps: [{ ask: link }] })}`
  const offered = (id: string) => h.journal(id).filter(({ type }) => type === 'elicitation.requested').length
  await h.say('scheduled', asks)
  assert.equal(offered('scheduled'), 0)
  await h.sessions.sendMessage('attended', 'asks', asks)
  await h.until(() => offered('attended') === 1, 'the link')
})

test('a handoff says where the request is: before it for an added agent, after it for the six', () => {
  const source = { id: 'c', title: 'Fix login', agent: 'claude' as const }
  assert.match(renderHandoffHeader(source, GOOSE, new Map()), /The request to handle is the user's own message, outside this block and usually just before it: it takes precedence/)
  assert.match(renderHandoffHeader(source, 'codex', new Map()), /The request to handle is the first message in this conversation after this block: it takes precedence/)
})
