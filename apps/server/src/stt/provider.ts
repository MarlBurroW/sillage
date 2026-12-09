import { HttpError } from '../http/errors.js'

/** Minimal OpenAI-compatible API client, the common dialect of Groq, Mistral, OpenAI and self-hosted Whisper. ElevenLabs is the one exception, recognized by its address: its own transcription route and key header, and no chat models. No SDK: two endpoints suffice, and per-provider SDKs would defeat the shared format's purpose. */
export interface SttProvider {
  /** No trailing slash, for example `https://api.mistral.ai/v1`. */
  baseUrl: string
  model: string
  apiKey: string
}

interface AudioPayload {
  content: Buffer
  filename: string
  mimeType: string
}

/** `POST /audio/transcriptions` with vocabulary bias in `prompt`: Whisper interprets it as preceding transcript text and adapts its lexicon. */
export interface TranscriptionHints {
  /** Vocabulary bias interpreted by Whisper as preceding transcript text. */
  prompt?: string
  /** Forced ISO 639-1 language. Automatic detection is unreliable on short utterances: isolated 'test' can return German or Cyrillic. */
  language?: string
}

export async function transcribe(
  provider: SttProvider,
  audio: AudioPayload,
  hints: TranscriptionHints,
): Promise<string> {
  try {
    return await requestTranscription(provider, audio, hints)
  } catch (err) {
    // Some providers reject `prompt` or `language`: retry once without them rather
    // than break dictation over optional refinements.
    const hinted = hints.prompt || hints.language
    if (hinted && err instanceof HttpError && err.code === 'stt_provider_error') {
      return requestTranscription(provider, audio, {})
    }
    throw err
  }
}

async function requestTranscription(
  provider: SttProvider,
  audio: AudioPayload,
  hints: TranscriptionHints,
): Promise<string> {
  if (isElevenLabs(provider)) return requestElevenLabs(provider, audio, hints)

  const body = new FormData()
  body.append('model', provider.model)
  body.append('file', new Blob([audio.content], { type: audio.mimeType }), audio.filename)
  if (hints.prompt) body.append('prompt', hints.prompt)
  if (hints.language) {
    // OpenAI's gpt-transcribe replaced the single field with a list and refuses the old one.
    body.append(provider.model.startsWith('gpt-transcribe') ? 'languages[]' : 'language', hints.language)
  }

  const payload = await call(provider, '/audio/transcriptions', {
    body,
    timeoutMs: 120_000,
  })
  return transcriptOf(payload)
}

function transcriptOf(payload: unknown): string {
  const text = (payload as { text?: unknown }).text
  if (typeof text !== 'string') throw providerError('no transcript in the response')
  return text
}

/** Any of its regional hosts (`api.us.elevenlabs.io`, data residency). */
function isElevenLabs(provider: SttProvider): boolean {
  return URL.canParse(provider.baseUrl) && new URL(provider.baseUrl).hostname.endsWith('.elevenlabs.io')
}

/** `POST /speech-to-text`. No vocabulary bias: `keyterms` costs extra and takes terms, not the sentence `prompt` holds. */
async function requestElevenLabs(
  provider: SttProvider,
  audio: AudioPayload,
  hints: TranscriptionHints,
): Promise<string> {
  const body = new FormData()
  body.append('model_id', provider.model)
  body.append('file', new Blob([audio.content], { type: audio.mimeType }), audio.filename)
  // A prompt wants neither « (laughter) » nor hesitations, and no cleanup model follows to drop them.
  body.append('tag_audio_events', 'false')
  // Scribe v1 refuses it.
  if (!provider.model.startsWith('scribe_v1')) body.append('no_verbatim', 'true')
  if (hints.language) body.append('language_code', hints.language)
  return transcriptOf(await call(provider, '/speech-to-text', { body, timeoutMs: 120_000 }))
}

/** `POST /chat/completions` for lexicon generation and cleanup. */
export async function complete(
  provider: SttProvider,
  system: string,
  user: string,
): Promise<string> {
  try {
    return await requestCompletion(provider, system, user, 0.2)
  } catch (err) {
    // Reasoning models may refuse any temperature but their own.
    if (err instanceof HttpError && err.code === 'stt_provider_error') {
      return requestCompletion(provider, system, user)
    }
    throw err
  }
}

async function requestCompletion(
  provider: SttProvider,
  system: string,
  user: string,
  temperature?: number,
): Promise<string> {
  const payload = await call(provider, '/chat/completions', {
    body: JSON.stringify({
      model: provider.model,
      temperature,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
    contentType: 'application/json',
    timeoutMs: 30_000,
  })
  const content = (payload as { choices?: { message?: { content?: unknown } }[] }).choices?.[0]
    ?.message?.content
  if (typeof content !== 'string') throw providerError('no completion in the response')
  return content
}

/** Its own code: a mistyped key is the usual failure, and the raw provider body says it badly. */
export function keyRejected(): HttpError {
  return new HttpError(502, 'stt_key_rejected', 'The provider refused this API key.')
}

/** Always include `detail` because translated error codes interpolate it. */
function providerError(detail: string): HttpError {
  return new HttpError(502, 'stt_provider_error', 'The provider refused the request: {detail}', {
    detail,
  })
}

async function call(
  provider: SttProvider,
  path: string,
  options: { body: FormData | string; contentType?: string; timeoutMs: number },
): Promise<unknown> {
  const response = await fetch(`${provider.baseUrl}${path}`, {
    method: 'POST',
    headers: {
      ...(isElevenLabs(provider)
        ? { 'xi-api-key': provider.apiKey }
        : { authorization: `Bearer ${provider.apiKey}` }),
      ...(options.contentType ? { 'content-type': options.contentType } : {}),
    },
    body: options.body,
    signal: AbortSignal.timeout(options.timeoutMs),
  }).catch((err: unknown) => {
    throw new HttpError(502, 'stt_provider_unreachable', 'Could not reach {baseUrl}: {reason}.', {
      baseUrl: provider.baseUrl,
      reason: err instanceof Error ? (err.cause instanceof Error ? err.cause.message : err.message) : String(err),
    })
  })

  const text = await response.text()
  // ElevenLabs answers 400 to a malformed key, and 401 to a valid one without credit or without the
  // Speech to Text permission: there the provider's own words help, not « check your key ».
  if (
    !response.ok &&
    (text.includes('invalid_api_key') ||
      (response.status === 401 && !/missing_permissions|quota_exceeded/.test(text)))
  ) {
    throw keyRejected()
  }
  if (!response.ok) {
    // Provider error bodies are the only diagnostic clue (incorrect
    // model, revoked key, quota): return it truncated rather than replace it.
    throw providerError(`${response.status} ${text.slice(0, 300) || response.statusText}`)
  }
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw providerError('unreadable JSON in the response')
  }
}
