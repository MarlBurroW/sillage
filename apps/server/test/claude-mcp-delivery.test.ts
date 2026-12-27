import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, type TestContext } from 'node:test'
import { DEFAULT_CLAUDE_CONFIG, DEFAULT_CLI_OPTIONS, type ClaudeConfig, type CliOptions, type McpServer, type SillageEvent } from '@sillage/protocol'
import { INITIALIZE_DELIVERY_MIN_VERSION, SETTINGS_INITIALIZE_MIN_VERSION, mcpServersDelivery, settingsDelivery } from '../src/agents/claude/mcp-delivery.js'
import { ClaudeRunner } from '../src/agents/claude/runner.js'
import type { RunnerContext } from '../src/agents/types.js'
import { reviewToolDecision } from '../src/review-guides/policy.js'

/** MCP secrets off the command line (SDK 0.3.326+), effective permission mode and relayed steering (2.1.332), card #83. */

async function waitFor<T>(read: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const value = await read()
    if (value !== undefined) return value
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('Fixture did not respond')
}

const SECRET = 'fixture-secret-token'
const server: McpServer = {
  id: 'registry', name: 'registry', enabled: true, projectId: null,
  transport: { type: 'stdio', command: 'node', args: ['server.mjs'], env: { API_TOKEN: SECRET } },
  createdAt: 0, updatedAt: 0,
}
const init = { type: 'system', subtype: 'init', uuid: 'u-init', session_id: 'fixture-session', permissionMode: 'default', cwd: '/', tools: [], model: 'x', mcp_servers: [], slash_commands: [] }

async function setup(t: TestContext, options: { cliVersion?: string | null; env?: Record<string, string>; idle?: unknown[]; config?: Partial<ClaudeConfig>; outputsDir?: string; cliOptions?: CliOptions; autoPermission?: RunnerContext['autoPermission'] } = {}) {
  const cwd = await mkdtemp(join(tmpdir(), 'sillage-claude-delivery-'))
  const traceFile = join(cwd, 'trace.jsonl')
  const events: SillageEvent[] = []
  const config: ClaudeConfig = { ...DEFAULT_CLAUDE_CONFIG, permissionMode: 'manual', ...options.config }
  const ctx: RunnerContext = {
    conversationId: 'test', cwd, config, resumeSessionId: null, attachmentsRoot: cwd,
    ...(options.outputsDir ? { outputsDir: options.outputsDir } : {}),
    ...(options.cliOptions ? { cliOptions: options.cliOptions } : {}),
    ...(options.autoPermission ? { autoPermission: options.autoPermission } : {}),
    binary: fileURLToPath(new URL('./fixtures/claude-agent.mjs', import.meta.url)),
    processEnv: { CLAUDE_FIXTURE_TRACE: traceFile, CLAUDE_FIXTURE_IDLE_EVENTS: JSON.stringify(options.idle ?? []), ...options.env },
    projectOverview: () => null, maskedInstructionRoots: () => [], memoryDir: () => null,
    resolveMcpServers: () => ({ servers: [server], failures: [] }), skillRoots: () => [],
    emit: (event) => events.push(event), setStatus: () => {}, setAgentSessionId: () => {},
    updateConfig: () => {},
  }
  const runner = new ClaudeRunner(ctx, (model) => model, async () => options.cliVersion ?? null)
  t.after(async () => { await runner.stop(); await rm(cwd, { recursive: true, force: true }) })
  await runner.start()
  const trace = async (): Promise<Record<string, any>[]> => (await readFile(traceFile, 'utf8').catch(() => ''))
    .trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
  await waitFor(async () => (await trace()).find((message) => message.request?.subtype === 'mcp_status'))
  return { runner, config, events, trace }
}

test('the initialize delivery needs Claude Code 2.1.326 or newer', () => {
  assert.equal(INITIALIZE_DELIVERY_MIN_VERSION, '2.1.326')
  assert.equal(mcpServersDelivery('2.1.326'), 'initialize')
  assert.equal(mcpServersDelivery('2.1.332'), 'initialize')
  assert.equal(mcpServersDelivery('2.2.0'), 'initialize')
  assert.equal(mcpServersDelivery('2.1.325'), 'argv')
  assert.equal(mcpServersDelivery('2.1.318'), 'argv')
  // Unknown or unreadable versions keep the command line, which every CLI accepts.
  assert.equal(mcpServersDelivery(null), 'argv')
  assert.equal(mcpServersDelivery('2.1.400-beta'), 'argv')
})

