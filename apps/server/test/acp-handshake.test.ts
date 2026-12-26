import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { agentRequests, conversations, openDatabase, projects, runMigrations, users } from '@sillage/db'
import type { AcpCheckDto } from '@sillage/protocol'
import type { AcpCheckLaunch, AcpCheckResult } from '../src/acp-agents/service.js'
import { AcpClient, AcpRpcError } from '../src/agents/acp/client.js'
import { checkAgent, isSignInAnswer } from '../src/agents/acp/generic/handshake.js'
import { RunnerExitTimeout } from '../src/agents/session-close.js'
import { captureProcessLogs } from './log-support.js'
import { goneWithin, killAfter, running } from './process-support.js'

/** The check of an added agent, on the scripted one (docs/ACP-AGENTS.md, « Runner » and « Sign-in »). */

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-agent.mjs', import.meta.url))

interface TraceEntry {
  launch?: { pid: number; args: string[]; cwd: string; env: Record<string, string | null> }
  orphan?: number
  received?: { method?: string; params?: Record<string, unknown> }
  answer?: unknown
}

/** A launch of the scripted agent, its empty folder, and what it traced. */
async function scripted(t: TestContext, scenario: object, extra: Partial<AcpCheckLaunch> = {}) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'sillage-acp-check-')))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'scenario.json')
  const cwd = join(dir, 'empty')
  await mkdir(cwd)
  await writeFile(file, JSON.stringify(scenario))
  const launch: AcpCheckLaunch = {
    command: process.execPath, args: [FIXTURE, file], registryEnv: {}, env: {}, passEnv: [], githubToken: false, secrets: {}, revision: 3, cwd, ...extra,
  }
  const trace = async () => (await readFile(join(dir, 'trace.jsonl'), 'utf8').catch(() => '')).split('\n').slice(0, -1).map((line) => JSON.parse(line) as TraceEntry)
  const received = async () => (await trace()).flatMap((entry) => (entry.received?.method ? [entry.received] : []))
  return { launch, cwd, trace, received, check: (signal = new AbortController().signal) => checkAgent(launch, signal) }
}

type With<Outcome, Check = AcpCheckDto> = Check extends { outcome: infer Listed } ? Outcome extends Listed ? Check : never : never

/** The outcome expected, or a failure that shows what came instead. */
async function outcome<Outcome extends AcpCheckDto['outcome']>(result: Promise<AcpCheckResult>, expected: Outcome) {
  const { check, announced } = await result
  assert.equal(check.outcome, expected, JSON.stringify(check))
  return { check: check as With<Outcome>, announced }
}

