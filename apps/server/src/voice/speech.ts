import { VOICE_PROVIDERS, type SpokenLanguage, type VoiceDto } from '@sillage/protocol'
import { HttpError } from '../http/errors.js'
import { limitReached, parseJson, providerError, requestJson, requestProvider, type VoiceClient } from './client.js'
import { edgeAudio, edgeVoices } from './edge.js'
import { geminiRequest, googleLocale } from './google.js'
import { wavHeader } from './wav.js'

/** A passage, and everything that shapes how it is said. */
export interface Passage {
  text: string
  voice: string
  language: SpokenLanguage
  /** Voice parameters the account moved; the voice keeps its own settings for the others. */
  tuning: Record<string, number>
  /** How to say it, in a few words, for a model that takes them; empty otherwise. */
  tone: string
  /** End of what was just said, for a voice that carries on rather than starts again. */
  previous: string
  signal?: AbortSignal
}

/** The sound of a passage, sent on as the provider makes it. */
export interface Speech {
  /** MP3, or a WAV file whose header gives no size, being still written. */
  type: 'audio/mpeg' | 'audio/wav'
  sound: AsyncIterable<Uint8Array>
}

const SPEECH_TIMEOUT_MS = 60_000
/** What Gemini voices are made at. */
const GEMINI_RATE = 24_000
/** Longest context ElevenLabs takes: v4 models refuse more. */
const PREVIOUS_CHARS = 100

/** ElevenLabs' names for the parameters Sillage tunes. */
const ELEVENLABS_SETTINGS: Record<string, string> = {
  stability: 'stability',
  similarity: 'similarity_boost',
  style: 'style',
  cloneStrength: 'clone_strength',
}

/**
 * One passage, heard from its first words while the last ones are still being made. As MP3 wherever
 * the provider has it: every browser decodes it, and it is a sixth of plain samples' weight on a
 * phone's connection, for the same delay. Gemini only documents samples.
 *
 * Over HTTP rather than the providers' sockets: measured on ElevenLabs, a socket gains some 40 ms on
 * the first sound, and would have to be kept alive between sentences.
 */
export async function speak(client: VoiceClient, passage: Passage): Promise<Speech> {
  const { text, voice, language, tuning, tone, previous, signal } = passage
  const request = (url: string, body: object) => requestProvider(client, url, { body, timeoutMs: SPEECH_TIMEOUT_MS, signal })
  const post = (path: string, body: object) => request(`${client.baseUrl}${path}`, body)
  const mp3 = async (audio: AsyncGenerator<Uint8Array>): Promise<Speech> => ({ type: 'audio/mpeg', sound: await started(audio) })

  switch (client.provider) {
    case 'edge':
      return mp3(edgeAudio(voice, text, signal))
    case 'piper': {
      // Piper turns voice names into paths. Accept only the names it advertises.
      if (!(await catalog(client)).some(({ id }) => id === voice)) throw providerError('Piper: unknown voice')
      return { type: 'audio/wav', sound: await started(bytesOf(await post('/synthesize', { text, voice }))) }
    }
    case 'deepgram':
      return mp3(bytesOf(await post(`/speak?model=${encodeURIComponent(voice)}&encoding=mp3`, { text })))
    case 'cartesia':
      return mp3(bytesOf(await post('/tts/bytes', {
        model_id: client.model, transcript: text, language, voice: { mode: 'id', id: voice },
        output_format: { container: 'mp3', sample_rate: 44100, bit_rate: 128000 },
      })))
    case 'xai':
      return mp3(bytesOf(await post('/tts', { text, voice_id: voice, language: language === 'nl' ? 'auto' : language })))
    case 'elevenlabs': {
      const settings = Object.entries(tuning).flatMap(([name, value]) => ELEVENLABS_SETTINGS[name] ? [[ELEVENLABS_SETTINGS[name], value]] : [])
      const response = await post(`/text-to-speech/${encodeURIComponent(voice)}/stream?output_format=mp3_44100_64`, {
        text,
        model_id: client.model,
        language_code: language,
        ...(previous ? { previous_text: previous.slice(-PREVIOUS_CHARS) } : {}),
        ...(settings.length ? { voice_settings: Object.fromEntries(settings) as object } : {}),
        // Left to itself, Flash reads « 42 » and dates in English.
        ...(client.model.startsWith('eleven_flash') ? { apply_text_normalization: 'on' } : {}),
      })
      return mp3(bytesOf(response))
    }
    case 'mistral': {
      const { expressiveness } = tuning
      const response = await post('/audio/speech', {
        model: client.model,
        input: text,
        voice_id: voice,
        response_format: 'mp3',
        stream: true,
        ...(expressiveness === undefined ? {} : { expressiveness }),
      })
      return mp3(mistralAudio(response))
    }
    case 'google': {
      const { url, body } = geminiRequest(client, {
        input: [{ type: 'user_input', content: [{ type: 'text', text, ...(tone ? { annotations: [{ type: 'speech_metadata', style: tone }] } : {}) }] }],
        response_format: { type: 'audio', mime_type: 'audio/l16', sample_rate: GEMINI_RATE },
        generation_config: { speech_config: [{ voice, language: await localeFor(client, voice, language) }] },
        stream: true,
      })
      return { type: 'audio/wav', sound: await started(geminiAudio(await request(url, body))) }
    }
    default:
      return mp3(bytesOf(await post('/audio/speech', { model: client.model, input: text, voice, response_format: 'mp3' })))
  }
}

