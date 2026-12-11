import type { CorrectTextBody, SpokenLanguage, TranscriptionDto } from '@sillage/protocol'
import { api, ApiRequestError } from './api'
import { translate, translateError } from './i18n'
import { encodeWav } from './voice/audio-math'

/**
 * Recorded speech as text, through the Sillage server: this module never accesses an API key, which
 * stays among the instance's secrets. Words written as they are said come from `voice/live-ear.ts`.
 */

/**
 * A recording as it was said. Sent directly with `fetch`, like attachments: let the browser build
 * the multipart `content-type` header with its boundary.
 */
export async function transcribe(samples: Float32Array, language: SpokenLanguage, projectId?: string): Promise<string> {
  const body = new FormData()
  if (projectId) body.append('projectId', projectId)
  // Named rather than detected: alone, a short word passes for any language.
  body.append('language', language)
  // File last: @fastify/multipart reads only preceding fields.
  body.append('file', encodeWav(samples), 'speech.wav')

  const response = await fetch('/api/stt/transcribe', {
    method: 'POST',
    credentials: 'same-origin',
    body,
  })

  const text = await response.text()
  const parsed: unknown = text ? JSON.parse(text) : null

  if (!response.ok) {
    const payload = parsed as {
      error?: { code: string; message: string; params?: Record<string, string | number> }
    } | null
    const error = payload?.error
    throw new ApiRequestError(
      response.status,
      error?.code ?? 'stt_failed',
      error
        ? translateError(error.code, error.message, error.params)
        : translate('error.http', { status: response.status }),
    )
  }
  return (parsed as TranscriptionDto).text
}

/** A dictated text with its technical terms and punctuation set right by the instance's chat model. */
export async function correctText(body: CorrectTextBody): Promise<string> {
  return (await api.post<TranscriptionDto>('/api/stt/correct', body)).text
}