test('an agent that opens a session is ready, with all that it said', async (t) => {
  const agent = await scripted(t, {
    env: ['NODE_ENV', 'AGENT_KEY'],
    initialize: {
      agentInfo: { name: 'goose', version: '1.64.0' },
      agentCapabilities: {
        loadSession: true, promptCapabilities: { image: true, audio: false }, mcpCapabilities: { http: true, sse: false },
        sessionCapabilities: { list: {}, resume: null, additionalDirectories: {} },
      },
      _meta: { steering: { supported: true } },
    },
    session: { modes: { currentModeId: 'auto', availableModes: [{ id: 'auto', name: 'Auto' }, { id: 'approve', name: 'Approve' }] } },
    commands: [{ name: 'plan', description: 'Runs plan' }],
  }, { env: { AGENT_KEY: '{{secret.GOOSE_KEY}}' }, secrets: { GOOSE_KEY: 'k-0123' } })

  const { check, announced } = await outcome(agent.check(), 'ready')
  assert.ok(check.ms > 0)
  const { at, ...handshake } = check.handshake
  assert.ok(Date.now() - at < 60_000)
  assert.deepEqual(handshake, {
    revision: 3,
    outcome: 'ready',
    agent: { name: 'goose', title: null, version: '1.64.0' },
    capabilities: {
      load: true, resume: false, list: true, deleteSession: false, systemPrompt: false, image: true, embeddedContext: false,
      additionalDirectories: true, mcpHttp: true, mcpSse: false, steering: true,
    },
    authMethods: [],
    options: [{
      id: 'legacy-mode', role: 'mode', source: 'legacy-mode', name: 'Mode', description: null, type: 'select', current: 'auto',
      choices: [{ value: 'auto', name: 'Auto', description: null, group: null }, { value: 'approve', name: 'Approve', description: null, group: null }],
    }],
    commands: [{ name: 'plan', description: 'Runs plan', argumentHint: '', aliases: [] }],
  })
  assert.deepEqual(announced!.signInForms, [])

  const [entry] = await agent.trace()
  assert.equal(entry!.launch!.cwd, agent.cwd)
  assert.deepEqual(entry!.launch!.env, { NODE_ENV: null, AGENT_KEY: 'k-0123' })
  assert.deepEqual((await agent.received()).map(({ method, params }) => ({ method, params })), [
    {
      method: 'initialize',
      params: {
        protocolVersion: 1,
        clientCapabilities: {
          elicitation: { form: {}, url: {} }, auth: { terminal: true }, session: { configOptions: { boolean: {} } }, _meta: { 'terminal-auth': true },
        },
        clientInfo: { name: 'sillage', title: 'Sillage', version: '0.1.0' },
      },
    },
    { method: 'session/new', params: { cwd: agent.cwd, mcpServers: [] } },
  ], 'and no prompt')
  assert.equal(running(entry!.launch!.pid), false)
})

test('the session a check opens is deleted where the agent can, and nothing depends on it', async (t) => {
  for (const reply of [{}, { error: { code: -32603, message: 'Internal error' } }]) {
    const agent = await scripted(t, { initialize: { agentCapabilities: { sessionCapabilities: { delete: {} } } }, commands: [], replies: { 'session/delete': reply } })
    await outcome(agent.check(), 'ready')
    const { pid } = (await agent.trace())[0]!.launch!
    const calls = await agent.received()
    assert.deepEqual(calls.map(({ method }) => method), ['initialize', 'session/new', 'session/delete'])
    assert.deepEqual(calls[2]!.params, { sessionId: `session-${pid}-1` })
  }
})

