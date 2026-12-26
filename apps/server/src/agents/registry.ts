import { AntigravityAdapter } from './antigravity/adapter.js'
import { CopilotAdapter } from './copilot/adapter.js'
import {
  isAcpAgent,
  type AcpAgentKey,
  type AgentCapabilities,
  type AgentConfig,
  type AgentKind,
  type AgentModelsDto,
  type AgentUsage,
  type UsageResetOutcome,
  type ClaudeSessionDto,
  type EditDiffDto,
  type ProjectCommandsDto,
  type RestartResumeReason,
} from '@sillage/protocol'
import type { ZodType } from 'zod'
import { agentNotFound } from '../acp-agents/known.js'
import type { Config } from '../config.js'
import type { EventLog } from '../events/event-log.js'
import { ClaudeAdapter } from './claude/adapter.js'
import type { CliBinary } from './cli-binary.js'
import { CodexAdapter } from './codex/adapter.js'
import { GrokAdapter } from './grok/adapter.js'
import { OpencodeAdapter, type OpencodeStores } from './opencode/adapter.js'
import type { AgentRunner, RunnerContext } from './types.js'

export class ForkError extends Error {}

/** Native session to fork; executables belong to adapters. */
export interface ForkTarget {
  agentSessionId: string
  cwd: string
}

/** Adapter inputs for reconstructing tool-call effects. */
export interface DescribeEditArgs {
  log: EventLog
  conversationId: string
  toolCallId: string
  cwd: string
  path: string
}

/**
 * Sessions begun with a CLI outside Sillage, which `registerNativeSessionImportRoutes` lists for a
 * project and adopts into conversations whose runner replays the native history
 * (`AgentRunner.importHistory`).
 */
export interface NativeSessionSource {
  /** Shape of the CLI's session IDs: an import URL carrying anything else is refused before the CLI runs. */
  readonly sessionId: ZodType<string>
  /**
   * The CLI keeps its sessions in each account's home: the listing reads the account the request
   * names and the adopted conversation keeps it. Otherwise every account of the instance shares one
   * store, and the request's account is not even read.
   */
  readonly perAccount: boolean
  /**
   * Sessions kept for `workspace` and only there, newest first: one begun in another directory could
   * not resume in this one. `home` is the folder the CLI keeps for the request's account, as
   * `models` takes it; undefined for the CLI's own sign-in and whenever `perAccount` is false.
   */
  list(workspace: string, home: string | undefined): Promise<ClaudeSessionDto[]>
}

/** Single interface for everything CLIs provide (invariant I3). Other server code never branches by agent type: request adapters from registries. Add CLIs by implementing this interface and registering in `createAgentRegistry`, without changing routes, session managers or journals. */
export interface AgentAdapter {
  readonly kind: AgentKind
  /** CLI name displayed in errors. */
  readonly label: string
  /** Configured CLI executable. Never hardcode binary names: systemd PATH is minimal, so absolute paths reliably reach ~/.local/bin installations. */
  readonly binary: string
  /** Installed CLI presence/version through PATH resolution. System binaries are not bundled, so absence is normal and must be visible in interfaces. */
  readonly cli: CliBinary
  /**
   * What the CLI can do at `version`, as `cli.describe` read it (null when it did not answer or is
   * missing): the `AGENT_CAPABILITIES` row, adjusted where a behaviour depends on the installed
   * release, which Sillage does not choose. Interfaces read it from `/api/agents` and offer no
   * action the CLI would reject; runners keep rejecting as a safeguard. Pure: no probe of its own.
   */
  capabilities(version: string | null): AgentCapabilities
  /** Provenance stamped on native journal payloads ('codex-app-server@v2', 'opencode-server@v1', 'grok-acp@v1'…). Bump when native protocol shapes change so old `raw` can use the correct reader. */
  readonly rawFormat: string
  createRunner(ctx: RunnerContext): AgentRunner
  /** Whether a session's `gh` gets the token of the account's Git access, for an agent whose administrator decides it. Absent for the built-in CLIs (`ghReceivesSillageToken`). */
  ghReceivesToken?(): boolean
  /** Why a session a restart cut is offered to its owner instead of resumed, for an agent that can be missing or start over. Absent for the built-in CLIs. */
  resumeHold?(): RestartResumeReason | null
  /** Journal-derived native fork cut point, opaque outside adapters: transcript entries for Claude, whole-turn rollback for Codex, future CLIs' own representations. */
  forkCut(log: EventLog, conversationId: string, throughSeq: number): unknown
  /** Forks persisted native sessions at cut points and returns resumable branch IDs. No runner required because the CLI already persisted data. */
  fork(target: ForkTarget, cut: unknown): Promise<string>
  /** `/api/agents/:agent/models` payload read from installed CLIs. `credential` selects an additional account's catalog where the plan decides the list (see `usageForAccount`); `force` bypasses caches for refresh buttons. */
  models(credential?: string, force?: boolean): Promise<AgentModelsDto>
  /** Drop account catalogs after the installed executable changes. */
  invalidateCatalogs?(): void
  usage(force: boolean): Promise<AgentUsage>
  /** Same catalog read for additional accounts. `credential` identifies accounts to CLIs: Claude tokens (`ClaudeAccountStore`), Codex `CODEX_HOME` (`CodexAccountHomes`). Optional for CLIs without additional accounts. */
  usageForAccount?(accountId: string, credential: string, force: boolean): Promise<AgentUsage>
  /**
   * Spends one free quota reset (`AgentUsage.resetCredits`): the CLI's own login with a null
   * credential, else the account the credential identifies. Irreversible; only an explicit
   * request from someone allowed to act on that account calls it. Absent for CLIs without resets.
   */
  consumeUsageReset?(credential: string | null): Promise<UsageResetOutcome>
  /** Recognized slash commands in directories without running sessions, serving drafts. Unsupported CLIs return empty lists; `force` bypasses caches for refresh buttons. */
  commands(cwd: string, force: boolean, credential?: string): Promise<ProjectCommandsDto>
  /** Replaces `CLI_DEFAULT` with actual CLI announcements. Unreachable catalogs leave sentinels so CLIs apply their own startup defaults correctly. */
  resolveDefaults(config: AgentConfig): Promise<AgentConfig>
  /** File effects reconstructed from native tool payloads. */
  describeEdit(args: DescribeEditArgs): EditDiffDto
  /**
   * Sessions begun with this CLI outside Sillage, offered for adoption; a CLI without it gets no
   * import routes. Claude does not declare it: its import rebuilds the journal from the transcript
   * without a runner and resyncs it later, in `routes/claude-sessions.ts`.
   */
  readonly nativeSessions?: NativeSessionSource
}