async function* bytesOf(response: Response): AsyncGenerator<Uint8Array> {
  if (response.body) yield* response.body as unknown as AsyncIterable<Uint8Array>
}

/** Base64 pieces of one MP3 file. */
async function* mistralAudio(response: Response): AsyncGenerator<Uint8Array> {
  for await (const { audio_data: audio } of serverSentEvents(response) as AsyncIterable<{ audio_data?: unknown }>) {
    if (typeof audio === 'string') yield Buffer.from(audio, 'base64')
  }
}

interface GeminiEvent {
  event_type?: string
  delta?: { type?: string; data?: string }
  error?: { code?: string; message?: string }
}

/** Base64 pieces of bare samples, behind the header that makes a file of them: browsers decode nothing else. */
async function* geminiAudio(response: Response): AsyncGenerator<Uint8Array> {
  let header: Buffer | null = wavHeader(GEMINI_RATE)
  for await (const { event_type: type, delta, error } of serverSentEvents(response) as AsyncIterable<GeminiEvent>) {
    if (type === 'error') throw (/limit|quota|too_many/.test(error?.code ?? '') ? limitReached : providerError)(error?.message ?? 'speech interrupted')
    if (type !== 'step.delta' || delta?.type !== 'audio' || !delta.data) continue
    const samples = Buffer.from(delta.data, 'base64')
    yield header ? Buffer.concat([header, samples]) : samples
    header = null
  }
}

/** The JSON each server-sent event carries. */
async function* serverSentEvents(response: Response): AsyncGenerator<unknown> {
  const decoder = new TextDecoder()
  let pending = ''
  for await (const chunk of bytesOf(response)) {
    pending += decoder.decode(chunk, { stream: true })
    const events = pending.split(/\r?\n\r?\n/)
    pending = events.pop()!
    for (const event of events) {
      const data = event.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5)).join('\n').trim()
      if (data && data !== '[DONE]') yield parseJson(data)
    }
  }
}

/** Waits for the first sound: until then a failure can still be told, after it only heard. */
async function started(audio: AsyncGenerator<Uint8Array>): Promise<AsyncIterable<Uint8Array>> {
  const first = await audio.next()
  if (first.done) throw providerError('no audio in the response')
  return (async function* () {
    try {
      yield first.value
      yield* audio
    } finally {
      // A connection check stops after the first chunk, before yield* can take ownership.
      await audio.return(undefined)
    }
  })()
}

// --- Voices -----------------------------------------------------------------------------

/** Voices change rarely; opening the panel twice must not ask the provider twice. */
const VOICES_TTL_MS = 10 * 60_000
/** Enough for any account: the rest of a library is searched at the provider's. */
const MAX_PAGES = 5

interface CatalogVoice extends VoiceDto {
  /** Its recordings by language; the empty key holds the one to use for any other. */
  samples: Record<string, string>
  /** How far its provider means it for a conversation, 0 to 1: the default voice is picked by it. */
  standing: number
  /** Region and all, where the provider gives one: « fr-CA ». */
  locale?: string
}

let cache: { key: string; at: number; voices: CatalogVoice[] } | null = null

/** The provider's voices. A server that lists none yields an empty list: its default voice is a setting. */
export async function listVoices(client: VoiceClient): Promise<VoiceDto[]> {
  return (await catalog(client, true)).map(({ samples: _, standing: __, locale: ___, ...voice }) => voice)
}

