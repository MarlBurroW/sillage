import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import Fastify from 'fastify'
import {
  AGENT_CAPABILITIES,
  apiAgentPermissionSchema,
  builtinAgentSchema,
  builtinRow,
  cliRelease,
  defaultConfigFor,
  hasBudgetCap,
  staticCapabilities,
  type AgentAvailabilityListDto,
  type AgentKind,
  type BuiltinAgent,
} from '@sillage/protocol'
import { AntigravityRunner } from '../src/agents/antigravity/runner.js'
import type { CliDescription } from '../src/agents/cli-binary.js'
import { CodexRunner } from '../src/agents/codex/runner.js'
import { CopilotRunner } from '../src/agents/copilot/runner.js'
import { GrokRunner } from '../src/agents/grok/runner.js'
import { CliInstaller } from '../src/agents/cli-install.js'
import { createAgentRegistry, installedCapabilities, type AgentAdapter } from '../src/agents/registry.js'
import { loadConfig } from '../src/config.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerAgentRoutes } from '../src/http/routes/agents.js'

/**
 * Capabilities (card 330): a static row per CLI, which the adapter adjusts to the installed release
 * and `/api/agents` serves, so screens offer nothing the installed CLI would refuse.
 */

async function registry(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-capabilities-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const config = loadConfig()
  config.paths = { ...config.paths, data: dir, agents: join(dir, 'agents'), copilot: join(dir, 'copilot') }
  return createAgentRegistry(config)
}

/** The binary's probe as if `version` were installed: nothing is spawned. */
function installed(adapter: AgentAdapter, version: string | null): void {
  adapter.cli.describe = async (): Promise<CliDescription> => ({
    agent: adapter.kind, binary: adapter.binary, enabled: true, installable: true,
    installed: version !== null, managed: false, path: version === null ? null : `/opt/${adapter.kind}`, version,
    reason: version === null ? 'not_on_path' : null,
  })
}

test('the static row describes the release Sillage targets, for every CLI', async (t) => {
  for (const adapter of (await registry(t)).all()) {
    assert.deepEqual(adapter.capabilities(cliRelease(adapter.kind)!.version), staticCapabilities(adapter.kind), adapter.kind)
  }
})

test('OpenCode 1.x offers no side question, background controls or session adoption', async (t) => {
  const opencode = (await registry(t)).adapter('opencode')
  const v1 = opencode.capabilities('1.19.5')
  assert.equal(v1.sideQuestion, false)
  assert.equal(v1.cliSessions, false)
  assert.equal(v1.stopBackgroundTask, false)
  assert.equal(v1.readBackgroundOutput, false)
  // Everything else is what 2.x does too.
  const rest = (capabilities: typeof v1) => {
    const { sideQuestion: _a, cliSessions: _b, stopBackgroundTask: _c, readBackgroundOutput: _d, ...others } = capabilities
    return others
  }
  assert.deepEqual(rest(v1), rest(AGENT_CAPABILITIES.opencode))
  assert.deepEqual(opencode.capabilities('2.0.0'), AGENT_CAPABILITIES.opencode)
  assert.equal(opencode.capabilities('2.6.4').sideQuestion, true)
  // An unreadable version is spoken to as 1.x by the runner: nothing 1.x lacks is offered.
  assert.deepEqual(opencode.capabilities(null), v1)
  assert.deepEqual(opencode.capabilities('opencode dev'), v1)
})

test('Copilot steers from 1.0.125; an unreadable version keeps the row', async (t) => {
  const copilot = (await registry(t)).adapter('copilot')
  assert.equal(copilot.capabilities('1.0.124').steer, false)
  assert.equal(copilot.capabilities('1.0.116').steer, false)
  assert.deepEqual({ ...copilot.capabilities('1.0.124'), steer: true }, AGENT_CAPABILITIES.copilot)
  assert.equal(copilot.capabilities('1.0.125').steer, true)
  assert.equal(copilot.capabilities('1.0.129').steer, true)
  assert.equal(copilot.capabilities(null).steer, true)
  assert.equal(copilot.capabilities('unknown').steer, true)
})

test('only Codex with a known goal protocol offers goal controls', async (t) => {
  const all = await registry(t)
  const codex = all.adapter('codex')
  for (const version of [null, 'unknown', '0.171.0']) assert.equal(codex.capabilities(version).threadGoal, false)
  assert.equal(codex.capabilities('0.172.0').threadGoal, true)
  for (const { kind } of all.all()) assert.equal(staticCapabilities(kind).threadGoal, kind === 'codex')
})

