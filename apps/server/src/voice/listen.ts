import { LISTEN_RATE, VOICE_PROVIDERS, type ListenServerMessage, type SpokenLanguage } from '@sillage/protocol'
import { authHeaders, type VoiceClient } from './client.js'
import { googleLocale } from './google.js'

/** Words written down as they are spoken, turn after turn: the sentences of a conversation, or a whole dictation. */
export interface LiveTranscription {
  /** 16-bit mono sound at 16 kHz, part of this turn. */
  append(turn: number, audio: Buffer): void
  /** The turn is over: its last words are wanted now. */
  commit(turn: number): void
  /** The turn was noise: nothing more is said about it. */
  drop(turn: number): void
  close(): void
}

export interface LiveOptions {
  language: SpokenLanguage
  /** Read when a provider session opens: the project's vocabulary may take a while to come. */
  terms: () => string[]
  report: (message: ListenServerMessage) => void
}

/**
 * Follows what is said through the provider's own socket, with its live model: the client's takes
 * whole recordings. Whoever calls decides when a turn ends: the provider only says how finished it
 * sounds. A turn it loses is reported `failed`, for the caller to send whole instead.
 */
export function transcribeLive(client: VoiceClient, options: LiveOptions): LiveTranscription {
  switch (client.provider) {
    case 'elevenlabs': return elevenLabs(client, options)
    case 'mistral': return mistral(client, options)
    case 'google': return google(client, options)
    case 'custom': throw new Error('OpenAI-compatible servers take whole recordings only.')
  }
}

type ProviderEvent = Record<string, unknown>

/** A provider's socket: what is sent before it is ready waits, and its end is told once. */
class ProviderSocket {
  private readonly socket: WebSocket
  private waiting: string[] | null = []

  constructor(client: VoiceClient, url: string, on: {
    /** What a provider wants to be told before it says anything. */
    opened?: () => object
    event: (event: ProviderEvent) => void
    gone: (code: string) => void
  }) {
    // Node's own client, which takes headers unlike a browser's.
    this.socket = new WebSocket(url.replace(/^http/, 'ws'), { headers: authHeaders(client) } as unknown as string[])
    // Google sends its JSON as binary.
    this.socket.binaryType = 'arraybuffer'
    let left = false
    const gone = (code: string) => {
      if (left) return
      left = true
      on.gone(code)
    }
    this.socket.onopen = () => { if (on.opened) this.socket.send(JSON.stringify(on.opened())) }
    this.socket.onmessage = ({ data }) => {
      if (left) return
      try {
        on.event(JSON.parse(typeof data === 'string' ? data : Buffer.from(data as ArrayBuffer).toString()) as ProviderEvent)
      } catch {
        // No provider sends anything but JSON: skip what is not.
      }
    }
    // A refused handshake says no more than this; the sentence then sent whole brings the reason.
    this.socket.onerror = () => gone('unreachable')
    this.socket.onclose = () => gone('closed')
    this.leave = () => { left = true }
  }

  private readonly leave: () => void

  /** First the messages that open a session, then those that were waiting for it. */
  ready(...opening: object[]): void {
    const waiting = this.waiting ?? []
    this.waiting = null
    for (const message of [...opening.map((entry) => JSON.stringify(entry)), ...waiting]) this.socket.send(message)
  }

  send(message: object): void {
    const text = JSON.stringify(message)
    if (this.waiting) this.waiting.push(text)
    else if (this.socket.readyState === WebSocket.OPEN) this.socket.send(text)
  }

  /** On our side: nothing is reported any more. */
  close(): void {
    this.leave()
    this.socket.close()
  }
}

/**
 * One session for the whole conversation, opened by the first sound and closed by ElevenLabs after
 * fifteen seconds without any. Turns follow each other in it: `turns[0]` is the one being written
 * down, the next ones have already been spoken, or begun.
 */