/**
 * The voice heard by someone who chose none: made in their language rather than merely able to speak
 * it, the provider's own before those its users share, and never a voice they cloned, which is often
 * their own.
 */
export async function defaultVoice(client: VoiceClient, language: string): Promise<string | undefined> {
  const voices = await catalog(client)
  const others = voices.filter((voice) => !voice.own)
  const rank = (voice: CatalogVoice) => (voice.language === language ? 4 : voice.languages.includes(language) ? 2 : 0) + voice.standing
  // The sort is stable: among equals, the provider's order.
  return (others.length > 0 ? others : voices).toSorted((a, b) => rank(b) - rank(a))[0]?.id
}

/** The language as this voice speaks it: someone who picked one from Québec wants that accent. */
async function localeFor(client: VoiceClient, id: string, language: SpokenLanguage): Promise<string> {
  const { locale } = (await catalog(client)).find((voice) => voice.id === id) ?? {}
  return locale && languageCode(locale) === language ? locale : googleLocale(language)
}

/** A recording of a voice, made by its provider: hearing it costs nothing. */
export async function voiceSample(client: VoiceClient, id: string, language: string): Promise<Response | null> {
  const samples = (await catalog(client)).find((voice) => voice.id === id)?.samples
  const url = samples?.[language] ?? samples?.['']
  if (!url) return null
  // Mistral's need the key; ElevenLabs' are public files on hosts that have no business with it.
  return requestProvider(client.provider === 'mistral' ? client : { ...client, apiKey: '' }, url, { timeoutMs: 15_000 })
}

/** An older list will do, renewed meanwhile, rather than keep a sentence waiting. `fresh` for someone choosing. */
async function catalog(client: VoiceClient, fresh = false): Promise<CatalogVoice[]> {
  const key = `${client.provider} ${client.baseUrl} ${client.apiKey}`
  const renew = async () => {
    const voices = await requestVoices(client)
    cache = { key, at: Date.now(), voices }
    return voices
  }
  if (cache?.key !== key) return renew()
  if (Date.now() - cache.at < VOICES_TTL_MS) return cache.voices
  if (fresh) return renew()
  cache.at = Date.now()
  renew().catch(() => {})
  return cache.voices
}

async function requestVoices(client: VoiceClient): Promise<CatalogVoice[]> {
  const root = new URL(client.baseUrl).origin
  switch (client.provider) {
    case 'edge':
      return (await edgeVoices()).map(({ ShortName: id, Locale: locale, Gender: gender }) => {
        const language = languageCode(locale)
        return {
          ...basicVoice(id, language), name: id.slice(locale.length + 1).replace(/Neural$/, ''),
          gender: genderOf(gender.toLowerCase()), accent: locale,
          standing: Number(language && locale === googleLocale(language)),
        }
      })
    case 'piper': {
      const voices = await requestJson(client, `${client.baseUrl}/voices`, { timeoutMs: 10_000 }) as Record<string, unknown>
      return Object.keys(voices).map((id) => basicVoice(id, languageCode(id)))
    }
    case 'deepgram': {
      const { tts } = await requestJson(client, `${client.baseUrl}/models`, { timeoutMs: 10_000 }) as { tts: DeepgramVoice[] }
      return tts.filter((voice) => voice.architecture === 'aura-2').map(({ canonical_name: id, metadata, languages }) => {
        const sample = metadata?.sample
        return {
          ...basicVoice(id, languageCode(languages[0])), name: metadata?.display_name || id,
          gender: genderOf(metadata?.tags?.includes('feminine') ? 'female' : metadata?.tags?.includes('masculine') ? 'male' : null),
          ...(sample ? { sample: true, samples: { '': sample } } : {}),
        }
      })
    }
    case 'xai': {
      const { voices } = await requestJson(client, `${client.baseUrl}/tts/voices`, { timeoutMs: 10_000 }) as { voices: { voice_id: string; name: string }[] }
      return voices.map(({ voice_id: id, name }) => ({ ...basicVoice(id), name, standing: Number(id === 'eve') }))
    }
    case 'cartesia':
      return cartesiaVoices(client)
    case 'elevenlabs':
      return (await pages<ElevenLabsVoice>(client, `${root}/v2/voices?page_size=100`, 'next_page_token')).map(fromElevenLabs)
    case 'mistral': {
      const voices = await pages<MistralVoice>(client, `${root}/v2/audio/voices?page_size=100`, 'page_token')
      // The previous generation's presets come one per emotion, and would bury the others.
      const older = (voice: MistralVoice) => Number(voice.type === 'preset' && !voice.slug?.startsWith('voice_'))
      return voices.sort((a, b) => older(a) - older(b)).map((voice) => fromMistral(voice, client.baseUrl))
    }
    case 'google': {
      const voices = (await pages<GoogleVoice>(client, `${client.baseUrl}/voices?page_size=1000`, 'page_token')).map(fromGoogle)
      // Its own order opens French on a lawyer from Montréal, and puts 10 before 2. In each language, those most likely to suit come first.
      const { compare } = new Intl.Collator('en', { numeric: true })
      return voices.sort((a, b) => compare(a.language ?? '', b.language ?? '') || b.standing - a.standing || compare(a.id, b.id))
    }
    default: {
      // Not part of OpenAI's format, but the self-hosted servers speaking it serve this list.
      const payload = await requestJson(client, `${client.baseUrl}/audio/voices`, { timeoutMs: 10_000 }).catch((err: unknown) => {
        // A refused key must be reported as such, not as a server without voices.
        if (err instanceof HttpError && err.code === 'stt_key_rejected') throw err
        return null
      }) as { voices?: unknown } | null
      const voices = Array.isArray(payload?.voices) ? payload.voices as unknown[] : []
      return voices.flatMap((voice) => {
        const id = typeof voice === 'string' ? voice : (voice as { id?: unknown } | null)?.id
        if (typeof id !== 'string') return []
        if (client.provider === 'kokoro') {
          // Kokoro names voices by language, gender and first name, e.g. ff_siwis.
          const languages: Record<string, string> = { a: 'en', b: 'en', e: 'es', f: 'fr', i: 'it', p: 'pt', j: 'ja', z: 'zh', h: 'hi' }
          const voice = basicVoice(id, languages[id.charAt(0)])
          voice.gender = genderOf(id[1] === 'f' ? 'female' : id[1] === 'm' ? 'male' : null)
          return [voice]
        }
        return [basicVoice(id)]
      })
    }
  }
}