test('the other CLIs keep their row whatever the version', async (t) => {
  const all = await registry(t)
  for (const kind of ['claude', 'grok', 'antigravity'] as const) {
    for (const version of [null, '0.1.0', '99.0.0']) {
      assert.deepEqual(all.adapter(kind).capabilities(version), AGENT_CAPABILITIES[kind], `${kind} ${version}`)
    }
  }
})

test('server checks read the version the binary probe reported', async (t) => {
  const opencode = (await registry(t)).adapter('opencode')
  installed(opencode, '1.19.5')
  assert.equal((await installedCapabilities(opencode)).sideQuestion, false)
  installed(opencode, '2.6.4')
  assert.equal((await installedCapabilities(opencode)).sideQuestion, true)
})

test('/api/agents serves each CLI capabilities for the version it shows', async (t) => {
  const all = await registry(t)
  const versions: Record<BuiltinAgent, string | null> = {
    claude: '2.1.353', codex: '0.179.0', opencode: '1.19.5', grok: '1.0.116', antigravity: null, copilot: '1.0.123',
  }
  for (const adapter of all.all()) installed(adapter, builtinRow(versions, adapter.kind)!)
  const installer = new CliInstaller('/unused', { acquire: async () => null })
  const app = Fastify()
  app.addHook('preHandler', async (request) => { request.user = { id: 'user', isAdmin: false } as never })
  registerErrorHandler(app)
  registerAgentRoutes(app, {} as never, { registry: all, installer, accounts: {} as never })
  t.after(async () => { installer.close(); await app.close() })

  const response = await app.inject({ method: 'GET', url: '/api/agents' })
  assert.equal(response.statusCode, 200, response.body)
  const { agents } = response.json<AgentAvailabilityListDto>()
  assert.deepEqual(agents.map((entry) => entry.agent).sort(), [...builtinAgentSchema.options].sort())
  const served = (kind: AgentKind) => agents.find((entry) => entry.agent === kind)!
  for (const entry of agents) {
    assert.equal(entry.version, builtinRow(versions, entry.agent))
    assert.deepEqual(entry.capabilities, all.adapter(entry.agent).capabilities(entry.version), entry.agent)
  }
  assert.equal(served('opencode').capabilities.sideQuestion, false)
  assert.equal(served('copilot').capabilities.steer, false)
  assert.deepEqual(served('claude').capabilities, AGENT_CAPABILITIES.claude)
})

test('protocol: a CLI takes a dollar cap exactly when its configuration has the field', () => {
  for (const kind of builtinAgentSchema.options) {
    const config = defaultConfigFor(kind)
    assert.equal(AGENT_CAPABILITIES[kind].budgetCap, 'maxBudgetUsd' in config, kind)
    assert.equal(hasBudgetCap(config), AGENT_CAPABILITIES[kind].budgetCap, kind)
    // API tokens accept a cap only for those CLIs.
    assert.equal(apiAgentPermissionSchema.safeParse({ agent: kind, maxBudgetUsd: 2 }).success, AGENT_CAPABILITIES[kind].budgetCap, kind)
    assert.equal(apiAgentPermissionSchema.safeParse({ agent: kind, maxBudgetUsd: null }).success, true, kind)
  }
})

test('protocol: a CLI has Sillage accounts exactly when its configuration names one', () => {
  for (const kind of builtinAgentSchema.options) {
    assert.equal(AGENT_CAPABILITIES[kind].accounts, 'account' in defaultConfigFor(kind), kind)
  }
})

test('a CLI without mcpReconnect has a runner that refuses every reconnection', async () => {
  // The MCP panel's reconnect button follows the flag; it used to be a hand-written set of these two.
  assert.deepEqual(builtinAgentSchema.options.filter((kind) => AGENT_CAPABILITIES[kind].mcpReconnect), ['claude', 'opencode'])
  const refusing: Partial<Record<BuiltinAgent, { prototype: { reconnectMcpServer(name: string): Promise<boolean> } }>> = {
    codex: CodexRunner, grok: GrokRunner, antigravity: AntigravityRunner, copilot: CopilotRunner,
  }
  for (const kind of builtinAgentSchema.options) {
    if (AGENT_CAPABILITIES[kind].mcpReconnect) continue
    const runner = refusing[kind]
    assert.ok(runner, `${kind} has no mcpReconnect: list its runner here`)
    // These answers depend on no session state, so a bare receiver is enough.
    assert.equal(await runner.prototype.reconnectMcpServer.call({}, 'server'), false, kind)
  }
})