test('inline settings go over stdin from Claude Code 2.1.327, the command line before', () => {
  assert.equal(SETTINGS_INITIALIZE_MIN_VERSION, '2.1.327')
  assert.equal(settingsDelivery('2.1.327'), 'initialize')
  assert.equal(settingsDelivery('2.1.346'), 'initialize')
  // 2.1.326 exits with "unknown option '--initialize-fields=settings'" (probed).
  assert.equal(settingsDelivery('2.1.326'), 'argv')
  assert.equal(settingsDelivery(null), 'argv')
  assert.equal(settingsDelivery('2.1.400-beta'), 'argv')
})

test('a recent CLI receives its settings, sandbox included, over stdin and not on its command line', async (t) => {
  const f = await setup(t, { cliVersion: '9.0.0', env: { CLAUDE_FIXTURE_MCP_APPLIED: 'true' }, config: { bashSandbox: true } })
  const messages = await f.trace()
  const launch = messages.find((message) => message.type === 'launch')
  assert.equal(launch?.args.includes('--settings'), false)
  const initialize = messages.find((message) => message.request?.subtype === 'initialize')
  assert.deepEqual(initialize?.request.settings?.sandbox, { enabled: true, autoAllowBashIfSandboxed: true, failIfUnavailable: true })
})

test('the owner turning off Claude’s signature reaches the CLI with the launch settings', async (t) => {
  const off = await setup(t, { cliVersion: '9.0.0', env: { CLAUDE_FIXTURE_MCP_APPLIED: 'true' }, cliOptions: { claude: { ...DEFAULT_CLI_OPTIONS.claude, attribution: false } } })
  const initialize = (await off.trace()).find((message) => message.request?.subtype === 'initialize')
  assert.deepEqual(initialize?.request.settings?.attribution, { commit: '', pr: '' })
  // Left on, nothing is sent: the CLI and the repository's own settings decide.
  const on = await setup(t, { cliVersion: '9.0.0', env: { CLAUDE_FIXTURE_MCP_APPLIED: 'true' }, cliOptions: { claude: { ...DEFAULT_CLI_OPTIONS.claude, attribution: true } } })
  const settings = (await on.trace()).find((message) => message.request?.subtype === 'initialize')?.request.settings
  assert.equal('attribution' in (settings ?? {}), false)
})

test('a session whose permissions Sillage decides ignores the allow rules of local settings', async (t) => {
  const sent = async (autoPermission?: RunnerContext['autoPermission']) => {
    const f = await setup(t, { cliVersion: '9.0.0', env: { CLAUDE_FIXTURE_MCP_APPLIED: 'true' }, ...(autoPermission ? { autoPermission } : {}) })
    const messages = await f.trace()
    const args: string[] = messages.find((message) => message.type === 'launch')?.args ?? []
    return { args, all: JSON.stringify(messages) }
  }
  const decided = await sent(reviewToolDecision)
  assert.match(decided.all, /allowManagedPermissionRulesOnly/)
  assert.ok(decided.args.includes('--setting-sources=user'), decided.args.join(' '))
  const ordinary = await sent()
  assert.doesNotMatch(ordinary.all, /allowManagedPermissionRulesOnly/)
  assert.equal(ordinary.args.includes('--setting-sources=user'), false)
})

test('a recent CLI receives MCP servers over stdin, never on its command line', async (t) => {
  const f = await setup(t, { cliVersion: '9.0.0', env: { CLAUDE_FIXTURE_MCP_APPLIED: 'true' } })
  const messages = await f.trace()
  const launch = messages.find((message) => message.type === 'launch')
  assert.ok(launch)
  assert.equal(launch.args.some((arg: string) => arg.includes(SECRET)), false)
  assert.equal(launch.args.includes('--mcp-config'), false)
  const initialize = messages.find((message) => message.request?.subtype === 'initialize')
  assert.equal(JSON.stringify(initialize?.request).includes(SECRET), true)
})

test('an older or unknown CLI keeps the command line, explicitly', async (t) => {
  const f = await setup(t, { cliVersion: '2.1.318' })
  const launch = (await f.trace()).find((message) => message.type === 'launch')
  assert.ok(launch?.args.includes('--mcp-config'))
})

test('servers sent at initialize but not applied are reported in the conversation', async (t) => {
  // An absent field ends the session in the SDK itself; an explicit false is Sillage's to report.
  const f = await setup(t, { cliVersion: '9.0.0', env: { CLAUDE_FIXTURE_MCP_APPLIED: 'false' }, idle: [init] })
  const notice = await waitFor(async () => f.events.find((event) => event.type === 'agent.notice' && event.code === 'claude_mcp_servers_not_applied'))
  assert.ok(notice)
})

test('applied servers raise no notice', async (t) => {
  const f = await setup(t, { cliVersion: '9.0.0', env: { CLAUDE_FIXTURE_MCP_APPLIED: 'true' }, idle: [init] })
  // The init message is sent after mcp_status; leave the check time to run.
  await new Promise((resolve) => setTimeout(resolve, 300))
  assert.equal(f.events.some((event) => event.type === 'agent.notice' && event.code === 'claude_mcp_servers_not_applied'), false)
})

