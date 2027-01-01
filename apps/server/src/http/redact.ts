import type { FastifyRequest } from 'fastify'
import type { ZodIssue } from 'zod'

/**
 * Masks request input before it reaches the logs, which end up in journald or
 * `logs/sillage.log` and outlive the request.
 *
 * Matching on field names rather than on routes: a list of sensitive routes went
 * stale as soon as a new form took a secret (`/api/secrets`, `/api/auth/setup`
 * were missing from it). A false positive only hides a harmless value from a
 * debugging line; a false negative writes a password to disk.
 */
export const REDACTED = '[redacted]'

/**
 * Keys whose whole value is masked, children included: `env` and `headers` of
 * an MCP server, `secrets` of an install answer, `keys` of a push subscription.
 * `key` and `value` alone are the API key of a provider and the value of a secret.
 * `args`, `signInArgs` and `command`, where a whole command line may be pasted, may hold one that
 * nothing tells from an ordinary argument. `data` is what someone types in the terminal of a sign-in.
 */
const SENSITIVE_KEY =
  /pass(word|wd|phrase)|secret|token|api_?key|private_?key|credential|authori[sz]ation|cookie|^auth$|^(key|keys|value|values|env|headers|code|code_verifier|handle|command|args|signInArgs|data)$/i

/** Credentials recognisable by their prefix, wherever they sit (a free-text field). */
const SECRET_VALUE = /^(sillage_(?:pat|mcp|refresh)_[\w-]{20,}|sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|glpat-[\w-]{20,}|xox[abprs]-[\w-]{10,}|AKIA[A-Z0-9]{16}|Bearer\s+\S+)/

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY.test(key)
}

export function isSensitiveValue(value: string): boolean {
  return SECRET_VALUE.test(value)
}

/**
 * A body may weigh up to `bodyLimit` (2 MB: an export selection lists thousands of
 * keys, a prompt can be long). The log line keeps the start, enough to see the shape.
 */
const MAX_STRING = 200
const MAX_ITEMS = 20

/** Deep copy of `input` with sensitive values replaced and long values cut; the shape stays readable for debugging. */
export function redactSensitive(input: unknown, depth = 0): unknown {
  if (typeof input === 'string') {
    if (isSensitiveValue(input)) return REDACTED
    // The address a sign-in ended on, pasted back, holds its code. Cut first: anybody can send 2 MB of parameters.
    const shown = redactUrl(input.slice(0, MAX_STRING))
    return input.length > MAX_STRING ? `${shown}… [+${input.length - MAX_STRING} chars]` : shown
  }
  if (input === null || typeof input !== 'object') return input
  // A pathological nesting must not cost a stack.
  if (depth > 20) return REDACTED
  if (Array.isArray(input)) {
    const head = input.slice(0, MAX_ITEMS).map((item) => redactSensitive(item, depth + 1))
    return input.length > MAX_ITEMS ? [...head, `… [+${input.length - MAX_ITEMS} items]`] : head
  }
  if (Buffer.isBuffer(input)) return `[${input.length} bytes]`
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) {
    out[key] = isSensitiveKey(key) && value !== undefined && value !== null && value !== '' ? REDACTED : redactSensitive(value, depth + 1)
  }
  return out
}

/**
 * Zod issues, minus what echoes the input: `received` carries the rejected value
 * for enums and literals, and so does the message of `invalid_enum_value`. Under
 * a sensitive field (`env`, `secrets`), the names in the path were typed too: a
 * pasted `NAME=value` is one. The path and the code still say which field failed and why.
 */
export function redactIssues(issues: readonly ZodIssue[]): unknown[] {
  return issues.map((issue) => {
    const { path, code, message } = issue
    const field = path.findIndex((segment) => typeof segment === 'string' && isSensitiveKey(segment))
    const sensitive = field >= 0
    const shown = path.map((segment, index) => sensitive && index > field && typeof segment === 'string' ? REDACTED : segment)
    const echoes = code === 'invalid_enum_value' || code === 'invalid_literal' || code === 'custom'
    const kept: Record<string, unknown> = { path: shown, code, message: sensitive && echoes ? REDACTED : message }
    if (code === 'invalid_type') Object.assign(kept, { expected: issue.expected, received: issue.received })
    return kept
  })
}

/** A URL with the values of sensitive query parameters masked (the agent browser's `token`, an OAuth `code`). */
export function redactUrl(url: string): string {
  const mark = url.indexOf('?')
  if (mark < 0) return url
  const params = new URLSearchParams(url.slice(mark + 1))
  let changed = false
  for (const key of new Set(params.keys())) {
    if (!isSensitiveKey(key) && key !== 'state') continue
    params.set(key, REDACTED)
    changed = true
  }
  return changed ? `${url.slice(0, mark)}?${params.toString()}` : url
}

/**
 * Fastify's default `req` serializer with the query string masked: every
 * "incoming request" line carries the URL, so a token in the query would land
 * in the logs on each call, refused or not. Headers are not logged by default.
 */
export function serializeRequest(request: FastifyRequest) {
  return {
    method: request.method,
    url: redactUrl(request.url),
    version: [request.headers?.['accept-version']].flat()[0],
    host: request.host,
    remoteAddress: request.ip,
    remotePort: request.socket?.remotePort,
  }
}
