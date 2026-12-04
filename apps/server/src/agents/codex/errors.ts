import type { CodexErrorInfo, TurnError } from '@sillage/codex-bindings/v2'
import { hostAuthFailureCode, type SillageEvent } from '@sillage/protocol'

type ErrorEvent = Extract<SillageEvent, { type: 'error' }>

/**
 * Sillage turn-failure code from codexErrorInfo. CLI failures use camelCase, sometimes object
 * variants carrying HTTP status. Logs require stable strings for web translation:
 * usageLimitExceeded becomes usage_limit_exceeded; object variants use their key. Unspecified
 * failures remain turn_failed so errors still display.
 */
export function codexErrorCode(info: CodexErrorInfo | null): string {
  if (info === null || info === 'other') return 'turn_failed'
  const name = typeof info === 'string' ? info : Object.keys(info)[0]
  if (!name) return 'turn_failed'
  const code = name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
  return RENAMED[code] ?? code
}

/**
 * Codes otherwise confused with Sillage HTTP errors: the web translates unauthorized as login
 * required, unrelated to rejected OpenAI accounts.
 */
const RENAMED: Record<string, string> = {
  unauthorized: 'provider_unauthorized',
}

/**
 * Codex's words for a sign-in it cannot use (0.172.0): its refresh failures all end "sign in
 * again", and a missing or refused token comes back as a 401 from the Responses API.
 */
const AUTH_FAILURE = /sign in again|log in again|401 Unauthorized|Missing bearer/i

function refusedSignIn(error: TurnError): boolean {
  const info = error.codexErrorInfo
  if (info === 'unauthorized') return true
  if (info && typeof info === 'object') {
    const variant = Object.values(info)[0] as { httpStatusCode?: number | null } | undefined
    if (variant?.httpStatusCode === 401) return true
  }
  return AUTH_FAILURE.test(`${error.message}\n${error.additionalDetails ?? ''}`)
}

/**
 * Turn-failure error event. `hostLogin`: the process ran on the CLI's own sign-in, not an extra
 * account's home. Always recoverable because threads survive turns and the next message
 * starts another. Exhausted quota and overloaded servers warrant explaining silence rather than
 * closing conversations.
 */
export function describeTurnError(error: TurnError, hostLogin = false): ErrorEvent {
  const message = error.additionalDetails
    ? `${error.message}\n${error.additionalDetails}`
    : error.message
  return {
    type: 'error',
    // On the host sign-in the thread offers to renew it (`codex_host_auth_failed`); an extra
    // account keeps the generic code, its fix being in its own settings row.
    code: hostLogin && refusedSignIn(error) ? hostAuthFailureCode('codex') : codexErrorCode(error.codexErrorInfo),
    message,
    recoverable: true,
  }
}