function basicVoice(id: string, language: string | null = null): CatalogVoice {
  return { id, name: id, description: null, language, languages: language ? [language] : [], accent: null, gender: null, own: false, standing: 0, fineTuned: [], sample: false, samples: {} }
}

interface DeepgramVoice {
  canonical_name: string
  architecture: string
  languages: string[]
  metadata?: { display_name?: string; tags?: string[]; sample?: string }
}

interface CartesiaVoice {
  id: string
  name: string
  language: string
  is_owner: boolean
  gender?: string
  tagline?: string
}

async function cartesiaVoices(client: VoiceClient): Promise<CatalogVoice[]> {
  const voices: CatalogVoice[] = []
  let after = ''
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = `${client.baseUrl}/voices?limit=100${after ? `&starting_after=${encodeURIComponent(after)}` : ''}`
    const { data, has_more } = await requestJson(client, url, { timeoutMs: 10_000 }) as { data: CartesiaVoice[]; has_more: boolean }
    for (const voice of data) voices.push({
      ...basicVoice(voice.id, languageCode(voice.language)), name: voice.name, description: voice.tagline || null,
      gender: genderOf(voice.gender), own: voice.is_owner,
    })
    if (!has_more || !data.length) break
    after = data.at(-1)!.id
  }
  return voices
}

/** Every provider pages with an opaque `next_page_token`, sent back under their own name. */
async function pages<T>(client: VoiceClient, url: string, tokenParam: string): Promise<T[]> {
  const found: T[] = []
  let token: string | null | undefined
  for (let page = 0; page < MAX_PAGES && (page === 0 || token); page++) {
    const next = token ? `${url}&${tokenParam}=${encodeURIComponent(token)}` : url
    const payload = await requestJson(client, next, { timeoutMs: 10_000 }) as { voices?: T[]; data?: T[]; next_page_token?: string | null }
    found.push(...(payload.voices ?? payload.data ?? []))
    token = payload.next_page_token
  }
  return found
}

interface ElevenLabsVoice {
  voice_id: string
  name: string
  category?: string
  description?: string | null
  is_owner?: boolean
  labels?: Record<string, string | undefined> | null
  preview_url?: string | null
  verified_languages?: { language?: string; preview_url?: string | null }[] | null
  fine_tuning?: { state?: Record<string, string | undefined> | null } | null
}

