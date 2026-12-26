import { z } from 'zod'
import {
  NO_CAPABILITIES,
  type AcpAgentKey,
  type AcpFailure,
  type AcpHandshake,
  type AcpOption,
  type AgentCapabilities,
  type AgentConfig,
  type AgentModelsDto,
  type AgentUsage,
  type EditDiffDto,
  type ProjectCommandsDto,
  type RestartResumeReason,
} from '@sillage/protocol'
import type { AcpResolvedLaunch } from '../../../acp-agents/service.js'
import { ghReceivesSillageToken } from '../../../git-credential/session-env.js'
import type { CliBinary } from '../../cli-binary.js'
import { ForkError, type AgentAdapter, type DescribeEditArgs, type NativeSessionSource } from '../../registry.js'
import type { AgentRunner, RunnerContext } from '../../types.js'
import { describeEdit } from '../content.js'
import type { GenericAcpBinary } from './binary.js'
import { launchEnv, resolveCommand } from './launch-env.js'
import { GenericAcpRunner } from './runner.js'
import { listAcpSessions } from './sessions.js'

/** How the start of a session went. */
export interface AcpStartReport {
  /** What the agent said of itself; null when it did not get that far. */
  answer: Pick<AcpHandshake, 'agent' | 'capabilities'> | null
  /** Why no session opened; null when one did. */
  failure: AcpFailure | null
}

/** What a session needs of the service that keeps the agent, for the definition it started with. */
export interface AcpAgentHost {
  /** Throws an `AgentStartError` when nothing can start. */
  resolveLaunch(): AcpResolvedLaunch
  recordStart(report: AcpStartReport): void
}

/** What holds for an added agent whether it can start or not: its conversations stay readable. */
export abstract class AcpJournalAdapter implements AgentAdapter {
  readonly binary = ''
  /**
   * ACP v1, whoever speaks it. Event `raw` is the incoming `session/update`, or the `session/prompt`
   * response for a turn's end; a closed tool keeps `{update, diffs}`.
   */
  readonly rawFormat = 'acp@v1'
  abstract readonly cli: CliBinary

  constructor(readonly kind: AcpAgentKey, readonly label: string) {}

  abstract capabilities(): AgentCapabilities
  abstract createRunner(ctx: RunnerContext): AgentRunner
  abstract models(): Promise<AgentModelsDto>
  abstract commands(): Promise<ProjectCommandsDto>
  abstract resolveDefaults(config: AgentConfig): Promise<AgentConfig>

  forkCut(): never { throw new ForkError(`${this.label} uses a portable history fork.`) }
  async fork(): Promise<string> { return this.forkCut() }

  /** ACP has no common way to read a quota. */
  async usage(): Promise<AgentUsage> {
    return { agent: this.kind, plan: null, limitsAvailable: false, windows: [], credits: null, fetchedAt: Date.now() }
  }

  describeEdit({ log, conversationId, toolCallId, cwd, path }: DescribeEditArgs): EditDiffDto {
    return describeEdit(log.rawOfTool(conversationId, toolCallId).completed, cwd, path)
  }
}

/** An agent an administrator added. Its lists are those of its last check: reading them starts nothing. */
export class AcpAdapter extends AcpJournalAdapter {
  constructor(
    kind: AcpAgentKey,
    label: string,
    readonly cli: GenericAcpBinary,
    private readonly handshake: AcpHandshake | null,
    readonly host: AcpAgentHost,
  ) {
    super(kind, label)
  }

  capabilities(): AgentCapabilities {
    const announced = this.handshake?.capabilities
    return {
      ...NO_CAPABILITIES,
      steer: announced?.steering ?? false,
      cliSessions: announced ? announced.list && announced.load : false,
      draftCommands: (this.handshake?.commands.length ?? 0) > 0,
    }
  }

  createRunner(ctx: RunnerContext): AgentRunner { return new GenericAcpRunner(ctx, this.label, this.host) }

  /** Only of an agent that lists its sessions and replays them: `session/resume` tells nothing of what was said. */
  get nativeSessions(): NativeSessionSource | undefined {
    if (!this.capabilities().cliSessions) return undefined
    return {
      // Each agent has its own: `20261225_1`, `session_<uuid>`, `1798107998470_kSGDs_cli`.
      sessionId: z.string().min(1),
      perAccount: false,
      list: async (workspace) => listAcpSessions(this.host.resolveLaunch(), this.label, workspace),
    }
  }

  /** Only when the administrator lets it, and as for the built-in CLIs when nothing else signs `gh` in. */
  ghReceivesToken(): boolean {
    try {
      const launch = this.host.resolveLaunch()
      return launch.githubToken && ghReceivesSillageToken(this.kind, launchEnv(launch).env)
    } catch { return false }
  }

  /** As its last start or check left it: asking starts nothing. */
  resumeHold(): RestartResumeReason | null {
    if (this.handshake?.outcome === 'sign_in') return 'agent_unavailable'
    try {
      const launch = this.host.resolveLaunch()
      resolveCommand(launch.command, launchEnv(launch).env)
    } catch { return 'agent_unavailable' }
    const announced = this.handshake?.capabilities
    return announced && !announced.resume && !announced.load ? 'conversation_resent' : null
  }

  private option(role: AcpOption['role']): AcpOption | undefined {
    return this.handshake?.options.find((option) => option.role === role)
  }

  async models(): Promise<AgentModelsDto> {
    const model = this.option('model')
    // An agent describes its current model only: the levels it gave stand for every row.
    const efforts = (this.option('effort')?.choices ?? []).map(({ value, name, description }) => ({ value, label: name, hint: description }))
    return {
      models: (model?.choices ?? []).map(({ value, name, description, group }) => ({
        value,
        displayName: name,
        description: description ?? '',
        hint: value,
        isDefault: value === model?.current,
        efforts,
        // None is put in place of "the agent's choice", which stays in the configuration.
        defaultEffort: null,
        supportsFastMode: false,
        ...(group === null ? {} : { group }),
      })),
      modes: (this.option('mode')?.choices ?? []).map(({ value, name, description }) => ({ mode: value, label: name, hint: description })),
      account: null,
      outputStyles: [],
      fastMode: null,
      agents: [],
      options: this.handshake?.options ?? [],
      fetchedAt: this.handshake?.at ?? 0,
    }
  }

  async commands(): Promise<ProjectCommandsDto> {
    return { commands: this.handshake?.commands ?? [], fetchedAt: this.handshake?.at ?? 0 }
  }

  /** `CLI_DEFAULT` stays: the agent decides, and what it chose is told by each session. */
  async resolveDefaults(config: AgentConfig): Promise<AgentConfig> {
    return config
  }
}
