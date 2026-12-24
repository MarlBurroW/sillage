import type { AcpUseErrorCode } from '@sillage/protocol'
import { DomainError } from '../errors.js'

/** What a member reads, the same words as the web app's translations: no command, path or variable. */
const SENTENCES = {
  agent_not_found: 'This agent does not exist on this server.',
  agent_removed: '{agent} was removed from this server. Continue with another agent, or ask an administrator to add it back.',
  agent_disabled: '{agent} is turned off on this server.',
  agent_not_installed: '{agent} is not installed on this server.',
  agent_secret_missing: '{agent} is missing a setting. Ask an administrator.',
  acp_sign_in_required: '{agent} is not signed in. Ask an administrator.',
  acp_protocol_unsupported: '{agent} speaks a version of the protocol that Sillage does not support.',
  acp_start_failed: '{agent} could not start. Try again, or ask an administrator.',
} satisfies Partial<Record<AcpUseErrorCode, string>>

/**
 * An added agent cannot start. The API and the journal of the conversation give the same code and
 * sentence, which everyone who can read the conversation sees: the cause (path tried, secret missing,
 * the agent's own words) stays with the agent, for administrators (`AcpFailure`).
 */
export class AgentStartError extends DomainError {
  /** `agent` is its name, or its key when this server has no name for it. */
  constructor(code: keyof typeof SENTENCES, agent: string) {
    super(code, SENTENCES[code].replace('{agent}', () => agent), { params: { agent }, status: code === 'agent_not_found' ? 404 : 409 })
    this.name = 'AgentStartError'
  }
}
