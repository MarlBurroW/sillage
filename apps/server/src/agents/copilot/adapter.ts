import { AGENT_CAPABILITIES, CLI_DEFAULT, compareCliVersions, type AgentCapabilities, type AgentConfig, type AgentModelsDto, type AgentUsage, type ProjectCommandsDto } from '@sillage/protocol'
import { join } from 'node:path'
import { z } from 'zod'
import type { Config } from '../../config.js'
import { describeEdit } from '../acp/content.js'
import { CliBinary, probeVersion } from '../cli-binary.js'
import { ForkError, type AgentAdapter, type DescribeEditArgs, type NativeSessionSource } from '../registry.js'
import type { AgentRunner, RunnerContext } from '../types.js'
import { CopilotCatalog } from './catalog.js'
import { COPILOT_ISOLATION_ENV, copilotProcessEnv } from './launch.js'
import { CopilotRunner } from './runner.js'
import { listCopilotSessions } from './sessions.js'
import { copilotUsage, readObservedQuotas, saveObservedQuotas, type ObservedQuota } from './usage.js'

/**
 * First release with `_session/steering` (see docs/COPILOT.md, 1.0.125). An older one answers
 * "Method not found" and announces nothing at `initialize`, so its runner cannot steer: a message
 * sent during a turn could only wait in the queue.
 */
const STEERING_RELEASE = '1.0.125'
const UNSTEERABLE: AgentCapabilities = { ...AGENT_CAPABILITIES.copilot, steer: false }

export class CopilotAdapter implements AgentAdapter {
  readonly kind = 'copilot' as const
  readonly label = 'GitHub Copilot CLI'
  /**
   * Steering by release. An unreadable version keeps the table's row: the runner still checks what
   * `initialize` announces, and a steer it cannot make is refused rather than lost.
   */
  capabilities(version: string | null): AgentCapabilities {
    const older = version !== null && (compareCliVersions(version, STEERING_RELEASE) ?? 0) < 0
    return older ? UNSTEERABLE : AGENT_CAPABILITIES.copilot
  }

  /**
   * ACP v1 from `copilot --acp`, probed on 1.0.116. Event `raw` is the incoming `session/update`,
   * the `github.com/copilot/sessionEvent` notification an event was read from, or the
   * `session/prompt` response for a turn's end; a closed tool keeps `{update, diffs}`.
   */
  readonly rawFormat = 'copilot-acp@v1'
  readonly binary: string
  readonly cli: CliBinary
  private readonly catalog: CopilotCatalog
  private readonly stateDir: string
  /** Quota as the last model call reported it, per `COPILOT_HOME` (empty for the machine's sign-in); see `usage.ts`. */
  private readonly observed: Map<string, ObservedQuota>
  private readonly observedFile: string

  constructor(config: Config) {
    this.binary = config.agents.copilot.binary
    // Without the sessions' isolation, the binary reports the newest build left in its package
    // cache rather than the installed one it runs under `COPILOT_AUTO_UPDATE=false`: Settings
    // showed the target as installed while sessions ran an older release (1.0.120 over 1.0.116).
    this.cli = new CliBinary(this.kind, this.label, this.binary, config.agents.copilot.enabled, config.paths.agents,
      (binary) => probeVersion(binary, copilotProcessEnv(COPILOT_ISOLATION_ENV)))
    this.stateDir = config.paths.copilot
    this.catalog = new CopilotCatalog(() => this.cli.executable(), join(this.stateDir, 'catalog'))
    this.observedFile = join(this.stateDir, 'quota.json')
    this.observed = readObservedQuotas(this.observedFile)
  }

  invalidateCatalogs(): void { this.catalog.invalidate() }

  createRunner(ctx: RunnerContext): AgentRunner {
    return new CopilotRunner(ctx, {
      stateDir: this.stateDir,
      onQuota: (quota, credits, home) => {
        this.observed.set(home, { quota, credits, at: Date.now() })
        try { saveObservedQuotas(this.observedFile, this.observed) } catch { /* Kept in memory: only a restart would lose it. */ }
      },
    })
  }

  forkCut(): never { throw new ForkError('GitHub Copilot uses a portable history fork.') }
  async fork(): Promise<string> { throw new ForkError('GitHub Copilot has no native fork RPC. Use the portable history fork.') }

  /** `home` is an extra account's `COPILOT_HOME`; see CopilotAccountHomes. */
  async models(home?: string, force = false): Promise<AgentModelsDto> {
    return (await this.catalog.list(force, home)).models
  }

  async commands(_cwd: string, force: boolean, home?: string): Promise<ProjectCommandsDto> {
    const listing = await this.catalog.list(force, home)
    return { commands: listing.commands, fetchedAt: listing.fetchedAt }
  }

  /**
   * Copilot's ACP exposes no quota call in 1.0.116, and `/usage` reports the session only: the
   * gauge is what the last turn reported, kept across restarts, and nothing (rather than a
   * failure) before any turn.
   */
  async usage(): Promise<AgentUsage> {
    return copilotUsage(this.observed.get('') ?? null)
  }

  /** `home` is the account's `COPILOT_HOME`: its gauge is what its own last turn reported. */
  async usageForAccount(_accountId: string, home: string): Promise<AgentUsage> {
    return copilotUsage(this.observed.get(home) ?? null)
  }

  /** The catalog decides; if unreachable, keep the sentinel so Copilot applies its own default. */
  async resolveDefaults(config: AgentConfig): Promise<AgentConfig> {
    if (config.agent !== 'copilot') return config
    if (config.model !== CLI_DEFAULT && config.reasoningEffort !== CLI_DEFAULT) return config
    const listing = await this.catalog.list().catch(() => null)
    if (!listing) return config
    const model = config.model || listing.models.models.find((entry) => entry.isDefault)?.value || ''
    const effort = config.reasoningEffort || listing.models.models.find((entry) => entry.value === model)?.defaultEffort || ''
    return { ...config, model, reasoningEffort: effort }
  }

  describeEdit({ log, conversationId, toolCallId, cwd, path }: DescribeEditArgs) {
    return describeEdit(log.rawOfTool(conversationId, toolCallId).completed, cwd, path)
  }

  /**
   * Sessions started in a terminal belong to the machine's Copilot login, which every account of
   * the instance shares: the listing reads no account's `COPILOT_HOME`.
   */
  readonly nativeSessions: NativeSessionSource = {
    sessionId: z.string().uuid(),
    perAccount: false,
    list: async (workspace) => (await listCopilotSessions(await this.cli.executable(), workspace)).sessions,
  }
}
