import { LISTEN_RATE, liveModel, type ListenServerMessage, type SpokenLanguage } from '@sillage/protocol'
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
    case 'openai': return openai(client, options)
    case 'cartesia':
    case 'deepgram':
    case 'xai': return streamPcm(client, options)
    default: throw new Error('This provider takes whole recordings only.')
  }
}

type ProviderEvent = Record<string, unknown>

/** A provider's socket: what is sent before it is ready waits, and its end is told once. */
class ProviderSocket {
  private readonly socket: WebSocket
  private waiting: (string | Buffer)[] | null = []

  constructor(client: VoiceClient, url: string, on: {
    /** What a provider wants to be told before it says anything. */
    opened?: () => object | void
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
    this.socket.onopen = () => {
      const opening = on.opened?.()
      if (opening) this.socket.send(JSON.stringify(opening))
    }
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

  send(message: object | string): void {
    const data = typeof message === 'string' || Buffer.isBuffer(message) ? message : JSON.stringify(message)
    if (this.waiting) this.waiting.push(data)
    else if (this.socket.readyState === WebSocket.OPEN) this.socket.send(data)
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
    model_id: liveModel('elevenlabs')!.id,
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

/** These services send the last words only when the stream ends. Keep overlapping turns
 * separate: a user can already be speaking again while the previous turn is settling. */
function turnSockets(
  open: (turn: number, forget: () => void) => ProviderSocket,
  audioMessage: (audio: Buffer) => object,
  commit: object | string,
): LiveTranscription {
  const sessions = new Map<number, ProviderSocket>()
  const forget = (id: number) => {
    sessions.get(id)?.close()
    sessions.delete(id)
  }
  return {
    append(id, audio) {
      if (!sessions.has(id)) sessions.set(id, open(id, () => forget(id)))
      sessions.get(id)!.send(audioMessage(audio))
    },
    commit: (id) => sessions.get(id)?.send(commit),
    drop: forget,
    close: () => { for (const id of sessions.keys()) forget(id) },
  }
}

function mistral(client: VoiceClient, { language, terms, report }: LiveOptions): LiveTranscription {
  const open = (id: number, forget: () => void) => {
    let text = ''
    let finished = 0
    const partial = () => report({ t: 'partial', turn: id, text: text.trim(), finished })
    const fail = (code: string) => {
      forget()
      report({ t: 'failed', turn: id, code })
    }
    const socket = new ProviderSocket(client, `${client.baseUrl}/audio/transcriptions/realtime?model=${liveModel('mistral')!.id}`, {
      event: (event) => {
        switch (event['type']) {
          case 'session.created': {
            const bias = terms()
            socket.ready({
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
            forget()
            report({ t: 'final', turn: id, text: String(event['text'] ?? text).trim() })
            break
          case 'error':
            fail(String((event['error'] as { code?: unknown } | undefined)?.code ?? 'error'))
        }
      },
      gone: fail,
    })
    return socket
  }
  return turnSockets(open, (audio) => ({ type: 'input_audio.append', audio: audio.toString('base64') }), { type: 'input_audio.end' })
}

/** A raw PCM stream per turn. The services finalize segments mid-turn, then acknowledge the
 * end of the stream separately. A natural pause must not submit the turn to the agent. */
function streamPcm(client: VoiceClient, { language, report }: LiveOptions): LiveTranscription {
  const deepgram = client.provider === 'deepgram'
  const cartesia = client.provider === 'cartesia'
  const params = new URLSearchParams({ model: liveModel(client.provider)!.id, sample_rate: String(LISTEN_RATE) })
  if (cartesia) {
    params.set('encoding', 'pcm_s16le')
    params.set('language_hint', language)
  } else {
    params.set('language', language)
    params.set('interim_results', 'true')
    params.set('encoding', deepgram ? 'linear16' : 'pcm')
    params.set(deepgram ? 'smart_format' : 'format', 'true')
  }
  const path = cartesia ? 'stt/websocket' : deepgram ? 'listen' : 'stt'
  const url = `${client.baseUrl}/${path}?${params}`
  const open = (turn: number, forget: () => void) => {
    let written = ''
    const fail = (code: string) => {
      forget()
      report({ t: 'failed', turn, code })
    }
    const socket = new ProviderSocket(client, url, {
      opened: () => { if (deepgram || cartesia) socket.ready() },
      event: (event) => {
        const type = event['type']
        if (type === 'transcript.created') return socket.ready()
        if (type === 'error' || type === 'Error') return fail('error')
        if (type === 'Metadata' || type === 'transcript.done' || type === 'done') {
          forget()
          report({ t: 'final', turn, text: String(type === 'transcript.done' ? event['text'] ?? written : written).trim() })
          return
        }
        if (type !== 'Results' && type !== 'transcript.partial' && type !== 'transcript') return
        const channel = event['channel'] as { alternatives?: { transcript?: string }[] } | undefined
        const words = deepgram ? channel?.alternatives?.[0]?.transcript : event['text']
        if (typeof words !== 'string') return
        // Ink emits deltas with their own spacing, including punctuation.
        const text = cartesia ? written + words : join(written, words.trim())
        if (event['is_final']) written = text
        report({ t: 'partial', turn, text: text.trim(), finished: null })
      },
      gone: fail,
    })
    return socket
  }
  return turnSockets(open, (audio) => audio, cartesia ? 'close' : { type: deepgram ? 'CloseStream' : 'audio.done' })
}

/** Realtime accepts PCM at 24 kHz. Interpolate each pair at 16 kHz into three samples. */
function pcm24(audio: Buffer): Buffer {
  const result = Buffer.alloc(Math.floor(audio.length / 4) * 6)
  for (let i = 0, j = 0; i + 3 < audio.length; i += 4, j += 6) {
    const a = audio.readInt16LE(i)
    const b = audio.readInt16LE(i + 2)
    const c = i + 5 < audio.length ? audio.readInt16LE(i + 4) : b
    result.writeInt16LE(a, j)
    result.writeInt16LE(Math.round((a + 2 * b) / 3), j + 2)
    result.writeInt16LE(Math.round((2 * b + c) / 3), j + 4)
  }
  return result
}

function openai(client: VoiceClient, { language, report }: LiveOptions): LiveTranscription {
  const open = (turn: number, forget: () => void) => {
    let written = ''
    const fail = (code: string) => {
      forget()
      report({ t: 'failed', turn, code })
    }
    const socket = new ProviderSocket(client, `${client.baseUrl}/realtime?intent=transcription`, {
      opened: () => ({ type: 'session.update', session: { type: 'transcription', audio: { input: {
        format: { type: 'audio/pcm', rate: 24_000 },
        transcription: { model: liveModel('openai')!.id, languages: [language] },
        turn_detection: null,
      } } } }),
      event: (event) => {
        switch (event['type']) {
          case 'session.updated': return socket.ready()
          case 'conversation.item.input_audio_transcription.delta':
            written += String(event['delta'] ?? '')
            return report({ t: 'partial', turn, text: written.trim(), finished: null })
          case 'conversation.item.input_audio_transcription.completed':
            forget()
            return report({ t: 'final', turn, text: String(event['transcript'] ?? written).trim() })
          case 'conversation.item.input_audio_transcription.failed':
          case 'error': return fail('error')
        }
      },
      gone: fail,
    })
    return socket
  }
  return turnSockets(open, (audio) => ({ type: 'input_audio_buffer.append', audio: pcm24(audio).toString('base64') }), { type: 'input_audio_buffer.commit' })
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
            model: `models/${liveModel('google')!.id}`,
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
