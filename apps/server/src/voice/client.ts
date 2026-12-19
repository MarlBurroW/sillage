import type { VoiceProviderId } from '@sillage/protocol'
import { DomainError } from '../errors.js'

/**
 * A voice provider ready to call. No SDK: each one is a handful of requests, and `custom` servers
 * share OpenAI's format, the common dialect of Groq, OpenAI and self-hosted Whisper or Kokoro.
 */
export interface VoiceClient {
  provider: VoiceProviderId | 'custom'
  /** No trailing slash, for example `https://api.mistral.ai/v1`. */
  baseUrl: string
  model: string
  /** Empty for a local server that asks for none. */
  apiKey: string
}

/** How a provider is told who calls, over HTTP and WebSocket alike. */
export function authHeaders({ provider, apiKey }: VoiceClient): Record<string, string> {
  if (!apiKey) return {}
  switch (provider) {
    case 'elevenlabs': return { 'xi-api-key': apiKey }
    case 'deepgram': return { authorization: `Token ${apiKey}` }
    case 'cartesia': return { authorization: `Bearer ${apiKey}`, 'cartesia-version': '2026-08-14' }
    case 'google': return { 'x-goog-api-key': apiKey }
    default: return { authorization: `Bearer ${apiKey}` }
  }
}

/** One authenticated request, with its failures told apart. Without a body it reads. */
export async function requestProvider(
  client: VoiceClient,
  url: string,
  options: { body?: FormData | object; timeoutMs: number; signal?: AbortSignal },
): Promise<Response> {
  const { body, timeoutMs, signal } = options
  const timeout = AbortSignal.timeout(timeoutMs)
  const json = body !== undefined && !(body instanceof FormData || body instanceof Blob)
  const response = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...authHeaders(client), ...(json ? { 'content-type': 'application/json' } : {}) },
    body: json ? JSON.stringify(body) : body as FormData | Blob | undefined,
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  }).catch((err: unknown) => {
    throw new DomainError('stt_provider_unreachable', 'Could not reach {baseUrl}: {reason}.', {
      status: 502,
      params: {
        baseUrl: client.baseUrl,
        reason: err instanceof Error ? (err.cause instanceof Error ? err.cause.message : err.message) : String(err),
      },
    })
  })

  if (response.ok) return response
  const text = await response.text()
  // Google answers 400 to a wrong key, and so does ElevenLabs to a malformed one; its 401 may also
  // mean a valid one without credit or a permission, where its own words help, not « check your key ».
  if (/invalid_api_key|API_KEY_INVALID/.test(text) || (response.status === 401 && !/missing_permissions|quota_exceeded/.test(text))) {
    throw keyRejected()
  }
  // Provider error bodies are the only diagnostic clue (incorrect model, empty quota): keep their
  // words, truncated, rather than replace them.
  const reason = reasonIn(text).slice(0, 300) || response.statusText
  throw response.status === 429 || text.includes('quota_exceeded') ? limitReached(reason) : providerError(`${response.status} ${reason}`)
}

export async function requestJson(...request: Parameters<typeof requestProvider>): Promise<unknown> {
  return parseJson(await (await requestProvider(...request)).text())
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw providerError('unreadable JSON in the response')
  }
}

/** Its own code: a mistyped key is the usual failure, and the raw provider body says it badly. */
export function keyRejected(): DomainError {
  return new DomainError('stt_key_rejected', 'The provider refused this API key.', { status: 502 })
}

/** The key is good: what it may ask for is used up, for a minute or a day. The provider's words say which, and what to do. */
export function limitReached(detail: string): DomainError {
  return new DomainError('stt_limit_reached', "The provider's limit is reached: {detail}", { status: 502, params: { detail } })
}

/** Always include `detail` because translated error codes interpolate it. */
export function providerError(detail: string): DomainError {
  return new DomainError('stt_provider_error', 'The provider refused the request: {detail}', { status: 502, params: { detail } })
}

/** The sentence a provider's error body holds, whichever envelope it uses; else the body as it is. */
function reasonIn(text: string): string {
  try {
    const body = JSON.parse(text) as unknown
    // Google wraps some of its errors in a list.
    const { error, detail, message, err_msg: reason } = (Array.isArray(body) ? body[0] : body) as Record<string, unknown>
    const inner = (value: unknown) => (value as { message?: unknown } | null | undefined)?.message
    return [inner(error), inner(detail), message, reason, detail, error].find((value): value is string => typeof value === 'string' && value !== '') ?? text
  } catch {
    return text
  }
}