/**
 * What the installed CLI can do now, for server checks made before a runner exists: the version
 * comes from the binary's cached probe (a minute), like `/api/agents`, so both agree.
 */
export async function installedCapabilities(adapter: AgentAdapter): Promise<AgentCapabilities> {
  return adapter.capabilities((await adapter.cli.describe()).version)
}

/**
 * Models of the installed CLI. The binary's cached probe (a minute) runs first: a CLI updated
 * outside Sillage then drops the catalogs its previous version listed (`CliBinary.onChange`), so
 * a model that came with the new release shows without waiting out the catalog's hour. A refresh
 * forces both.
 */
export async function installedModels(adapter: AgentAdapter, credential?: string, force = false): Promise<AgentModelsDto> {
  if (adapter.cli.isEnabled) await adapter.cli.status(force)
  return adapter.models(credential, force)
}

/** The agents an administrator added (`AcpAgents`). They come and go while the server runs, so they are asked for at each call. */
export interface AddedAgents {
  /** Those a person can start, by name. */
  enabled(): AgentAdapter[]
  /** Any key gets one: where nothing can start, it reads the agent's journals and refuses the rest. */
  adapter(key: AcpAgentKey): AgentAdapter
}

const NONE_ADDED: AddedAgents = { enabled: () => [], adapter: (key) => { throw agentNotFound(key) } }

export class AgentRegistry {
  private readonly adapters: ReadonlyMap<AgentKind, AgentAdapter>

  constructor(adapters: AgentAdapter[], private readonly added: AddedAgents = NONE_ADDED) {
    this.adapters = new Map(adapters.map((adapter) => [adapter.kind, adapter]))
  }

  adapter(kind: AgentKind): AgentAdapter {
    if (isAcpAgent(kind)) return this.added.adapter(kind)
    const adapter = this.adapters.get(kind)
    // Impossible while every built-in CLI is registered; this guard turns missing
    // registrations into explicit failures rather than silent ones.
    if (!adapter) throw new Error(`Aucun adaptateur inscrit pour le CLI « ${kind} ».`)
    return adapter
  }

  /** Tolerant URL-parameter lookup for client-provided names. */
  find(kind: string): AgentAdapter | null {
    if (isAcpAgent(kind)) return this.added.adapter(kind)
    return this.adapters.get(kind as AgentKind) ?? null
  }

  /** All registered adapters including configuration-disabled CLIs, whose state must still display, then the added agents that can start. */
  all(): AgentAdapter[] {
    return [...this.adapters.values(), ...this.added.enabled()]
  }
}

export function createAgentRegistry(config: Config, stores: { opencode?: OpencodeStores } = {}, added?: AddedAgents): AgentRegistry {
  const adapters: AgentAdapter[] = [
    new ClaudeAdapter(config),
    new CodexAdapter(config),
    new OpencodeAdapter(config, stores.opencode),
    new GrokAdapter(config),
    new AntigravityAdapter(config),
    new CopilotAdapter(config),
  ]
  // A CLI that changed under Sillage (its own updater, a newer system copy taking over) must not
  // keep serving what the previous version listed: new models come with CLI releases.
  for (const adapter of adapters) adapter.cli.onChange(() => adapter.invalidateCatalogs?.())
  return new AgentRegistry(adapters, added)
}
