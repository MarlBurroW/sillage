import { UNREADABLE_HEADER, type ApiError } from '@sillage/protocol'
import { translate, translateError, type MessageParams } from './i18n'

/**
 * API error as displayed in the UI. Translate at construction in this single location: every call
 * goes through `request`, so components displaying `err.message` need no i18n knowledge. Keep
 * `code` and `params` exposed for callers handling specific cases instead of displaying text.
 */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly params: MessageParams = {},
  ) {
    super(message)
    this.name = 'ApiRequestError'
  }
}

/** What the server answered to a request it refused, for the form that sent it. Anything else is no answer: it has its own words. */
export const refusalOf = (error: unknown): string | null => (error instanceof ApiRequestError ? error.message : null)

/**
 * The request may not have arrived, or what stands before a restarting server answered for it: the
 * same one can go again. A plain 500 comes from Sillage itself, which would fail the same way.
 */
export function outOfReach(error: unknown): boolean {
  return !(error instanceof ApiRequestError) || error.status > 500 || error.status === 408 || error.status === 429
}

/** Told when an answer says the session is over, whichever request asked. */
let sessionEnded: () => void = () => {}
export function onSessionEnded(listener: () => void): void {
  sessionEnded = listener
}

/**
 * What a browser says of a request that got no answer ("Failed to fetch", "Load failed") is in its
 * own words, in English. Still a TypeError, by which callers tell a lost network from a refusal.
 */
function inOurWords(error: unknown): never {
  throw error instanceof TypeError ? new TypeError(translate('error.unreachable'), { cause: error }) : error
}

/** Undefined for what is no JSON: a proxy answers with a page of its own, whose first « < » the parser would complain of to the reader. */
function parsed(text: string): unknown {
  try {
    return text.length > 0 ? JSON.parse(text) : null
  } catch {
    return undefined
  }
}

async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal, onHeaders?: (headers: Headers) => void): Promise<T> {
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  }).catch(inOurWords)

  if (response.status === 204) return undefined as T

  const text = await response.text().catch(inOurWords)
  signal?.throwIfAborted()
  const answer = parsed(text)

  if (!response.ok) {
    // The session's own routes answer 401 as a matter of course: a wrong password, a visitor.
    if (response.status === 401 && !path.startsWith('/api/auth/')) sessionEnded()
    const payload = answer as ApiError | null | undefined
    const error = payload?.error
    throw new ApiRequestError(
      response.status,
      error?.code ?? 'unknown',
      // Responses without usable bodies (proxy, disconnect) have neither code nor message: HTTP
      // status is the only accurate information available.
      error
        ? translateError(error.code, error.message, error.params)
        : translate('error.http', { status: response.status }),
      error?.params,
    )
  }

  // « Fine » and yet not ours: something on the way answered in Sillage's place.
  if (answer === undefined) throw new TypeError(translate('error.unreachable'))
  onHeaders?.(response.headers)
  return answer as T
}

export const api = {
  get: <T>(path: string, signal?: AbortSignal) => request<T>('GET', path, undefined, signal),
  /** A list that leaves out the rows a newer version saved: every answer gives their number to `leftOut`, zero included. */
  list: <T>(path: string, leftOut: (count: number) => void, signal?: AbortSignal) =>
    request<T[]>('GET', path, undefined, signal, (headers) => leftOut(Number(headers.get(UNREADABLE_HEADER) ?? 0))),
  post: <T>(path: string, body?: unknown, signal?: AbortSignal) => request<T>('POST', path, body, signal),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  // DELETE bodies carry entry paths instead of URL-encoding them, consistent with other panel operations.
  delete: <T>(path: string, body?: unknown) => request<T>('DELETE', path, body),
}