function elevenLabs(client: VoiceClient, { language, report }: LiveOptions): LiveTranscription {
  interface Turn { id: number; text: string; committed: boolean; dropped: boolean }
  let turns: Turn[] = []
  let session: ProviderSocket | null = null

  const end = (code: string) => {
    session?.close()
    session = null
    const lost = turns
    turns = []
    for (const { id, dropped } of lost) if (!dropped) report({ t: 'failed', turn: id, code })
  }

  const open = () => new ProviderSocket(client, `${client.baseUrl}/speech-to-text/realtime?${new URLSearchParams({
    model_id: VOICE_PROVIDERS.elevenlabs.listening.live.id,
    audio_format: `pcm_${LISTEN_RATE}`,
    commit_strategy: 'manual',
    language_code: language,
    no_verbatim: 'true',
  })}`, {
    event: (event) => {
      const type = event['message_type']
      const heard = typeof event['text'] === 'string' ? event['text'].trim() : ''
      const turn = turns[0]
      if (type === 'session_started') session?.ready()
      else if (type === 'partial_transcript') {
        if (!turn || turn.dropped || turn.committed) return
        const finished = Number(event['turn_probability'])
        report({ t: 'partial', turn: turn.id, text: join(turn.text, heard), finished: Number.isFinite(finished) ? finished : 0 })
      } else if (type === 'committed_transcript') {
        if (!turn) return
        turn.text = join(turn.text, heard)
        // Long speeches are also committed on the way, unasked: the turn goes on.
        if (!turn.committed) return
        turns.shift()
        if (!turn.dropped) report({ t: 'final', turn: turn.id, text: turn.text })
      } else if (typeof event['error'] === 'string') end(String(type))
    },
    gone: end,
  })

  const finish = (id: number, dropped: boolean) => {
    const turn = turns.find((entry) => entry.id === id)
    if (!turn || turn.committed) return
    turn.committed = true
    turn.dropped = dropped
    // Nothing clears a session's sound: what was only noise is written down too, for nobody.
    session?.send({ message_type: 'input_audio_chunk', audio_base_64: '', commit: true, sample_rate: LISTEN_RATE })
  }

  return {
    append(id, audio) {
      session ??= open()
      if (!turns.some((turn) => turn.id === id)) turns.push({ id, text: '', committed: false, dropped: false })
      session.send({ message_type: 'input_audio_chunk', audio_base_64: audio.toString('base64'), commit: false, sample_rate: LISTEN_RATE })
    },
    commit: (id) => finish(id, false),
    drop: (id) => finish(id, true),
    close: () => {
      session?.close()
      session = null
      turns = []
    },
  }
}

/** One session per turn: only the end of a session brings its last words without waiting for more sound. */
function mistral(client: VoiceClient, { language, terms, report }: LiveOptions): LiveTranscription {
  const sessions = new Map<number, ProviderSocket>()

  const forget = (id: number) => {
    sessions.get(id)?.close()
    sessions.delete(id)
  }

  const open = (id: number): ProviderSocket => {
    let text = ''
    let finished = 0
    const partial = () => report({ t: 'partial', turn: id, text: text.trim(), finished })
    const fail = (code: string) => {
      forget(id)
      report({ t: 'failed', turn: id, code })
    }
    return new ProviderSocket(client, `${client.baseUrl}/audio/transcriptions/realtime?model=${VOICE_PROVIDERS.mistral.listening.live.id}`, {
      event: (event) => {
        switch (event['type']) {
          case 'session.created': {
            const bias = terms()
            sessions.get(id)?.ready({
              type: 'session.update',
              session: {
                audio_format: { encoding: 'pcm_s16le', sample_rate: LISTEN_RATE },
                language,
                turn_detection: {},
                ...(bias.length > 0 ? { context_bias: bias } : {}),
              },
            })
            break
          }
          case 'transcription.text.delta':
            text += String(event['text'] ?? '')
            partial()
            break
          // It scores the end of a turn by itself, and tells only when the score crosses a threshold.
          case 'turn.eager_end':
            finished = 0.7
            partial()
            break
          case 'turn.end':
            finished = 1
            partial()
            break
          case 'turn.start':
          case 'turn.resume':
            finished = 0
            partial()
            break
          case 'transcription.done':
            forget(id)
            report({ t: 'final', turn: id, text: String(event['text'] ?? text).trim() })
            break
          case 'error':
            fail(String((event['error'] as { code?: unknown } | undefined)?.code ?? 'error'))
        }
      },
      gone: fail,
    })
  }

  return {
    append(id, audio) {
      if (!sessions.has(id)) sessions.set(id, open(id))
      sessions.get(id)!.send({ type: 'input_audio.append', audio: audio.toString('base64') })
    },
    commit: (id) => sessions.get(id)?.send({ type: 'input_audio.end' }),
    drop: forget,
    close: () => { for (const id of [...sessions.keys()]) forget(id) },
  }
}

