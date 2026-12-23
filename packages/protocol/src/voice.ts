import { z } from 'zod'

/**
 * Talking to Sillage: dictation in the composer, and voice mode, where sessions answer aloud.
 *
 * Two jobs: listening, which writes down what one says in either, and speaking, which reads
 * replies. Providers can offer either or both. Live transcription, streamed speech and voice
 * parameters have no common format worth having. Any other server may still take a job if it speaks
 * OpenAI's format (`custom`), without what a provider adds.
 *
 * Providers retire models: check the ids against their deprecation pages when touching this list.
 */
export const VOICE_PROVIDER_IDS = [
  'elevenlabs', 'mistral', 'google', 'groq', 'edge', 'deepgram', 'cartesia', 'xai', 'openai', 'parakeet', 'whisper', 'piper', 'kokoro',
] as const
export type VoiceProviderId = (typeof VOICE_PROVIDER_IDS)[number]

export const VOICE_JOBS = ['listening', 'speaking'] as const
export type VoiceJob = (typeof VOICE_JOBS)[number]

/** Parameters of a voice. Sent only once moved: until then the voice keeps its own settings. */
export const VOICE_TUNINGS = {
  stability: { min: 0, max: 1, step: 0.05, default: 0.5 },
  similarity: { min: 0, max: 1, step: 0.05, default: 0.75 },
  style: { min: 0, max: 1, step: 0.05, default: 0 },
  /** Only for voices trained for the model in use: see `VoiceDto.fineTuned`. */
  cloneStrength: { min: 0, max: 1, step: 0.05, default: 0 },
  expressiveness: { min: 1, max: 5, step: 0.5, default: 2 },
} as const
export type VoiceTuning = keyof typeof VOICE_TUNINGS

export interface VoiceModel {
  id: string
  name: string
}

export interface SpeechModel extends VoiceModel {
  /** What its voices can be tuned with, in display order. */
  tuning: VoiceTuning[]
  /** It follows a few words on how to speak: « calm and warm ». */
  tone?: true
  /** Its requests are counted by the day, and few: passages waiting for their turn are read together. */
  rationed?: true
}

export interface VoiceProvider {
  name: string
  baseUrl: string
  /** Recognise only the original providers when importing old dictation settings. */
  host?: string
  /** Page where an API key is created. */
  keyUrl: string | null
  /** Self-hosted service, with an editable address. */
  local?: true
  /** Installed and run by Sillage, on the server's machine. */
  builtIn?: true
  /** Chat model correcting a dictated text; null where the provider has none. */
  cleanupModel: string | null
  listening: {
    /** Writes words as they are said. */
    live?: VoiceModel
    /** Takes a whole recording: it catches up on what the live connection lost. */
    recorded: VoiceModel
  } | null
  /** Models that speak, the recommended one first. */
  speaking: SpeechModel[]
}

