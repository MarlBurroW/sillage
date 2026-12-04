/**
 * The machine's own CLI sign-ins, the ones every conversation without an additional account uses,
 * renewed from Sillage for the CLIs whose login runs without a terminal: a device code shown on
 * screen, confirmed by the user in their own browser, with the CLI writing its credentials in its
 * usual home. Claude has its own flow (`claude-accounts.ts`, a pasted code). Antigravity signs in
 * through a browser redirect to the server's loopback and OpenCode per provider, so neither has
 * one here.
 *
 * Instance-wide, so administrators only.
 */

export const HOST_LOGIN_AGENTS = ['codex', 'grok', 'copilot'] as const
export type HostLoginAgent = (typeof HOST_LOGIN_AGENTS)[number]

export function isHostLoginAgent(value: string): value is HostLoginAgent {
  return (HOST_LOGIN_AGENTS as readonly string[]).includes(value)
}

/** Device-code progress, the same shape as the account logins of these CLIs. */
export interface DeviceLoginStatusDto {
  state: 'idle' | 'pending' | 'done' | 'failed'
  verificationUrl: string | null
  userCode: string | null
  error: string | null
}

export interface HostLoginDto {
  agent: HostLoginAgent
  /**
   * What the CLI's home holds: `connected` with a stored sign-in, `disconnected` without, `env`
   * when a token variable given to the server takes precedence (Copilot), `unavailable` when the
   * CLI could not be asked. A stored sign-in may still be refused upstream: none of these CLIs
   * reports an expiry date without trying it.
   */
  state: 'connected' | 'disconnected' | 'env' | 'unavailable'
  /** Email or login the CLI reports, when it does without a network call. */
  identity: string | null
  login: DeviceLoginStatusDto
}

/** Error code of a turn refused for the host sign-in of `agent`, which the thread offers to renew. */
export function hostAuthFailureCode(agent: HostLoginAgent | 'claude'): string {
  return `${agent}_host_auth_failed`
}

/** The agent whose host sign-in a turn error code names, if any. */
export function hostAuthFailureAgent(code: string): HostLoginAgent | 'claude' | null {
  const match = /^(claude|codex|grok|copilot)_host_auth_failed$/.exec(code)
  return match ? (match[1] as HostLoginAgent | 'claude') : null
}
