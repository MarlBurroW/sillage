import { Readable } from 'node:stream'
import multipart from '@fastify/multipart'
import websocket from '@fastify/websocket'
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'

/**
 * ElevenLabs, Mistral and Google on this machine, each in its own format, sockets included, beside a
 * server speaking OpenAI's. The code under test keeps calling the real addresses: `redirectVoiceProviders`
 * brings them here, in the process it is called in or, with `SILLAGE_FAKE_VOICE_URL` set, in any
 * server this file is preloaded into.
 *
 * Answers copied from ElevenLabs' own (10 Dec 2026), and from the documentation of Mistral and
 * Google, whose refusals of a wrong key and list of voices are its own.
 */
export interface VoiceProviders {
  url: string
  /** Everything asked, in order. */
  calls: VoiceCall[]
  /** What is heard next, one entry per sentence; an empty one is what a cough gives. */
  words: string[]
  /** The sound of a passage, piece by piece: a file, or the bare samples Google gives. */
  speech: (text: string, format: 'mp3' | 'samples') => Iterable<Uint8Array> | AsyncIterable<Uint8Array>
  /** Requests answered « 400 », for a model or a parameter the provider no longer takes. */
  refuses: (call: VoiceCall) => boolean
  /** Requests answered « 429 »: the allowance of the day is used up. */
  limits: (call: VoiceCall) => boolean
  /** Google's last words come after it said it was done, or only as a guess, as its documentation warns. */
  googleEnds: 'in order' | 'words last' | 'with a guess'
  /** Drops every live socket, as a provider restarting would. */
  hangUp: () => void
  close: () => Promise<void>
}

export interface VoiceCall {
  /** Provider first: `elevenlabs/v1/speech-to-text`. */
  path: string
  query: Record<string, string>
  key: string
  /** Fields of a form included, files as buffers. Live messages come one by one, without their sound. */
  body: Record<string, unknown>
}

/** Good for everything. */
export const GOOD_KEY = 'good-key'
/** Limited to transcription, as ElevenLabs and Mistral allow. */
export const EARS_KEY = 'ears-key'

/** Google's words for it. */
export const LIMIT_REACHED = 'Rate limit exceeded for model gemini-3.8-flash-lite-tts (limit: 100 requests per day on Tier 1). Please retry in 18h44m24s or upgrade your tier at https://ai.dev/rate-limit .'

/**
 * The shape of Google's own list: some two thousand voices by identifier, one region after the
 * other and 10 before 2, with names that come again in each region.
 */
const GOOGLE_VOICES = [
  { type: 'replicated', id: 'voice_mine', display_name: 'Me', model: 'gemini-3.8-flash-tts', description: 'Recorded at home' },
  { type: 'prebuilt', id: 'kore', display_name: 'Kore', language_code: 'en-US', accent: 'General American', gender: 'female', persona: 'News & Podcast Host', context: 'Content & Media' },
  ...[['en-US', 'General American'], ['fr-CA', 'Montreal French'], ['fr-FR', 'Paris French'], ['ja-JP', 'Tokyo Japanese']].flatMap(([region, accent]) => [
    { kind: 'advisor', name: 'Authoritative Advisor', persona: 'High-Trust Advisor / Authoritative Advisor (Lawyer)', context: 'Enterprise Agent' },
    { kind: 'assistant', name: 'Digital Assistant', persona: 'Companion & Peer / Digital Assistant (Friend)', context: 'Conversational / Edu' },
    { kind: 'storyteller', name: 'Storyteller', persona: 'Storyteller & Narrator', context: 'Content & Media' },
  ].flatMap(({ kind, name, persona, context }) => Array.from({ length: 160 }, (_, index) => ({
    type: 'prebuilt',
    id: `${region!.toLowerCase()}-${kind}-${index + 1}`,
    display_name: `${name} ${index + 1}`,
    language_code: region,
    accent,
    gender: ['female', 'male', undefined][index % 3],
    persona,
    // The first of each also answers calls.
    context: index === 0 && kind === 'assistant' ? `Enterprise Agent | ${context}` : context,
  }))).sort((a, b) => (a.id < b.id ? -1 : 1))),
]

