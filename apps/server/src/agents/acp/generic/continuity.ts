import { AcpRpcError } from '../client.js'
import { agentErrorText } from './redact.js'

/** How agents say that they no longer have a session when they do not say it by the code: kimi and pi-acp, gemini, then glm-acp-agent and deepagents. */
const UNKNOWN_SESSION_WORDS = /\bunknown session(?: ?id)?\b|\binvalid session identifier\b|\bsession not found\b/i

/** Whether the agent answered that it does not know the session it was asked to reopen. */
export function isUnknownSession(error: unknown): boolean {
  return error instanceof AcpRpcError && (error.code === -32002 || UNKNOWN_SESSION_WORDS.test(agentErrorText(error, (words) => words)))
}