/** What Google's answers hold, every field optional. */
interface GoogleEvent {
  setupComplete?: object
  serverContent?: {
    /** What is being said as it stands, whole each time. */
    interimInputTranscription?: { text?: string }
    /** Its final form. */
    inputTranscription?: { text?: string }
    generationComplete?: boolean
    turnComplete?: boolean
  }
}

/** Google tells the last words and the end of a turn in any order, and may leave out either: how long the other is waited for. */
const SETTLE_MS = 300
/** The same when the turn ended before a single word came: « yes » is too short for a first guess. */
const SILENT_SETTLE_MS = 1_000

/**
 * One session per turn, since one lasts ten minutes at most. Google says when words are final, not
 * how finished they sound, and its own turns are off: it would end one at the first pause.
 */
function google(client: VoiceClient, { language, terms, report }: LiveOptions): LiveTranscription {
  const sessions = new Map<number, { socket: ProviderSocket; commit: () => void }>()
  const url = new URL('/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent', client.baseUrl).href

  const forget = (id: number) => {
    sessions.get(id)?.socket.close()
    sessions.delete(id)
  }

  const open = (id: number) => {
    let written = ''
    /** Not in its final form yet. */
    let guess = ''
    let committed = false
    /** Since then: the last words took their final form, and Google was done. */
    let settled = false
    let over = false
    let timer: NodeJS.Timeout | undefined

    const leave = (message: ListenServerMessage) => {
      clearTimeout(timer)
      if (!sessions.has(id)) return
      forget(id)
      report(message)
    }
    const finish = () => leave({ t: 'final', turn: id, text: join(written, guess) })

    const socket = new ProviderSocket(client, url, {
      opened: () => {
        const vocabulary = terms()
        return {
          setup: {
            model: `models/${VOICE_PROVIDERS.google.listening.live.id}`,
            generationConfig: { responseModalities: ['TEXT'] },
            realtimeInputConfig: { automaticActivityDetection: { disabled: true } },
            inputAudioTranscription: { languageCodes: [googleLocale(language)], ...(vocabulary.length > 0 ? { customVocabulary: vocabulary } : {}) },
          },
        }
      },
      event: ({ setupComplete, serverContent }: GoogleEvent) => {
        if (setupComplete) return socket.ready({ realtimeInput: { activityStart: {} } })
        if (!serverContent) return
        const { interimInputTranscription: interim, inputTranscription: final, generationComplete, turnComplete } = serverContent
        if (final?.text) {
          written = join(written, final.text.trim())
          guess = ''
        } else if (interim?.text) guess = interim.text.trim()

        if (!committed) {
          if (final?.text || interim?.text) report({ t: 'partial', turn: id, text: join(written, guess), finished: null })
          return
        }
        settled ||= final !== undefined
        over ||= generationComplete === true || turnComplete === true
        if (settled && over && !guess) return finish()
        if (!settled && !over) return
        clearTimeout(timer)
        timer = setTimeout(finish, written || guess ? SETTLE_MS : SILENT_SETTLE_MS)
      },
      gone: (code) => leave({ t: 'failed', turn: id, code }),
    })
    return {
      socket,
      commit: () => {
        committed = true
        socket.send({ realtimeInput: { activityEnd: {} } })
      },
    }
  }

  return {
    append(id, audio) {
      if (!sessions.has(id)) sessions.set(id, open(id))
      sessions.get(id)!.socket.send({ realtimeInput: { audio: { data: audio.toString('base64'), mimeType: `audio/pcm;rate=${LISTEN_RATE}` } } })
    },
    commit: (id) => sessions.get(id)?.commit(),
    drop: forget,
    close: () => { for (const id of [...sessions.keys()]) forget(id) },
  }
}

function join(before: string, after: string): string {
  return before && after ? `${before} ${after}` : before || after
}