test('commands listed before the session has an ID count, those of another session do not', async (t) => {
  const listed = (description: string) => ({ sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact', description }] })
  const theirs = { frame: { method: 'session/update', params: { sessionId: 'someone-else', update: listed('Theirs') } } }
  const noise = [{ line: 'Starting…' }, { frame: { method: '_vendor/unknown', params: {} } }, { frame: { id: null, result: {} } }]
  for (const [reply, waited] of [
    [{ before: [...noise, { update: listed('Cuts\u2028here') }, theirs] }, 0],
    [{ before: [theirs], after: [theirs, { wait: 400 }, { update: listed('Cuts\u2028here') }] }, 350],
  ] as const) {
    const started = performance.now()
    const { check } = await outcome((await scripted(t, { replies: { 'session/new': reply } })).check(), 'ready')
    assert.deepEqual(check.handshake.commands.map(({ description }) => description), ['Cuts\u2028here'])
    const rest = performance.now() - started - check.ms
    assert.ok(rest >= waited && rest < 3_000, `${rest} ms after the opening, for commands that came at once or after ${waited} ms`)
  }
})

test('an agent that needs a sign-in says so in its own way', async (t) => {
  // As answered by the agents probed without a key.
  const refusals = {
    cline: { code: -32000, message: 'Authentication required: Call authenticate before starting a session' },
    gemini: { code: -32000, message: 'Gemini API key is missing or not configured.' },
    goose: { code: -32603, message: 'Internal error', data: 'Failed to resolve provider and model: Configuration value not found: GOOSE_PROVIDER' },
    poolside: { code: -32000, message: 'Authentication required', data: { message: 'Run `pool login` in a terminal to authenticate to Poolside.' } },
  }
  const checks = await Promise.all(Object.entries(refusals).map(async ([name, error]) => {
    const agent = await scripted(t, {
      initialize: { agentInfo: { name, version: '1.0.0' }, agentCapabilities: { loadSession: true }, authMethods: [{ id: 'login', type: 'terminal', name: 'Log in', args: ['login'] }] },
      signIn: { error, variable: 'NEVER_SET' },
    })
    return { name, ...(await outcome(agent.check(), 'sign_in')) }
  }))
  for (const { name, check, announced } of checks) {
    const { agent, capabilities, authMethods, options, commands } = check.handshake
    assert.deepEqual([agent?.name, capabilities?.load, authMethods.map(({ id }) => id), options, commands], [name, true, ['login'], [], []])
    assert.deepEqual(announced!.signInForms, [{ methodId: 'login', command: null, args: ['login'], env: {} }])
  }
})

test('a sign-in is told from any other error', () => {
  const answered = (message: string, code = -32603, data?: unknown, codeSent = true) => isSignInAnswer(new AcpRpcError(message, code, data, codeSent))
  assert.equal(answered('No API key found. Set the Z_AI_API_KEY environment variable, or run `glm-acp-agent --setup` to store one.'), true)
  assert.equal(answered('Authentication required', -32000, undefined, false), true, 'the words are enough')
  assert.equal(answered('You are not logged in'), true)
  assert.equal(answered('The API key is not set'), true)
  // qwen 0.31.1 with a wrong key, then other answers its SDK may write.
  assert.equal(answered('Internal error', -32603, { details: '401 Invalid Authentication' }), true)
  for (const words of ['401 status code (no body)', '401 Incorrect API key provided: sk-1.', '401 {"type":"error","error":{"type":"authentication_error"}}']) assert.equal(answered(words), true, words)

  assert.equal(answered('Something broke', -32000, undefined, false), false, 'a code nobody sent')
  assert.equal(answered('Internal error', -32603, { error: 'failed to fetch available models: dial tcp 127.0.0.1:9: connect: connection refused' }), false)
  assert.equal(answered('Internal error: Could not start pi: executable not found (command: pi).', -32603, { code: 'ENOENT' }), false)
  assert.equal(answered('Invalid API key'), false, 'whose key, nobody knows')
  for (const words of ['Connection error. (cause: fetch failed)', '429 You exceeded your current quota', '404 401 Invalid', '4010 Invalid request', '401 files could not be read', 'MCP server jira: 401 Unauthorized', 'Tool web_fetch failed: 401 Invalid token']) {
    assert.equal(answered('Internal error', -32603, { details: words }), false, words)
    assert.equal(answered(words), false, words)
  }
  assert.equal(isSignInAnswer(new Error('Authentication required')), false, 'not an answer of the agent')
})

test('the ways to sign in, and how the terminal ones are run', async (t) => {
  const agent = await scripted(t, {
    commands: [],
    initialize: {
      authMethods: [
        // kimi: both forms, and the standard one is used.
        { id: 'both', type: 'terminal', name: 'Kimi', args: ['--login'], env: {}, _meta: { 'terminal-auth': { command: '/opt/kimi/main.mjs', args: ['login'] } } },
        // qwen: the standard form with its environment; poolside: a whole command only.
        { id: 'standard', type: 'terminal', name: 'Qwen', args: ['--no-acp'], env: { QWEN_ACP_TERMINAL_AUTH: '1' } },
        { id: 'command', name: 'Poolside', description: 'Log in to Poolside with `pool login`.', _meta: { 'terminal-auth': { command: '/opt/pool', args: ['login'], label: 'Log in' } } },
        { id: 'key', type: 'env_var', name: 'Z.AI API key', link: 'https://z.ai/keys', vars: [
          { name: 'Z_AI_API_KEY', label: 'Z.AI API key', secret: true, optional: false }, { name: 'Z_AI_REGION', secret: false, optional: true }, { name: 'Z_AI_TOKEN', secret: false },
        ] },
        // deepagents: names alone.
        { id: 'plain', type: 'env_var', name: 'Anthropic API Key', link: 'http://insecure.example', vars: [{ name: 'ANTHROPIC_API_KEY' }] },
        { id: 'agent', name: 'Log in with Google' },
        { name: 'No ID' },
      ],
    },
  })
  const { check, announced } = await outcome(agent.check(), 'ready')
  assert.deepEqual(announced!.signInForms, [
    { methodId: 'both', command: null, args: ['--login'], env: {} },
    { methodId: 'standard', command: null, args: ['--no-acp'], env: { QWEN_ACP_TERMINAL_AUTH: '1' } },
    { methodId: 'command', command: '/opt/pool', args: ['login'], env: {} },
  ])
  const none = { description: null, variables: [], link: null }
  assert.deepEqual(check.handshake.authMethods, [
    { ...none, id: 'both', name: 'Kimi', kind: 'terminal' },
    { ...none, id: 'standard', name: 'Qwen', kind: 'terminal' },
    { ...none, id: 'command', name: 'Poolside', kind: 'terminal', description: 'Log in to Poolside with `pool login`.' },
    { ...none, id: 'key', name: 'Z.AI API key', kind: 'env', link: 'https://z.ai/keys', variables: [
      { name: 'Z_AI_API_KEY', label: 'Z.AI API key', secret: true, optional: false },
      { name: 'Z_AI_REGION', label: null, secret: false, optional: true },
      { name: 'Z_AI_TOKEN', label: null, secret: true, optional: false },
    ] },
    { ...none, id: 'plain', name: 'Anthropic API Key', kind: 'env', variables: [{ name: 'ANTHROPIC_API_KEY', label: null, secret: true, optional: false }] },
    { ...none, id: 'agent', name: 'Log in with Google', kind: 'agent' },
  ])
  assert.doesNotMatch(JSON.stringify(check), /opt\/pool|opt\/kimi|--no-acp/u, 'no command line leaves the server')
})

test('an address the agent asks to open during a check is refused, and only sent because it was announced', async (t) => {
  const agent = await scripted(t, {
    signIn: { error: { code: -32000, message: 'Authentication required' }, variable: 'NEVER_SET' },
    replies: { 'session/new': { before: [{ ask: { method: 'elicitation/create', params: { mode: 'url', elicitationId: 'e1', url: 'https://example.com/device', message: 'Sign in' } } }] } },
  })
  await outcome(agent.check(), 'sign_in')
  assert.deepEqual((await agent.trace()).flatMap(({ answer }) => answer ?? []), [{ action: 'cancel' }])
})

test('only version 1 of the protocol is accepted', async (t) => {
  for (const [scenario, offered] of [
    [{ initialize: { protocolVersion: 99 } }, 99],
    [{ initialize: { protocolVersion: '2' } }, null],
    [{ replies: { initialize: { before: [{ frame: { id: 1, result: null } }], silent: true } } }, null],
  ] as const) {
    const agent = await scripted(t, scenario)
    const { check } = await outcome(agent.check(), 'protocol')
    assert.equal(check.offered, offered)
    assert.deepEqual((await agent.received()).map(({ method }) => method), ['initialize'])
  }
})

test('a check that fails says at which stage, for an administrator', async (t) => {
  const failure = async (scenario: object, extra?: Partial<AcpCheckLaunch>) => {
    const { check, announced } = await outcome((await scripted(t, scenario, extra)).check(), 'failed')
    const { at, ...rest } = check.failure
    assert.equal(announced !== null, rest.stage === 'session', 'what it said of itself before that')
    assert.ok(Date.now() - at < 60_000)
    return rest
  }

  assert.deepEqual(await failure({}, { command: 'no-such-agent', registryEnv: { PATH: '/nowhere' } }), {
    code: 'agent_not_installed', stage: 'command', message: 'no-such-agent was not found on the PATH: /nowhere', stderr: '',
  })
  assert.deepEqual(await failure({}, { command: '/nowhere/agent' }), {
    code: 'agent_not_installed', stage: 'command', message: '/nowhere/agent does not exist, or cannot be executed.', stderr: '',
  })
  assert.deepEqual(await failure({}, { env: { AGENT_KEY: '{{secret.LOST}}' } }), {
    code: 'agent_secret_missing', stage: 'command', message: 'AGENT_KEY refers to the secret LOST, which is not stored.', stderr: '',
  })

  const secret = { env: { AGENT_KEY: '{{secret.KEY}}' }, secrets: { KEY: 'sk-live-0123456789' } }
  assert.deepEqual(await failure({ stderr: 'bad settings\nkey sk-live-0123456789 refused\n', exit: 3 }, secret), {
    code: 'acp_start_failed', stage: 'start', message: `${process.execPath.split('/').at(-1)} stopped (code 3).`, stderr: 'bad settings\nkey {{secret.KEY}} refused',
  })
  assert.deepEqual(await failure({ replies: { initialize: { error: { code: -32603, message: 'Internal error', data: { details: 'no config for sk-live-0123456789' } } } } }, secret), {
    code: 'acp_start_failed', stage: 'initialize', message: 'Internal error: no config for {{secret.KEY}}', stderr: '',
  })
  // The end of a long text, whose last line has no end of its own.
  const talkative = await failure({ replies: { initialize: { before: [{ stderr: `${'x'.repeat(5_000)}\nkey sk-live-0123456789 refused` }], error: { code: -32603, message: 'Internal error' } } } }, secret)
  assert.equal(talkative.stderr.replace(/x+/u, (cut) => `${cut.length} x`), '3972 x\nkey {{secret.KEY}} refused')
  assert.deepEqual(await failure({ replies: { 'session/new': { before: [{ stderr: 'warming up\n' }], error: { code: -32603, message: 'Internal error', data: { error: 'connect: connection refused' } } } } }), {
    code: 'acp_start_failed', stage: 'session', message: 'Internal error: connect: connection refused', stderr: 'warming up',
  })
  assert.deepEqual(await failure({ replies: { 'session/new': { result: { modes: null } } } }), {
    code: 'acp_start_failed', stage: 'session', message: 'The agent opened a session without giving its ID.', stderr: '',
  })
  const dying = { code: 'acp_start_failed', stage: 'session', message: `${process.execPath.split('/').at(-1)} stopped (code 1).`, stderr: '' }
  assert.deepEqual(await failure({ replies: { 'session/new': { before: [{ exit: 1 }] } } }), dying)
  assert.deepEqual(await failure({ replies: { 'session/new': { after: [{ exit: 1 }] } } }), dying, 'a session that died with its agent never opened')
})

test('an agent that never answers is given up on after a minute', { timeout: 20_000 }, async (t) => {
  const agent = await scripted(t, { replies: { 'session/new': { silent: true } } })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => t.mock.timers.reset())
  const result = agent.check()
  while (!(await agent.received()).some(({ method }) => method === 'session/new')) await new Promise((resolve) => setImmediate(resolve))
  t.mock.timers.tick(59_999)
  const pending = Symbol('pending')
  assert.equal(await Promise.race([result, new Promise((resolve) => setImmediate(() => resolve(pending)))]), pending)
  t.mock.timers.tick(1)
  const { check } = await outcome(result, 'failed')
  assert.deepEqual([check.failure.stage, check.failure.message], ['session', 'The agent did not answer session/new within 60 s.'])
})

test('a check leaves nothing running, even an agent that ignores the end of its input and its child', async (t) => {
  const agent = await scripted(t, { deaf: true, orphan: true, commands: [] })
  await outcome(agent.check(), 'ready')
  const trace = await agent.trace()
  const pids = [trace[0]!.launch!.pid, trace[1]!.orphan!]
  killAfter(t, ...pids)
  for (const pid of pids) assert.ok(await goneWithin(pid))
})

test('an agent that cannot be stopped changes no answer, and is reported', async (t) => {
  const logs = captureProcessLogs(t)
  const agent = await scripted(t, { commands: [] })
  t.mock.method(AcpClient.prototype, 'closeAndWait', async function (this: AcpClient) {
    this.close()
    throw new RunnerExitTimeout('still there')
  })
  await outcome(agent.check(), 'ready')
  assert.deepEqual(logs.map(({ level, subsystem, msg, err }) => [level, subsystem, msg, (err as Error).message]), [['warn', 'acp-check', 'a checked agent did not stop', 'still there']])
})

test('an aborted check rejects with its reason once its agent is gone', async (t) => {
  const logs = captureProcessLogs(t)
  // Before the agent answers, then while the commands of the open session are waited for: the agent
  // asks something after its answer, and is told so once that answer was read.
  for (const [reply, reached] of [
    [{ silent: true }, ({ received }: TraceEntry) => received?.method === 'session/new'],
    [{ after: [{ ask: { method: 'fixture/anything', params: {} } }] }, ({ answer }: TraceEntry) => answer !== undefined],
  ] as const) {
    const agent = await scripted(t, { replies: { 'session/new': reply } })
    const controller = new AbortController()
    const result = agent.check(controller.signal)
    result.catch(() => {})
    while (!(await agent.trace()).some(reached)) await new Promise((resolve) => setTimeout(resolve, 10))
    const asked = performance.now()
    controller.abort(new Error('The agent was removed.'))
    await assert.rejects(result, { message: 'The agent was removed.' })
    assert.ok(performance.now() - asked < 2_000, 'at once')
    assert.equal(running((await agent.trace())[0]!.launch!.pid), false)
  }
  assert.deepEqual(logs, [])

  const never = await scripted(t, {})
  await assert.rejects(never.check(AbortSignal.abort(new Error('Too late.'))), { message: 'Too late.' })
  assert.deepEqual(await never.trace(), [])
})

test('Sillage’s own MCP server tells the daemon it was started, when asked to', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-acp-announce-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  t.after(() => sqlite.close())
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'owner', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'alpha', name: 'Alpha', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  db.insert(conversations).values({ id: 'conv', projectId: 'alpha', userId: 'owner', title: 'c', agent: 'acp-goose', config: '{}', status: 'running', createdAt: 1, updatedAt: 1 }).run()

  const start = async (extra: Record<string, string>) => {
    const server = spawn(process.execPath, [fileURLToPath(new URL('../src/mcp/sillage-mcp.mjs', import.meta.url))], {
      env: { ...process.env, SILLAGE_MCP_DB: join(dir, 'test.sqlite'), SILLAGE_MCP_PROJECT: 'alpha', SILLAGE_MCP_CONVERSATION: 'conv', SILLAGE_MCP_REQUEST_WAIT_MS: '50', ...extra },
      stdio: ['pipe', 'pipe', 'inherit'],
    })
    t.after(() => server.kill())
    const answered = new Promise((resolve) => server.stdout.once('data', resolve))
    server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })}\n`)
    await answered
    // The rest of its input has been read once it answers.
    const listed = new Promise((resolve) => server.stdout.once('data', resolve))
    server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' })}\n`)
    await listed
  }
  await start({})
  assert.deepEqual(db.select().from(agentRequests).all(), [])
  await start({ SILLAGE_MCP_ANNOUNCE: '1' })
  assert.deepEqual(db.select().from(agentRequests).all().map(({ kind, projectId, conversationId }) => ({ kind, projectId, conversationId })), [
    { kind: 'mcp_started', projectId: 'alpha', conversationId: 'conv' },
  ])
})