function fromElevenLabs(voice: ElevenLabsVoice): CatalogVoice {
  // « Sarah - Mature, Reassuring, Confident »: a name, then what the list says under it.
  const [name, ...rest] = voice.name.split(' - ')
  const verified = voice.verified_languages ?? []
  const samples: Record<string, string> = voice.preview_url ? { '': voice.preview_url } : {}
  for (const { language, preview_url: url } of verified) {
    const code = languageCode(language)
    if (code && url) samples[code] ??= url
  }
  return {
    id: voice.voice_id,
    name: name!.trim(),
    description: voice.description?.trim() || rest.join(' - ') || null,
    language: languageCode(voice.labels?.language),
    languages: languageCodes([voice.labels?.language, ...verified.map((entry) => entry.language)]),
    accent: accentOf(voice.labels?.accent),
    gender: genderOf(voice.labels?.gender),
    own: voice.is_owner === true && voice.category !== 'premade',
    // Its own, before those its users share.
    standing: Number(voice.category === 'premade'),
    fineTuned: VOICE_PROVIDERS.elevenlabs.speaking.map(({ id }) => id).filter((id) => voice.fine_tuning?.state?.[id] === 'fine_tuned'),
    sample: Object.keys(samples).length > 0,
    samples,
  }
}

interface MistralVoice {
  id: string
  type?: string
  slug?: string | null
  name: string
  description?: string | null
  languages?: string[] | null
  gender?: string | null
}

function fromMistral(voice: MistralVoice, baseUrl: string): CatalogVoice {
  const languages = languageCodes(voice.languages ?? [])
  const id = voice.slug || voice.id
  return {
    id,
    name: voice.name,
    description: voice.description?.trim() || null,
    language: languages[0] ?? null,
    languages,
    accent: null,
    gender: genderOf(voice.gender),
    own: voice.type === 'custom',
    standing: Number(voice.type === 'preset'),
    fineTuned: [],
    sample: true,
    samples: { '': `${baseUrl}/audio/voices/${encodeURIComponent(voice.id)}/sample` },
  }
}

const LANGUAGE_NAMES = new Intl.DisplayNames('en', { type: 'language' })

interface GoogleVoice {
  id: string
  /** `prebuilt`, or how its owner made it. */
  type?: string
  display_name?: string
  description?: string
  language_code?: string
  /** « Paris French », or « German » alone. */
  accent?: string
  gender?: string
  /** « Companion & Peer / Digital Assistant (Sibling) », several parted by a bar. */
  persona?: string
  /** « Conversational / Edu », « Enterprise Agent », several parted by a bar. */
  context?: string
}

function fromGoogle(voice: GoogleVoice): CatalogVoice {
  const language = languageCode(voice.language_code)
  const name = voice.display_name?.trim() || voice.id
  // « Digital Assistant 5 » already says half of what it is.
  const persona = voice.persona?.replaceAll(` / ${name.replace(/ \d+$/, '')}`, '')
  const fromHome = language !== null && voice.language_code?.toLowerCase() === googleLocale(language).toLowerCase()
  const talksOnly = /^Conversational[^|]*$/.test(voice.context ?? '')
  return {
    id: voice.id,
    name,
    description: [persona, voice.context].filter(Boolean).join(' · ') || voice.description?.trim() || null,
    language,
    languages: language ? [language] : [],
    // The list already says which language.
    accent: accentOf(language ? voice.accent?.replace(LANGUAGE_NAMES.of(language) ?? '', '') : voice.accent),
    gender: genderOf(voice.gender),
    own: voice.type !== 'prebuilt',
    // Where it comes from is heard in every word, before what it was made for.
    standing: (fromHome ? 0.6 : 0) + (talksOnly ? 0.4 : 0),
    fineTuned: [],
    sample: false,
    samples: {},
    locale: voice.language_code,
  }
}

/** « en-south-african » as people say it; « standard » tells nothing. */
function accentOf(label: string | undefined): string | null {
  const accent = label?.replace(/^[a-z]{2}-/, '').replaceAll('-', ' ').trim()
  return accent && accent !== 'standard' ? accent : null
}

function genderOf(value: string | null | undefined): VoiceDto['gender'] {
  return value === 'female' || value === 'male' ? value : null
}

/** `fr-FR` and `fr_FR` down to the two letters the interface compares. */
function languageCode(language: string | null | undefined): string | null {
  const code = language?.toLowerCase().split(/[-_]/)[0]
  return code && /^[a-z]{2}$/.test(code) ? code : null
}

function languageCodes(languages: (string | null | undefined)[]): string[] {
  return [...new Set(languages.map(languageCode).filter((code) => code !== null))]
}