test('a live mode change the CLI adjusts is reported with the mode in effect', async (t) => {
  const f = await setup(t, { env: { CLAUDE_FIXTURE_EFFECTIVE_MODE: 'default' } })
  assert.equal(await f.runner.applyConfig({ ...f.config, permissionMode: 'auto' }), true)
  const notice = f.events.find((event) => event.type === 'agent.notice' && event.code === 'claude_permission_mode_adjusted')
  assert.ok(notice?.type === 'agent.notice')
  assert.deepEqual(notice.details, { requested: 'auto', actual: 'default' })
})

test('untrusted steering is marked synthetic, the user\'s own is not', async (t) => {
  const f = await setup(t)
  // A scenario with no events keeps the turn open, as a working agent would.
  await f.runner.send(JSON.stringify({ events: [] }), [], [], [])
  // The fixture reads every user message as a scenario: steered texts are empty ones too.
  assert.equal(await f.runner.steer(JSON.stringify({ events: [], from: 'user' }), [], [], []), true)
  assert.equal(await f.runner.steer(JSON.stringify({ events: [], from: 'github' }), [], [], [], { untrusted: true }), true)
  const steered = await waitFor(async () => {
    const found = (await f.trace()).filter((message) => message.type === 'user' && message.priority === 'next')
    return found.length === 2 ? found : undefined
  })
  assert.equal(steered[0]?.isSynthetic, undefined)
  assert.equal(steered[1]?.isSynthetic, true)
})

test('the CLI is asked for thinking summaries, not the empty blocks SDK sessions get by default', async (t) => {
  // Card #128: without the flag, 92 % of thinking blocks in production carried no text.
  const f = await setup(t)
  const launch = (await f.trace()).find((message) => message.type === 'launch')
  const index = launch?.args.indexOf('--thinking-display') ?? -1
  assert.notEqual(index, -1)
  assert.equal(launch?.args[index + 1], 'summarized')
  // The thinking type stays the model's own: Haiku 4.5 has no adaptive thinking.
  assert.equal(launch?.args.some((arg: string) => arg.startsWith('--thinking=')), false)
})

test('the CLI is told Sillage stops background tasks one by one, so an interrupt spares them', async (t) => {
  // Card #132: undeclared, the CLI killed every background sub-agent and workflow on interrupt.
  const f = await setup(t)
  const initialize = (await f.trace()).find((message) => message.request?.subtype === 'initialize')
  assert.equal(initialize?.request.perTaskStopAffordance, true)
})

test('a call auto mode cannot check is asked here instead of refused', async (t) => {
  const f = await setup(t)
  const initialize = (await f.trace()).find((message) => message.request?.subtype === 'initialize')
  assert.equal(initialize?.request.askWhenAutoModeCannotCheck, true)
})

test('resuming under another account is not stopped by the CLI: Sillage lets a conversation change account', async (t) => {
  const launched = async (options: Parameters<typeof setup>[1] = {}) =>
    (await (await setup(t, options)).trace()).find((message) => message.type === 'launch')
  assert.equal((await launched())?.accountDialogDisabled, '1')
  // The launch environment still decides when it names the variable itself.
  assert.equal((await launched({ env: { CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG: '0' } }))?.accountDialogDisabled, '0')
})

test('the Bash sandbox is asked for only when chosen, required, and toggling it restarts the session', async (t) => {
  // Card #136: `sandbox` reaches the CLI inside `--settings`.
  const sandboxOf = async (f: Awaited<ReturnType<typeof setup>>) => {
    const args: string[] = (await f.trace()).find((message) => message.type === 'launch')?.args ?? []
    const index = args.indexOf('--settings')
    return index === -1 ? undefined : JSON.parse(args[index + 1] ?? '{}').sandbox
  }
  const off = await setup(t)
  assert.equal(await sandboxOf(off), undefined)
  assert.equal(await off.runner.applyConfig({ ...off.config, bashSandbox: true }), false)

  const on = await setup(t, { config: { bashSandbox: true } })
  assert.deepEqual(await sandboxOf(on), { enabled: true, autoAllowBashIfSandboxed: true, failIfUnavailable: true })
})

test('the conversation media folder is an additional directory, so Write and the Bash sandbox can reach it', async (t) => {
  const f = await setup(t, { outputsDir: '/data/conversation-outputs/test' })
  const launch = (await f.trace()).find((message) => message.type === 'launch')
  const args: string[] = launch?.args ?? []
  assert.ok(args.includes('--add-dir=/data/conversation-outputs/test'), JSON.stringify(args))
})
