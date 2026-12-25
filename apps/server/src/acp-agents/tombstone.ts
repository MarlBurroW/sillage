import { NO_CAPABILITIES, type AcpAgentKey, type AgentCapabilities, type RestartResumeReason } from '@sillage/protocol'
import { AcpJournalAdapter } from '../agents/acp/generic/adapter.js'
import { CliBinary } from '../agents/cli-binary.js'
import type { AgentStartError } from '../agents/start-error.js'

/** Disabled as a built-in CLI can be, but each use says what this agent became. */
class NoBinary extends CliBinary {
  constructor(kind: AcpAgentKey, label: string, private readonly refusal: () => AgentStartError) {
    super(kind, label, '', false, '')
  }

  override assertEnabled(): never { throw this.refusal() }
  override async status(): Promise<never> { throw this.refusal() }
}

/**
 * Stands for an added agent that starts nothing: removed, turned off, or unknown to this server. It
 * still reads what the agent wrote and says what it was. Everything that leads to a start is refused
 * with the same reason, `resolveDefaults` first: that is what stops a schedule, a benchmark, a handoff
 * or a token's default before anything is written.
 */
export class AcpTombstone extends AcpJournalAdapter {
  readonly cli: CliBinary

  constructor(kind: AcpAgentKey, label: string, private readonly refusal: () => AgentStartError) {
    super(kind, label)
    this.cli = new NoBinary(kind, label, refusal)
  }

  capabilities(): AgentCapabilities { return NO_CAPABILITIES }
  resumeHold(): RestartResumeReason { return 'agent_unavailable' }
  createRunner(): never { throw this.refusal() }
  async models(): Promise<never> { throw this.refusal() }
  async commands(): Promise<never> { throw this.refusal() }
  async resolveDefaults(): Promise<never> { throw this.refusal() }
  override async usage(): Promise<never> { throw this.refusal() }
}