/** How fast people speak, near enough: a word is out every time this much more of its sound came in. */
const WORD_MS = 280
const BYTES_PER_MS = 32

export async function startVoiceProviders(): Promise<VoiceProviders> {
  const app = Fastify({ bodyLimit: 1e8, forceCloseConnections: true })
  await app.register(multipart, { attachFieldsToBody: 'keyValues' })
  await app.register(websocket)
  app.addContentTypeParser('audio/wav', { parseAs: 'buffer' }, (_request, body, done) => done(null, body))
  const live = new Set<{ terminate(): void }>()

  const fake: VoiceProviders = {
    url: '',
    calls: [],
    words: [],
    speech: (text) => [Buffer.from('start '), Buffer.from(text)],
    refuses: () => false,
    limits: () => false,
    googleEnds: 'in order',
    hangUp: () => { for (const socket of live) socket.terminate() },
    close: () => app.close(),
  }

  const keyOf = ({ headers }: FastifyRequest) => String(headers['xi-api-key'] ?? headers['x-goog-api-key'] ?? headers.authorization ?? '').replace(/^(Bearer|Token) /, '')
  const record = (request: FastifyRequest, body: unknown = request.body): VoiceCall => {
    const [path] = request.url.slice(1).split('?')
    const call = { path: path!, query: { ...request.query as Record<string, string> }, key: keyOf(request), body: (body ?? {}) as Record<string, unknown> }
    fake.calls.push(call)
    return call
  }

  app.addHook('preHandler', async (request, reply) => {
    if (request.ws) return
    const call = record(request)
    if (/^\/(samples|piper|whisper|kokoro)\//.test(request.url)) return
    const key = keyOf(request)
    const elevenLabs = request.url.startsWith('/elevenlabs/')
    if (request.url.startsWith('/google/') && key !== GOOD_KEY) {
      const error = { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT', details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID', domain: 'googleapis.com' }] }
      // As it really is: a list at one address, not at the other.
      return reply.code(400).send(request.url.includes('/interactions') ? [{ error }] : { error })
    }
    if (key !== GOOD_KEY && key !== EARS_KEY) {
      return reply.code(401).send(elevenLabs ? { detail: { status: 'invalid_api_key', message: 'Invalid API key' } } : { message: 'Unauthorized' })
    }
    if (key === EARS_KEY && !/transcriptions|speech-to-text/.test(request.url)) {
      return reply.code(401).send({ detail: { status: 'missing_permissions', message: 'The API key you used is missing the permission text_to_speech to execute this operation.' } })
    }
    if (fake.refuses(call)) return reply.code(400).send({ error: { message: 'Not any more.' } })
    if (fake.limits(call)) return reply.code(429).send({ error: { code: 'quota_exceeded', message: LIMIT_REACHED } })
  })

  const heard = async () => ({ text: fake.words.shift() ?? '' })
  /** A chat model that knows the three things it is asked here: a glossary, a correction, and a sign of life. */
  const chat = (system: string, user: string) => {
    if (/glossary for a software project/.test(system)) return JSON.stringify({ spoken: 'Nimbus shows the weather.', written: ['NimbusCard'] })
    const transcript = /Transcript:\n(.+)/s.exec(user)?.[1]
    return transcript ? `${transcript.trim()}.` : 'OK'
  }
  const answered = async (request: FastifyRequest) => {
    const { messages } = request.body as { messages: { content: string }[] }
    return { choices: [{ message: { content: chat(messages[0]!.content, messages.at(-1)!.content) } }] }
  }
  const sound = (text: string, reply: FastifyReply) => reply.type('audio/mpeg').send(Readable.from(fake.speech(text, 'mp3'), { objectMode: false }))

  // --- ElevenLabs ---------------------------------------------------------------------

  app.get('/elevenlabs/v2/voices', async (request) => {
    // Two pages, so that both are read.
    if ((request.query as { next_page_token?: string }).next_page_token) {
      return { voices: [elevenLabsVoice('mine', 'Alex', 'fr', { category: 'professional', is_owner: true, preview: `${fake.url}/samples/mine.mp3`, fineTuned: ['eleven_v4_turbo'] })], has_more: false, next_page_token: null }
    }
    return {
      voices: [
        elevenLabsVoice('host', 'Radio Host', 'en', { category: 'professional', preview: `${fake.url}/samples/host.mp3` }),
        elevenLabsVoice('sarah', 'Sarah - Mature, Reassuring', 'en', { preview: `${fake.url}/samples/sarah.mp3`, verified: [{ language: 'fr', preview_url: `${fake.url}/samples/sarah-fr.mp3` }] }),
        elevenLabsVoice('camille', 'Camille', 'fr', { category: 'professional', accent: 'fr-parisian', preview: `${fake.url}/samples/camille.mp3` }),
      ],
      has_more: true,
      next_page_token: 'next',
    }
  })
  app.post('/elevenlabs/v1/text-to-speech/:voice/stream', (request, reply) => sound((request.body as { text: string }).text, reply))
  app.post('/elevenlabs/v1/speech-to-text', heard)
  app.get('/samples/:file', (_request, reply) => reply.type('text/plain').send(Readable.from(fake.speech('sample', 'mp3'), { objectMode: false })))

  app.get('/elevenlabs/v1/speech-to-text/realtime', { websocket: true }, (socket, request) => {
    record(request, {})
    const send = (message: object) => socket.send(JSON.stringify(message))
    if (keyOf(request) !== GOOD_KEY && keyOf(request) !== EARS_KEY) {
      send({ message_type: 'auth_error', error: 'You must be authenticated to use this endpoint.' })
      socket.close()
      return
    }
    live.add(socket)
    socket.on('close', () => live.delete(socket))
    send({ message_type: 'session_started', session_id: 'session', config: {} })
    let turn = new Sentence(fake)
    socket.on('message', (data) => {
      const { audio_base_64: audio, commit } = JSON.parse(String(data)) as { audio_base_64: string; commit: boolean }
      const said = turn.hear(audio)
      if (said) send({ message_type: 'partial_transcript', text: said.text, turn_probability: said.over ? 0.93 : 0.08 })
      if (!commit) return
      send({ message_type: 'committed_transcript', text: turn.end() })
      turn = new Sentence(fake)
    })
  })

  // --- Mistral ------------------------------------------------------------------------

  app.get('/mistral/v2/audio/voices', async () => ({
    data: [
      { id: 'p1', type: 'preset', slug: 'en_paul_neutral', name: 'Paul neutral', languages: ['en_us'], gender: 'male' },
      { id: 'p2', type: 'preset', slug: 'voice_592', name: 'Marie', description: 'Warm, calm', languages: ['fr_fr'], gender: 'female' },
      { id: 'c1', type: 'custom', slug: null, name: 'Me', languages: ['fr_fr'], gender: 'male' },
    ],
    next_page_token: null,
  }))
  app.get('/mistral/v1/audio/voices/:id/sample', (request, reply) => sound((request.params as { id: string }).id, reply))
  app.post('/mistral/v1/audio/speech', (request, reply) => {
    const { input } = request.body as { input: string }
    const events = (async function* () {
      for await (const piece of fake.speech(input, 'mp3')) yield `event: speech.audio.delta\ndata: ${JSON.stringify({ type: 'speech.audio.delta', audio_data: Buffer.from(piece).toString('base64') })}\n\n`
      yield `event: speech.audio.done\ndata: ${JSON.stringify({ type: 'speech.audio.done', usage: {} })}\n\n`
    })()
    return reply.type('text/event-stream').send(Readable.from(events))
  })
  app.post('/mistral/v1/audio/transcriptions', heard)
  app.post('/mistral/v1/chat/completions', answered)

  app.get('/mistral/v1/audio/transcriptions/realtime', { websocket: true }, (socket, request) => {
    const send = (message: object) => socket.send(JSON.stringify(message))
    if (keyOf(request) !== GOOD_KEY && keyOf(request) !== EARS_KEY) {
      send({ type: 'error', error: { code: 'unauthorized', message: 'Unauthorized' } })
      socket.close()
      return
    }
    live.add(socket)
    socket.on('close', () => live.delete(socket))
    send({ type: 'session.created', session: {} })
    const turn = new Sentence(fake)
    let told = ''
    socket.on('message', (data) => {
      const message = JSON.parse(String(data)) as { type: string; audio?: string; session?: object }
      if (message.type === 'session.update') record(request, message.session)
      else if (message.type === 'input_audio.append') {
        const said = turn.hear(message.audio!)
        if (!said) return
        send({ type: 'transcription.text.delta', text: said.text.slice(told.length) })
        told = said.text
        if (said.over) send({ type: 'turn.eager_end' })
      } else if (message.type === 'input_audio.end') {
        send({ type: 'transcription.done', text: turn.end() })
        socket.close()
      }
    })
  })

  // --- Google -------------------------------------------------------------------------

  app.get('/google/v1beta/voices', async (request) => {
    const { page_size: size, page_token: from = '0' } = request.query as { page_size: string; page_token?: string }
    const next = Number(from) + Number(size)
    return { voices: GOOGLE_VOICES.slice(Number(from), next), ...(next < GOOGLE_VOICES.length ? { next_page_token: String(next) } : {}) }
  })

  /** One address for everything: what is asked tells which model answers. */
  app.post('/google/v1beta/interactions', async (request, reply) => {
    const { input, response_format: format, system_instruction: system = '' } = request.body as GoogleRequest
    const answer = (text: string) => ({ id: 'v1_x', object: 'interaction', status: 'completed', steps: [{ type: 'thought', summary: [] }, { type: 'model_output', content: text ? [{ type: 'text', text }] : [] }] })
    if (typeof input === 'string') return answer(chat(system, input))
    if (format?.type !== 'audio') return answer(fake.words.shift() ?? '')
    const send = (event: Record<string, unknown> & { event_type: string }) => `event: ${event.event_type}\ndata: ${JSON.stringify(event)}\n\n`
    const events = (async function* () {
      yield send({ event_type: 'interaction.created', interaction: { status: 'in_progress' } })
      yield send({ event_type: 'step.start', index: 0, step: { type: 'model_output' } })
      for await (const piece of fake.speech(input[0]!.content[0]!.text, 'samples')) {
        yield send({ event_type: 'step.delta', index: 0, delta: { type: 'audio', mime_type: 'audio/l16', data: Buffer.from(piece).toString('base64') } })
      }
      yield send({ event_type: 'step.stop', index: 0 })
      yield send({ event_type: 'interaction.completed', interaction: { status: 'completed' } })
      yield 'event: done\ndata: [DONE]\n\n'
    })()
    return reply.type('text/event-stream').send(Readable.from(events))
  })

  app.get('/google/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent', { websocket: true }, (socket, request) => {
    // JSON, in binary frames.
    const send = (message: object) => socket.send(Buffer.from(JSON.stringify(message)))
    live.add(socket)
    socket.on('close', () => live.delete(socket))
    let turn: Sentence | null = null
    socket.on('message', (data) => {
      const { setup, realtimeInput: input } = JSON.parse(String(data)) as GoogleMessage
      if (setup) {
        record(request, setup)
        // It says nothing of a wrong key before it is told what is wanted.
        if (keyOf(request) !== GOOD_KEY) socket.close(1007, 'API key not valid. Please pass a valid API key.')
        else send({ setupComplete: {} })
      } else if (input?.activityStart) turn = new Sentence(fake)
      else if (input?.audio) {
        const said = turn?.hear(input.audio.data)
        if (said) send({ serverContent: { interimInputTranscription: { text: said.text } } })
      } else if (input?.activityEnd) {
        const words = { serverContent: { inputTranscription: { text: turn?.end() || undefined, languageCode: 'fr-FR' } } }
        const over = [{ serverContent: { generationComplete: true } }, { serverContent: { turnComplete: true } }]
        for (const message of fake.googleEnds === 'in order' ? [words, ...over] : fake.googleEnds === 'words last' ? [...over, words] : over) send(message)
        turn = null
      }
    })
  })

  app.post('/groq/openai/v1/audio/transcriptions', heard)
  app.post('/whisper/inference', heard)
  app.get('/piper/voices', async () => ({ 'en_US-lessac-medium': {}, 'fr_FR-siwis-medium': {} }))
  app.post('/piper/synthesize', (request, reply) => reply.type('audio/wav').send(Buffer.from((request.body as { text: string }).text)))
  app.get('/kokoro/v1/audio/voices', async () => ({ voices: ['af_heart', 'ff_siwis'] }))
  app.post('/kokoro/v1/audio/speech', (request, reply) => sound((request.body as { input: string }).input, reply))

  app.post('/deepgram/v1/listen', async () => ({ results: { channels: [{ alternatives: [{ transcript: fake.words.shift() ?? '' }] }] } }))
  app.get('/deepgram/v1/models', async () => ({ tts: [{ canonical_name: 'aura-2-agathe-fr', languages: ['fr'], architecture: 'aura-2' }] }))
  app.post('/deepgram/v1/speak', (request, reply) => sound((request.body as { text: string }).text, reply))
  app.post('/cartesia/stt', heard)
  app.get('/cartesia/voices', async () => ({ data: [{ id: 'fr', language: 'fr', name: 'Lou', is_owner: false }], has_more: false }))
  app.post('/cartesia/tts/bytes', (request, reply) => sound((request.body as { transcript: string }).transcript, reply))
  app.post('/xai/v1/stt', heard)
  app.get('/xai/v1/tts/voices', async () => ({ voices: [{ voice_id: 'eve', name: 'Eve' }] }))
  app.post('/xai/v1/tts', (request, reply) => sound((request.body as { text: string }).text, reply))

  for (const path of ['/deepgram/v1/listen', '/cartesia/stt/websocket', '/xai/v1/stt', '/openai/v1/realtime']) {
    app.get(path, { websocket: true }, (socket, request) => {
      record(request, {})
      live.add(socket)
      socket.on('close', () => live.delete(socket))
      const send = (message: object) => socket.send(JSON.stringify(message))
      const turn = new Sentence(fake)
      const openai = path.startsWith('/openai')
      if (path.startsWith('/xai')) send({ type: 'transcript.created' })
      let written = ''
      socket.on('message', (data, binary) => {
        if (binary || openai) {
          let audio = Buffer.from(data as Buffer)
          if (openai) {
            const message = JSON.parse(String(data)) as { type: string; audio: string }
            if (message.type === 'session.update') return send({ type: 'session.updated' })
            if (message.type === 'input_audio_buffer.commit') return send({ type: 'conversation.item.input_audio_transcription.completed', transcript: turn.end() })
            audio = Buffer.from(message.audio, 'base64')
            audio = audio.subarray(0, audio.length * 2 / 3)
          }
          const said = turn.hear(audio.toString('base64'))
          if (!said) return
          const delta = said.text.slice(written.length)
          written = said.text
          if (openai) send({ type: 'conversation.item.input_audio_transcription.delta', delta })
          else if (path.startsWith('/deepgram')) send({ type: 'Results', channel: { alternatives: [{ transcript: delta.trim() }] }, is_final: true })
          else if (path.startsWith('/cartesia')) send({ type: 'transcript', text: delta, is_final: true })
          else send({ type: 'transcript.partial', text: said.text, is_final: said.over })
        } else {
          const text = turn.end()
          if (String(data) === 'close') send({ type: 'done' })
          else if (String(data).includes('CloseStream')) send({ type: 'Metadata' })
          else if (String(data).includes('audio.done')) send({ type: 'transcript.done', text })
          socket.close()
        }
      })
    })
  }

  // --- A server of one's own, in OpenAI's format ----------------------------------------

  app.get('/openai/v1/audio/voices', async () => ({ voices: ['ff_siwis', 'am_michael'] }))
  app.post('/openai/v1/audio/speech', (request, reply) => sound((request.body as { input: string }).input, reply))
  app.post('/openai/v1/audio/transcriptions', heard)
  app.post('/openai/v1/chat/completions', answered)

  fake.url = await app.listen({ port: 0, host: '127.0.0.1' })
  return fake
}

