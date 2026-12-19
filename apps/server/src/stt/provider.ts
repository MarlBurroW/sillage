import { DomainError } from '../errors.js'
import { providerError, requestJson, type VoiceClient } from '../voice/client.js'
import { askGemini, googleLocale } from '../voice/google.js'

const TRANSCRIPTION_TIMEOUT_MS = 120_000
const COMPLETION_TIMEOUT_MS = 30_000

interface AudioPayload {
  content: Buffer
  filename: string
  mimeType: string
}

/** What helps a provider spell a project's words. Each takes the form it understands. */
export interface TranscriptionHints {
  /** Natural sentences Whisper reads as preceding transcript text, adapting its lexicon to them. */
  prompt?: string
  /** Exact spellings, for providers that take a list. */
  terms?: string[]
  /** Forced ISO 639-1 language. Automatic detection is unreliable on short utterances: isolated 'test' can return German or Cyrillic. */
  language?: string
}

/** A recording sent whole, and its text. Words are written as they are said by `voice/listen.ts`. */
export async function transcribe(client: VoiceClient, audio: AudioPayload, hints: TranscriptionHints): Promise<string> {
  try {
    return await requestTranscription(client, audio, hints)
  } catch (err) {
    // Some providers reject a hint: retry once without them rather
    // than break dictation over optional refinements.
    const hinted = hints.prompt || hints.terms?.length || hints.language
    if (hinted && err instanceof DomainError && err.code === 'stt_provider_error') {
      return requestTranscription(client, audio, {})
    }
    throw err
  }
}

async function requestTranscription(client: VoiceClient, audio: AudioPayload, hints: TranscriptionHints): Promise<string> {
  if (client.provider === 'google') {
    return askGemini(client, {
      input: [{ type: 'audio', mime_type: audio.mimeType, data: audio.content.toString('base64') }],
      generation_config: {
        transcription_config: {
          // « smart » obeys what it hears: someone dictating « delete the last sentence » would lose one.
          mode: 'verbatim',
          ...(hints.language ? { language_codes: [googleLocale(hints.language)] } : {}),
          ...(hints.terms?.length ? { custom_vocabulary: hints.terms } : {}),
        },
      },
    }, TRANSCRIPTION_TIMEOUT_MS)
  }
  const file = new Blob([audio.content], { type: audio.mimeType })
  if (client.provider === 'deepgram') {
    const query = new URLSearchParams({ model: client.model, smart_format: 'true', language: hints.language ?? 'en' })
    const payload = await requestJson(client, `${client.baseUrl}/listen?${query}`, { body: file, timeoutMs: TRANSCRIPTION_TIMEOUT_MS }) as {
      results?: { channels?: { alternatives?: { transcript?: string }[] }[] }
    }
    const text = payload.results?.channels?.[0]?.alternatives?.[0]?.transcript
    if (typeof text !== 'string') throw providerError('no transcript in the response')
    return text
  }
  const elevenLabs = client.provider === 'elevenlabs'
  const body = new FormData()
  if (client.provider !== 'whisper') body.append(elevenLabs ? 'model_id' : 'model', client.model)

  if (elevenLabs) {
    // A prompt wants neither « (laughter) » nor hesitations, and no cleanup model follows to drop them.
    body.append('tag_audio_events', 'false')
    // Scribe v1 refuses it.
    if (!client.model.startsWith('scribe_v1')) body.append('no_verbatim', 'true')
    // No vocabulary bias: `keyterms` costs extra.
    if (hints.language) body.append('language_code', hints.language)
  } else if (client.provider === 'xai' || client.provider === 'cartesia') {
    if (hints.language) body.append('language', hints.language)
    if (client.provider === 'xai') for (const term of hints.terms ?? []) body.append('keyterm', term)
  } else {
    if (client.provider === 'mistral') for (const entry of contextBias(hints)) body.append('context_bias', entry)
    else if (hints.prompt) body.append('prompt', hints.prompt)
    // OpenAI's gpt-transcribe replaced the single field with a list and refuses the old one.
    if (hints.language) body.append(client.model.startsWith('gpt-transcribe') ? 'languages[]' : 'language', hints.language)
  }

  // xAI requires the file to come last.
  body.append('file', file, audio.filename)
  const path = elevenLabs ? '/speech-to-text'
    : client.provider === 'whisper' ? '/inference'
    : client.provider === 'xai' || client.provider === 'cartesia' ? '/stt'
    : '/audio/transcriptions'
  const { text } = await requestJson(client, `${client.baseUrl}${path}`, { body, timeoutMs: TRANSCRIPTION_TIMEOUT_MS }) as { text?: unknown }
  if (typeof text !== 'string') throw providerError('no transcript in the response')
  return text
}

/** Mistral's vocabulary: each term that must come out right as an entry of its own, then sentences for context. */
export function contextBias({ terms, prompt }: TranscriptionHints): string[] {
  return [...(terms ?? []), ...(prompt ? [prompt] : [])]
}

/** A chat model's answer, for lexicon generation and cleanup. */
export async function complete(client: VoiceClient, system: string, user: string): Promise<string> {
  if (client.provider === 'google') {
    return askGemini(client, { system_instruction: system, input: user, generation_config: { thinking_level: 'minimal' } }, COMPLETION_TIMEOUT_MS)
  }
  try {
    return await requestCompletion(client, system, user, 0.2)
  } catch (err) {
    // Reasoning models may refuse any temperature but their own.
    if (err instanceof DomainError && err.code === 'stt_provider_error') {
      return requestCompletion(client, system, user)
    }
    throw err
  }
}

async function requestCompletion(client: VoiceClient, system: string, user: string, temperature?: number): Promise<string> {
  const payload = await requestJson(client, `${client.baseUrl}/chat/completions`, {
    body: {
      model: client.model,
      temperature,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    },
    timeoutMs: COMPLETION_TIMEOUT_MS,
  })
  const content = (payload as { choices?: { message?: { content?: unknown } }[] }).choices?.[0]
    ?.message?.content
  if (typeof content !== 'string') throw providerError('no completion in the response')
  return content
}