export const VOICE_PROVIDERS: Record<VoiceProviderId, VoiceProvider> = {
  elevenlabs: {
    name: 'ElevenLabs',
    baseUrl: 'https://api.elevenlabs.io/v1',
    host: '.elevenlabs.io',
    keyUrl: 'https://elevenlabs.io/app/developers/api-keys',
    cleanupModel: null,
    listening: {
      live: { id: 'scribe_v3_live', name: 'Scribe v3 Live' },
      recorded: { id: 'scribe_v3', name: 'Scribe v3' },
    },
    speaking: [
      { id: 'eleven_v4_turbo', name: 'Eleven v4 Turbo', tuning: ['stability', 'similarity', 'cloneStrength'] },
      { id: 'eleven_v4', name: 'Eleven v4', tuning: ['stability', 'similarity', 'cloneStrength'] },
      { id: 'eleven_flash_v2_5', name: 'Flash v2.5', tuning: ['stability', 'similarity'] },
      { id: 'eleven_multilingual_v2', name: 'Multilingual v2', tuning: ['stability', 'similarity', 'style'] },
    ],
  },
  mistral: {
    name: 'Mistral',
    baseUrl: 'https://api.mistral.ai/v1',
    host: '.mistral.ai',
    keyUrl: 'https://console.mistral.ai/api-keys',
    cleanupModel: 'mistral-small-latest',
    listening: {
      live: { id: 'voxtral-mini-transcribe-realtime-3', name: 'Voxtral Realtime 3' },
      recorded: { id: 'voxtral-mini-transcribe-3', name: 'Voxtral Mini Transcribe 3' },
    },
    speaking: [{ id: 'voxtral-mini-tts-3-0', name: 'Voxtral TTS 3', tuning: ['expressiveness'] }],
  },
  google: {
    name: 'Google',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    // The Gemini API alone: Google Cloud's speech services have other hosts, keys and formats.
    host: 'generativelanguage.googleapis.com',
    keyUrl: 'https://aistudio.google.com/apikey',
    cleanupModel: 'gemini-3.5-flash-lite',
    listening: {
      live: { id: 'gemini-transcribe-live-1', name: 'Gemini Transcribe Live 1' },
      recorded: { id: 'gemini-transcribe-1', name: 'Gemini Transcribe 1' },
    },
    speaking: [
      { id: 'gemini-3.8-flash-lite-tts', name: 'Gemini 3.8 Flash-Lite TTS', tuning: [], tone: true, rationed: true },
      { id: 'gemini-3.8-flash-tts', name: 'Gemini 3.8 Flash TTS', tuning: [], tone: true, rationed: true },
    ],
  },
  groq: {
    name: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    keyUrl: 'https://console.groq.com/keys',
    cleanupModel: null,
    listening: { recorded: { id: 'whisper-large-v3-turbo', name: 'Whisper Large v3 Turbo' } },
    speaking: [],
  },
  edge: {
    name: 'Edge TTS',
    baseUrl: 'https://speech.platform.bing.com',
    keyUrl: null,
    cleanupModel: null,
    listening: null,
    speaking: [{ id: 'edge-neural', name: 'Microsoft Neural', tuning: [] }],
  },
  deepgram: {
    name: 'Deepgram',
    baseUrl: 'https://api.deepgram.com/v1',
    keyUrl: 'https://console.deepgram.com/',
    cleanupModel: null,
    listening: { live: { id: 'nova-3', name: 'Nova-3' }, recorded: { id: 'nova-3', name: 'Nova-3' } },
    speaking: [{ id: 'aura-2', name: 'Aura-2', tuning: [] }],
  },
  cartesia: {
    name: 'Cartesia',
    baseUrl: 'https://api.cartesia.ai',
    keyUrl: 'https://play.cartesia.ai/keys',
    cleanupModel: null,
    listening: { live: { id: 'ink-preview', name: 'Ink Preview' }, recorded: { id: 'ink-whisper', name: 'Ink Whisper' } },
    speaking: [{ id: 'sonic-3.6', name: 'Sonic 3.6', tuning: [] }],
  },
  xai: {
    name: 'xAI',
    baseUrl: 'https://api.x.ai/v1',
    keyUrl: 'https://console.x.ai/team/default/api-keys',
    cleanupModel: null,
    listening: {
      live: { id: 'grok-voice-transcribe-2.0', name: 'Grok Voice Transcribe 2.0' },
      recorded: { id: 'grok-voice-transcribe-2.0', name: 'Grok Voice Transcribe 2.0' },
    },
    speaking: [{ id: 'grok-voice', name: 'Grok Voice', tuning: [] }],
  },
  openai: {
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    keyUrl: 'https://platform.openai.com/api-keys',
    cleanupModel: null,
    listening: { live: { id: 'gpt-live-transcribe', name: 'GPT Live Transcribe' }, recorded: { id: 'gpt-transcribe', name: 'GPT Transcribe' } },
    speaking: [],
  },
  parakeet: {
    name: 'Parakeet',
    // Never called: it runs beside the server (`voice/parakeet/service.ts`).
    baseUrl: 'http://127.0.0.1',
    keyUrl: null,
    builtIn: true,
    cleanupModel: null,
    listening: { recorded: { id: 'parakeet-tdt-0.6b-v3', name: 'Parakeet v3' } },
    speaking: [],
  },
  whisper: {
    name: 'whisper.cpp',
    baseUrl: 'http://127.0.0.1:8080',
    keyUrl: null,
    local: true,
    cleanupModel: null,
    listening: { recorded: { id: 'whisper', name: 'Whisper' } },
    speaking: [],
  },
  piper: {
    name: 'Piper',
    baseUrl: 'http://127.0.0.1:5000',
    keyUrl: null,
    local: true,
    cleanupModel: null,
    listening: null,
    speaking: [{ id: 'piper', name: 'Piper', tuning: [] }],
  },
  kokoro: {
    name: 'Kokoro',
    baseUrl: 'http://127.0.0.1:8880/v1',
    keyUrl: null,
    local: true,
    cleanupModel: null,
    listening: null,
    speaking: [{ id: 'kokoro', name: 'Kokoro', tuning: [] }],
  },
}