interface GoogleRequest {
  input: string | { content: { text: string }[] }[]
  response_format?: { type: string }
  system_instruction?: string
}

interface GoogleMessage {
  setup?: Record<string, unknown>
  realtimeInput?: { activityStart?: object; audio?: { data: string }; activityEnd?: object }
}

/** A sentence being spoken: its words come out with its sound, the first ones first. */
class Sentence {
  private bytes = 0
  private count = 0
  private readonly fake: VoiceProviders

  constructor(fake: VoiceProviders) {
    this.fake = fake
  }

  /** The words so far, when this sound brought a new one. */
  hear(audio: string): { text: string; over: boolean } | null {
    this.bytes += Buffer.byteLength(audio, 'base64')
    const words = (this.fake.words[0] ?? '').split(' ').filter(Boolean)
    const count = Math.min(words.length, Math.floor(this.bytes / BYTES_PER_MS / WORD_MS))
    if (count === this.count) return null
    this.count = count
    return { text: words.slice(0, count).join(' '), over: count === words.length }
  }

  end(): string {
    return this.fake.words.shift() ?? ''
  }
}

function elevenLabsVoice(id: string, name: string, language: string, options: {
  category?: string
  is_owner?: boolean
  accent?: string
  preview: string
  verified?: { language: string; preview_url: string }[]
  fineTuned?: string[]
}) {
  return {
    voice_id: id,
    name,
    category: options.category ?? 'premade',
    is_owner: options.is_owner ?? false,
    description: null,
    labels: { language, gender: 'female', accent: options.accent ?? 'standard' },
    preview_url: options.preview,
    verified_languages: options.verified ?? [],
    fine_tuning: { state: Object.fromEntries((options.fineTuned ?? []).map((model) => [model, 'fine_tuned'])) },
  }
}

