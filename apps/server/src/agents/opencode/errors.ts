import type { EventOf } from '@sillage/opencode-bindings'
import type { SillageEvent } from '@sillage/protocol'

type ErrorEvent = Extract<SillageEvent, { type: 'error' }>

export type SessionError = NonNullable<EventOf<'session.error'>['properties']['error']>

/** Interrupted turns are not failures, though opencode reports errors. */
export function isAbort(error: SessionError): boolean {
  return error.name === 'MessageAbortedError'
}

/**
 * Codes already translated by web. Other errors get snake_case names (ContextOverflowError →
 * context_overflow); unspecified failures remain turn_failed so they display.
 */
const RENAMED: Record<string, string> = {
  ProviderAuthError: 'provider_unauthorized',
  APIError: 'api_error',
  UnknownError: 'turn_failed',
}

/**
 * OpenCode 2 names failures `provider.<kind>` (`to-session-error.ts`, read at 2.6.3). Kinds
 * without a counterpart keep the generic title: the banner shows OpenCode's own message anyway.
 */
const PROVIDER_CODES: Record<string, string> = {
  auth: 'provider_unauthorized',
  'rate-limit': 'rate_limit_exceeded',
  'content-filter': 'misalignment_policy_violation',
  'invalid-request': 'bad_request',
  internal: 'internal_server_error',
  transport: 'http_connection_failed',
}

/**
 * Refusals that last until a quota resets, unlike `provider.rate-limit` which OpenCode retries.
 * 2.5.1 reports the Claude plan limit this way, with the time left in `retryAfterMs`.
 * `go-active` (2.6.0) is not one of them: Go's free limit refuses a free model while the workspace
 * already pays for Go, so waiting changes nothing and the fix is picking a Go model.
 */
const USAGE_LIMITS = new Set([
  'quota', 'free-limit', 'go-limit', 'budget-limit', 'model-budget-limit', 'chatgpt-limit', 'chatgpt-workspace-limit',
])

const PROVIDER = 'provider.'

/** Whether an OpenCode 2 error says the account ran out of quota. */
export function isUsageLimit(type: string): boolean {
  return type.startsWith(PROVIDER) && USAGE_LIMITS.has(type.slice(PROVIDER.length))
}

export function opencodeErrorCode(name: string): string {
  const renamed = RENAMED[name]
  if (renamed) return renamed
  if (isUsageLimit(name)) return 'usage_limit_exceeded'
  if (name === 'unknown') return 'turn_failed'
  if (name.startsWith(PROVIDER)) return PROVIDER_CODES[name.slice(PROVIDER.length)] ?? 'turn_failed'
  const code = name
    .replace(/Error$/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()
  return code || 'turn_failed'
}

/** Turn-failure error event. Always recoverable: session survives turn, next message starts another. */
export function describeSessionError(error: SessionError): ErrorEvent {
  const data = error.data as { message?: unknown } | undefined
  return {
    type: 'error',
    code: opencodeErrorCode(error.name),
    message: typeof data?.message === 'string' && data.message ? data.message : error.name,
    recoverable: true,
  }
}
