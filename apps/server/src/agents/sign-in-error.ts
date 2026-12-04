/**
 * A CLI refused to open a session for want of a usable sign-in. Thrown from a runner's start, it
 * reaches the thread through the failed send with its own `code` instead of `send_failed`, so the
 * thread can offer the fix (`<agent>_host_auth_failed`: sign the host CLI in again).
 */
export class AgentSignInError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'AgentSignInError'
  }
}
