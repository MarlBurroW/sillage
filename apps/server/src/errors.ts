export type ErrorParams = Record<string, string | number>

/**
 * An error shaped as `{ code, params?, message }`, thrown by services, agent requests and routes
 * alike. It lives outside `http/` because most of its throwers are not routes: before it, sixty
 * services imported the HTTP layer only to say what went wrong.
 *
 * The interface translates `code`; the English `message` is a readable fallback for logs and
 * external API callers, and what an agent reads. The server never needs the user's language,
 * including over WebSocket, which carries no language preference.
 *
 * `params` supplies interpolated values. Without it, client translations could not name files or
 * agents and would have to fall back to vague wording. The `{param}` placeholders of the message
 * are filled from it here, once for all its readers: the thread, the logs, agents and API callers
 * read it as is. A word in braces that names no param is text and stays as written.
 *
 * `status` is the HTTP status a route answers with (`http/errors.ts`), 400 when absent: the
 * services that throw were written against HTTP statuses and still choose them, through the
 * helpers below. A refusal meant for an agent names none.
 */
export class DomainError extends Error {
  readonly code: string
  readonly params?: ErrorParams
  readonly status?: number

  constructor(code: string, message: string, { params, status }: { params?: ErrorParams; status?: number } = {}) {
    super(params ? message.replace(/\{(\w+)\}/g, (whole, name: string) => String(params[name] ?? whole)) : message)
    this.name = 'DomainError'
    this.code = code
    this.params = params
    this.status = status
  }
}

/**
 * A request refused for a reason the caller can correct, worded for the agent that reads it
 * verbatim. Agent requests settle it as an error without logging a failure; each service names its
 * own subclass (`DecisionRefusal`, `TagRefusal`…) so its tests can tell them apart.
 */
export class Refusal extends DomainError {
  constructor(message: string) {
    super('request_refused', message)
  }
}

export const badRequest = (code: string, message: string, params?: ErrorParams) =>
  new DomainError(code, message, { params, status: 400 })
export const unauthorized = () => new DomainError('unauthorized', 'Authentication required.', { status: 401 })

/**
 * `code` is mandatory for these two errors for a reason.
 *
 * They previously shared one code across 12 and 11 distinct situations, from
 * owner-only project deletion to missing worktrees. Code-based translation
 * would flatten them into a generic sentence less informative than the hardcoded
 * French being replaced.
 */
export const forbidden = (code: string, message: string, params?: ErrorParams) =>
  new DomainError(code, message, { params, status: 403 })
export const notFound = (code: string, message: string, params?: ErrorParams) =>
  new DomainError(code, message, { params, status: 404 })
export const conflict = (code: string, message: string, params?: ErrorParams) =>
  new DomainError(code, message, { params, status: 409 })