/** A missing feature is different from one the connected key was refused. */
export function offersVoiceJob(id: VoiceProviderId, job: VoiceJob): boolean {
  const provider = VOICE_PROVIDERS[id]
  return job === 'listening' ? provider.listening !== null : provider.speaking.length > 0
}

/** Only legacy dictation addresses qualify. Other configurations keep their own model and API format. */
export function voiceProviderOf(baseUrl: string): VoiceProviderId | undefined {
  // No `URL` in this package: it is typed for neither the browser nor Node.
  const [, hostname, path] = /^https?:\/\/([^/:?#]+)(.*)$/.exec(baseUrl.trim().toLowerCase()) ?? []
  return hostname && !/\/openai\/*$/.test(path!) ? VOICE_PROVIDER_IDS.find((id) => {
    const host = VOICE_PROVIDERS[id].host
    return host && (host.startsWith('.') ? hostname.endsWith(host) : hostname === host)
  }) : undefined
}

// --- Instance settings ------------------------------------------------------------------

const baseUrlSchema = z
  .string()
  .trim()
  .max(500)
  .regex(/^https?:\/\//, 'Base URL must start with http:// or https://.')
  .transform((value) => value.replace(/\/+$/, ''))
const modelSchema = z.string().trim().min(1).max(200)

/** A job given to one of the connected providers. */
const providerJobSchema = z.object({
  provider: z.enum(VOICE_PROVIDER_IDS),
  /** Null follows the recommended model, whichever it becomes: providers retire theirs. */
  model: modelSchema.nullable(),
})

/** A job given to a server speaking OpenAI's format: Groq, OpenAI, Whisper or Kokoro at home. */
const customJobSchema = z.object({
  provider: z.literal('custom'),
  baseUrl: baseUrlSchema,
  model: modelSchema,
  /** Name of a stored secret; empty for a server that asks for none. */
  secret: z.string().trim().max(200).default(''),
  /** Listening: chat model of the same server correcting a dictated text; empty for none. */
  cleanupModel: z.string().trim().max(200).default(''),
  /** Speaking: default voice, where the server lists none. */
  voice: z.string().trim().max(200).default(''),
})

export const voiceJobSchema = z.discriminatedUnion('provider', [providerJobSchema, customJobSchema])
export type VoiceJobSettings = z.infer<typeof voiceJobSchema>
export type CustomVoiceJob = z.infer<typeof customJobSchema>

const connectionSchema = z.object({
  baseUrl: baseUrlSchema,
  /** Empty for keyless providers. */
  secret: z.string().trim().max(200),
  /** Jobs the key was refused for when it was tried: one may be limited to a part of its provider. */
  lacks: z.array(z.enum(VOICE_JOBS)).default([]).catch([]),
})

const connection = connectionSchema.nullable().default(null).catch(null)
const connections = Object.fromEntries(VOICE_PROVIDER_IDS.map((id) => [id, connection])) as Record<VoiceProviderId, typeof connection>

export const voiceSettingsSchema = z.object({
  providers: z.object(connections),
  /** Null lets Sillage pick among what is connected; see `resolveVoiceJob`. */
  listening: voiceJobSchema.nullable().default(null).catch(null),
  speaking: voiceJobSchema.nullable().default(null).catch(null),
  /** Correct dictated text with a chat model. Null follows the provider that listens, when it has one. */
  cleanup: z.boolean().nullable().default(null).catch(null),
})
/** Instance-wide, like every provider and its bill: administrators write it. */
export type VoiceSettings = z.infer<typeof voiceSettingsSchema>

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  providers: voiceSettingsSchema.shape.providers.parse({}),
  listening: null,
  speaking: null,
  cleanup: null,
}

/** Where a job is done, ready to call once its secret is resolved. */
export interface VoiceTarget {
  provider: VoiceProviderId | 'custom'
  baseUrl: string
  model: string
  secret: string
  /** Speaking on a `custom` server only. */
  voice: string
}

/**
 * Who does a job: the provider chosen for it, else any connected one, so a single key is all it
 * takes. A `custom` server does what it was given, and is never assumed to do more.
 */
export function resolveVoiceJob(voice: VoiceSettings, job: VoiceJob): VoiceTarget | null {
  const own = voice[job]
  if (own?.provider === 'custom') {
    const { provider, baseUrl, model, secret } = own
    return { provider, baseUrl, model, secret, voice: job === 'speaking' ? own.voice : '' }
  }
  const able = connectedProviders(voice, job)
  const provider = able.find((id) => id === own?.provider) ?? able[0]
  if (!provider) return null
  const { baseUrl, secret } = voice.providers[provider]!
  const model = (own?.provider === provider ? own.model : null) ?? recommendedModel(provider, job)
  return { provider, baseUrl, secret, model, voice: '' }
}

/** Whether the instance can both listen and speak: until then, voice is on but does nothing. */
export function voiceReady(voice: VoiceSettings): boolean {
  return resolveVoiceJob(voice, 'listening') !== null && resolveVoiceJob(voice, 'speaking') !== null
}

/** Listening has but one of its own for recordings, as for live words: there is nothing to choose. */
export function recommendedModel(provider: VoiceProviderId, job: VoiceJob): string {
  const { listening, speaking } = VOICE_PROVIDERS[provider]
  const model = job === 'listening' ? listening?.recorded : speaking[0]
  if (!model) throw new Error(`${provider} does not offer ${job}`)
  return model.id
}

/** Connected providers, optionally limited to a job they can do with the current credentials. */
export function connectedProviders(voice: VoiceSettings, job?: VoiceJob): VoiceProviderId[] {
  return VOICE_PROVIDER_IDS.filter((id) => voice.providers[id] && (!job || (offersVoiceJob(id, job) && !voice.providers[id].lacks.includes(job))))
}

/**
 * The chat model correcting dictated text, null for none. The provider that listens corrects unless
 * told not to; another connected one only when asked, since it adds its delay to every dictation.
 */
export function resolveCleanup(voice: VoiceSettings): VoiceTarget | null {
  if (voice.cleanup === false) return null
  const { listening } = voice
  if (listening?.provider === 'custom' && listening.cleanupModel) {
    return { provider: 'custom', baseUrl: listening.baseUrl, model: listening.cleanupModel, secret: listening.secret, voice: '' }
  }
  const own = resolveVoiceJob(voice, 'listening')?.provider
  const provider = own && own !== 'custom' && VOICE_PROVIDERS[own].cleanupModel ? own : voice.cleanup === true ? cleanupProvider(voice) : undefined
  if (!provider) return null
  const { baseUrl, secret } = voice.providers[provider]!
  return { provider, baseUrl, secret, model: VOICE_PROVIDERS[provider].cleanupModel!, voice: '' }
}

/** A connected provider able to correct text, whoever transcribes it. */
export function cleanupProvider(voice: VoiceSettings): VoiceProviderId | undefined {
  return connectedProviders(voice).find((id) => VOICE_PROVIDERS[id].cleanupModel !== null)
}

/** The model writing words as they are said; null on a server that only takes recordings. */
export function liveModel(provider: VoiceTarget['provider']): VoiceModel | null {
  return provider === 'custom' ? null : VOICE_PROVIDERS[provider].listening?.live ?? null
}

/** What is known of the model reading replies; nothing for a server of one's own. */
export function speechModel({ provider, model }: VoiceTarget): SpeechModel | undefined {
  return provider === 'custom' ? undefined : VOICE_PROVIDERS[provider].speaking.find(({ id }) => id === model)
}

/** Every stored secret voice relies on, so none is deleted unawares. */
export function voiceSecrets(voice: VoiceSettings): string[] {
  const jobs = VOICE_JOBS.map((job) => voice[job]).filter((choice) => choice?.provider === 'custom')
  return [...connectedProviders(voice).map((id) => voice.providers[id]!.secret), ...jobs.map((choice) => choice.secret)].filter(Boolean)
}

/** Dictation as instances set it before voice had settings of its own: one address, one key, one model. */
export function voiceSettingsFromDictation(legacy: { baseUrl: string; model: string; secret: string; cleanupModel: string }): VoiceSettings {
  const { baseUrl, model, secret, cleanupModel } = legacy
  if (!baseUrl || !model || !secret) return DEFAULT_VOICE_SETTINGS
  const provider = voiceProviderOf(baseUrl)
  if (!provider) return { ...DEFAULT_VOICE_SETTINGS, listening: { provider: 'custom', baseUrl, model, secret, cleanupModel, voice: '' } }
  return {
    ...DEFAULT_VOICE_SETTINGS,
    providers: { ...DEFAULT_VOICE_SETTINGS.providers, [provider]: { baseUrl, secret, lacks: [] } },
    // Its model was for recordings: the provider now writes as one speaks, with another.
    listening: { provider, model: null },
    cleanup: VOICE_PROVIDERS[provider].cleanupModel && !cleanupModel ? false : null,
  }
}

/** Parakeet on this instance's machine, which Sillage downloads and runs itself. */
export interface ParakeetStatusDto {
  state: 'absent' | 'installing' | 'ready'
  /** Why this machine cannot run it: no engine is built for it, or it lacks memory. */
  unsupported: 'platform' | 'memory' | null
  /** Bytes here so far, out of `total`. All there while installing, it is being tried. */
  received: number
  total: number
  /** Why the last installation failed. */
  error: { code: string; message: string; params?: Record<string, string | number> } | null
}

/** `takes` as when connecting a provider, once it works. */
export const installParakeetBodySchema = z.object({
  takes: z.array(z.enum(VOICE_JOBS)).default([]),
})

/** Connects a provider: its key is tried before it is stored. */
export const connectVoiceProviderBodySchema = z.object({
  apiKey: z.string().trim().max(1000).default(''),
  baseUrl: baseUrlSchema.optional(),
  /** Jobs it takes from whoever does them. Those nobody does come to it anyway. */
  takes: z.array(z.enum(VOICE_JOBS)).default([]),
})

/** Who does each job, among connected providers. Absent keys stay as they are. */
export const updateVoiceSettingsSchema = z.object({
  listening: providerJobSchema.nullable().optional(),
  speaking: providerJobSchema.nullable().optional(),
  cleanup: z.boolean().optional(),
})
export type UpdateVoiceSettings = z.infer<typeof updateVoiceSettingsSchema>

/** Gives a job to a server of one's own: tried first, stored once it answered. */
export const voiceServerBodySchema = z.object({
  baseUrl: baseUrlSchema,
  model: modelSchema,
  /** Absent keeps the stored key; empty for a server that asks for none. */
  apiKey: z.string().trim().max(1000).optional(),
  cleanupModel: z.string().trim().max(200).default(''),
  voice: z.string().trim().max(200).default(''),
})
export type VoiceServerBody = z.input<typeof voiceServerBodySchema>

// --- Account preferences ----------------------------------------------------------------

/**
 * Languages one may speak to Sillage. Apart from the interface's: someone may read English menus
 * and think aloud in French. Each needs the few sentences and words voice mode has of its own
 * (`lib/voice/phrases.ts` in the web app); every provider knows many more.
 */
export const SPOKEN_LANGUAGES = ['en', 'fr', 'de', 'es', 'it', 'nl', 'pt'] as const
export const spokenLanguageSchema = z.enum(SPOKEN_LANGUAGES)
export type SpokenLanguage = z.infer<typeof spokenLanguageSchema>

/** How long a silence ends the person's turn when only silence tells. */
export const VOICE_PAUSES = { short: 900, normal: 1_500, long: 2_800 } as const
export type VoicePause = keyof typeof VOICE_PAUSES

/**
 * The same once the model following the words says whether the sentence sounds finished: less
 * waiting after a complete one, more in the middle of another.
 */
const LIVE_PAUSES: Record<VoicePause, { finished: number; unfinished: number }> = {
  short: { finished: 350, unfinished: 1_200 },
  normal: { finished: 550, unfinished: 2_200 },
  long: { finished: 1_200, unfinished: 4_000 },
}

/** Silence to wait for, given how likely the turn is over (0 to 1). */
export function livePause(pause: VoicePause, finished: number): number {
  const { finished: shortest, unfinished: longest } = LIVE_PAUSES[pause]
  // Measured on Scribe v3 Live: complete sentences settle above 0.7, cut ones stay under 0.3.
  const sure = Math.min(1, Math.max(0, (finished - 0.3) / 0.4))
  return Math.round(longest + (shortest - longest) * sure)
}

export const MIN_VOICE_SPEED = 0.8
export const MAX_VOICE_SPEED = 1.6

const tuningSchema = z.record(z.string().max(40), z.number().finite().min(0).max(10))

/** Longest indication on how to speak: past a few words, voices read it less well. */
export const MAX_VOICE_TONE = 200
const toneSchema = z.string().trim().max(MAX_VOICE_TONE)

export const voicePrefsSchema = z.object({
  /** Null speaks the interface's language. */
  language: spokenLanguageSchema.nullable().default(null).catch(null),
  /** Chosen voice by provider: an id means nothing to another one. Absent follows the spoken language. */
  voices: z.record(z.string().max(40), z.string().max(200)).default({}).catch({}),
  /** Moved parameters by speech model: each reads them its own way. */
  tuning: z.record(z.string().max(200), tuningSchema).default({}).catch({}),
  /** How the voice should speak, in a few words, by provider: for models that take it. */
  tones: z.record(z.string().max(40), toneSchema).default({}).catch({}),
  speed: z.number().min(MIN_VOICE_SPEED).max(MAX_VOICE_SPEED).default(1).catch(1),
  pause: z.enum(['short', 'normal', 'long']).default('normal').catch('normal'),
  /** Speaking over the agent silences it. Off for loudspeakers the microphone hears. */
  interrupt: z.boolean().default(true).catch(true),
  /** Short cues for what the screen shows: message sent, still working, your turn. */
  cues: z.boolean().default(true).catch(true),
})
/** Personal, like the radio: the language one speaks, which voice one likes and how fast, on every device. */
export type VoicePrefs = z.infer<typeof voicePrefsSchema>

export const DEFAULT_VOICE_PREFS: VoicePrefs = { language: null, voices: {}, tuning: {}, tones: {}, speed: 1, pause: 'normal', interrupt: true, cues: true }

// --- Voices and speech ------------------------------------------------------------------

/** A voice the provider offers. */
export interface VoiceDto {
  id: string
  name: string
  /** What the provider says of it: « Warm, confident ». */
  description: string | null
  /** The language it was made from, when known. */
  language: string | null
  /** Every language it is made for, its own included; empty when the provider does not say. */
  languages: string[]
  accent: string | null
  gender: 'female' | 'male' | null
  /** Cloned or designed by the account's owner, rather than picked from the provider's. */
  own: boolean
  /** Models it was trained for, beyond imitating a short recording. */
  fineTuned: string[]
  /** The provider has a recording of it: hearing it costs nothing. */
  sample: boolean
}

export interface VoicesDto {
  voices: VoiceDto[]
  /** The one used when the account chose none, for the language asked. */
  defaultId: string | null
}

/** Longest passage one request may speak: a few sentences, never a whole document. */
export const MAX_SPEECH_CHARS = 1_000

export const speechBodySchema = z.object({
  text: z.string().trim().min(1).max(MAX_SPEECH_CHARS),
  voice: z.string().max(200).nullable().default(null),
  language: spokenLanguageSchema.default('en'),
  tuning: tuningSchema.default({}),
  tone: toneSchema.default(''),
  /** End of what was just said, so the voice carries on rather than starts again. */
  previous: z.string().max(MAX_SPEECH_CHARS).default(''),
})
export type SpeechBody = z.input<typeof speechBodySchema>

// --- Live listening ---------------------------------------------------------------------

/**
 * `GET /api/voice/listen` (WebSocket), for voice mode and dictation alike. Binary frames carry the
 * microphone, 16-bit mono at 16 kHz. Turns are numbered by the browser, which alone decides when
 * one begins and ends: the server relays what the provider hears and how finished it sounds.
 */
export const LISTEN_RATE = 16_000

export const listenClientMessageSchema = z.discriminatedUnion('t', [
  /** Sound that follows belongs to this turn. */
  z.object({ t: z.literal('turn'), turn: z.number().int().min(1) }),
  /** The person is done: write down what is left, and answer with `final`. */
  z.object({ t: z.literal('commit'), turn: z.number().int().min(1) }),
  /** It was noise: nothing of this turn is wanted. */
  z.object({ t: z.literal('drop'), turn: z.number().int().min(1) }),
])
export type ListenClientMessage = z.infer<typeof listenClientMessageSchema>

export type ListenServerMessage =
  /** Words heard so far, all of them; `finished` is how likely the turn is over, 0 to 1, or null when the provider does not say. */
  | { t: 'partial'; turn: number; text: string; finished: number | null }
  | { t: 'final'; turn: number; text: string }
  /** This turn is lost here; the browser has its sound and sends it the ordinary way. */
  | { t: 'failed'; turn: number; code: string }

// --- Dictation --------------------------------------------------------------------------

/** `POST /api/stt/correct`: a dictated text, once it is all written. Answered like a transcription. */
export const correctTextBodySchema = z.object({
  text: z.string().trim().min(1).max(50_000),
  language: spokenLanguageSchema.default('en'),
  projectId: z.string().max(200).optional(),
})
export type CorrectTextBody = z.input<typeof correctTextBodySchema>