/** Until the function it returns is called, nothing said to a provider leaves this machine. */
export function redirectVoiceProviders(url: string): () => void {
  const { fetch, WebSocket } = globalThis
  const here = (address: string) => {
    const local = address
      .replace(/^(https|wss):\/\/api\.(groq|deepgram|openai)\.com/, `${url}/$2`)
      .replace(/^(https|wss):\/\/api\.x\.ai/, `${url}/xai`)
      .replace(/^(https|wss):\/\/api\.cartesia\.ai/, `${url}/cartesia`)
      .replace(/^(https|wss):\/\/[a-z.]*elevenlabs\.io/, `${url}/elevenlabs`)
      .replace(/^(https|wss):\/\/[a-z.]*mistral\.ai/, `${url}/mistral`)
      .replace(/^(https|wss):\/\/generativelanguage\.googleapis\.com/, `${url}/google`)
    return address.startsWith('ws') ? local.replace(/^http/, 'ws') : local
  }
  globalThis.fetch = (input, init) => fetch(typeof input === 'string' ? here(input) : input, init)
  globalThis.WebSocket = class extends WebSocket {
    constructor(address: string | URL, options?: ConstructorParameters<typeof WebSocket>[1]) {
      super(here(String(address)), options)
    }
  }
  return () => { Object.assign(globalThis, { fetch, WebSocket }) }
}

if (process.env['SILLAGE_FAKE_VOICE_URL']) redirectVoiceProviders(process.env['SILLAGE_FAKE_VOICE_URL'])
