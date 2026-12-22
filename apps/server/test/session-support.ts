import { randomBytes, randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Db } from '@sillage/db'
import { AGENT_CAPABILITIES, type AgentKind } from '@sillage/protocol'
import { createAccountKits } from '../src/agents/account-kits.js'
import { AccountProviders } from '../src/agents/accounts.js'
import { AgentRegistry, type AgentAdapter } from '../src/agents/registry.js'
import type { AgentRunner, RunnerContext } from '../src/agents/types.js'
import type { Config } from '../src/config.js'
import type { EventLog } from '../src/events/event-log.js'
import { SessionManager, type SessionManagerOptions } from '../src/sessions/session-manager.js'

/**
 * A runner that does nothing, with the methods a test cares about overridden. Typed against
 * `AgentRunner`, so a method added to the interface or a changed signature fails the test
 * typecheck instead of a cast hiding it.
 */
export function fakeRunner(ctx: RunnerContext, overrides: Partial<AgentRunner> = {}): AgentRunner {
  return {
    conversationId: ctx.conversationId,
    appliedConfig: ctx.config,
    async start() {},
    async send() { ctx.setStatus('running') },
    async applyConfig() { return false },
    async reloadSkillLibrary() {},
    async reconnectMcpServer() { return false },
    async suggestedTitle() { return null },
    async interrupt() {},
    resolvePermission: () => false,
    answerQuestion: () => false,
    resolveElicitation: () => false,
    async steer() { return false },
    async compact() { return false },
    reviewPlan: () => false,
    async stopBackgroundTask() { return false },
    async stop() {},
    ...overrides,
  }
}

/**
 * The binary side of an adapter that launches nothing: no CLI found, so launches name
 * `sillage-test-no-cli`, which fake runners never spawn.
 */
export function fakeCli(managedDir: string, version: string | null = null) {
  return {
    managedDir, assertEnabled() {}, isEnabled: true,
    describe: async () => ({ version }),
    status: async () => ({ found: false, reason: 'not_on_path' }),
    launchPath: () => 'sillage-test-no-cli',
  }
}

/**
 * An adapter launching no CLI: only what `SessionManager` reads to start and stop runners. Its
 * version is unknown and its capabilities are the table's row, unless `version` and `capabilities`
 * stand in for an installed release.
 */
export function fakeAdapter(
  kind: AgentKind,
  managedDir: string,
  createRunner: (ctx: RunnerContext) => AgentRunner,
  installed: { version?: string | null; capabilities?: AgentAdapter['capabilities'] } = {},
): AgentAdapter {
  return {
    kind, label: kind, binary: 'sillage-test-no-cli', rawFormat: 'test',
    cli: fakeCli(managedDir, installed.version ?? null),
    capabilities: installed.capabilities ?? (() => AGENT_CAPABILITIES[kind]),
    createRunner,
  } as unknown as AgentAdapter
}

/**
 * A real SessionManager. Dependencies are named: the constructor takes six positional ones, and
 * tests passing a row of `{} as never` silently shifted when one was inserted. Absent secrets are
 * left empty, as tests without them never reach them. Absent accounts are every agent type's real
 * providers on the test database, with no account in them and homes under the test's data
 * directory: sessions ask their provider even without an account.
 */
export function makeSessionManager(deps: {
  db: Db
  log: EventLog
  config: Config
} & ({ adapters: AgentAdapter[] } | { registry: AgentRegistry }) & Partial<SessionManagerDeps>): SessionManager {
  return new SessionManager(
    deps.db, deps.log, deps.config, 'registry' in deps ? deps.registry : new AgentRegistry(deps.adapters),
    deps.secrets ?? ({} as never), deps.accounts ?? testAccounts(deps.db, deps.config), { usage: deps.usage ?? null, notifier: deps.notifier ?? null },
  )
}

/** Account providers with nothing signed in, whose homes would land under the test's own data directory. */
export function testAccounts(db: Db, config: Config): AccountProviders {
  const root = join(config.paths?.data ?? join(tmpdir(), `sillage-test-${randomUUID()}`), 'test-accounts')
  return new AccountProviders(createAccountKits({
    db,
    key: randomBytes(32),
    paths: {
      codexAccounts: join(root, 'codex'),
      grokAccounts: join(root, 'grok'),
      copilotAccounts: join(root, 'copilot'),
      antigravityAccounts: join(root, 'antigravity'),
    },
    executable: async (agent) => { throw new Error(`No ${agent} CLI in tests.`) },
    stopAntigravityAccount: async () => {},
  }))
}

type Params = ConstructorParameters<typeof SessionManager>
interface SessionManagerDeps {
  secrets: Params[4]
  accounts: Params[5]
  usage: SessionManagerOptions['usage']
  notifier: SessionManagerOptions['notifier']
}
