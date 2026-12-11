import { liveModel, livePause, speechModel, VOICE_PAUSES } from '@sillage/protocol'
import { ApiRequestError } from '../api'
import { translate } from '../i18n'
import { transcribe } from '../stt'
import { isPhantom } from './answers'
import { loudness } from './audio-math'
import { DEFAULT_VOICE_SETUP, streamSpeech, type VoiceSetup } from './api'
import { keepAwake } from './awake'
import { Endpointer } from './endpointer'
import { LiveEar } from './live-ear'
import { loadWeights, openMicrophone, type Microphone } from './microphone'
import { patiently } from './patience'
import { getSample, stopSample, subscribeSample } from './sample'
import { SileroVad } from './silero'
import { playCue, Speaker, type Cue } from './speaker'

export interface VoiceSnapshot {
  phase: 'off' | 'starting' | 'on' | 'failed'
  /** Already in the interface language. */
  error: string | null
  muted: boolean
  /** The person is speaking. */
  hearing: boolean
  /** Their turn: open from the first word until the pause that ends it, closing while its last words are written. */
  turn: 'none' | 'open' | 'closing'
  /** Their words so far in this turn, then their last turn. */
  heard: string
  /** The passage being read aloud. */
  passage: string | null
  /** The last one read since the person spoke. */
  said: string
  /** A request is being retried: the network is away. */
  offline: boolean
}

const OFF: VoiceSnapshot = { phase: 'off', error: null, muted: false, hearing: false, turn: 'none', heard: '', passage: null, said: '', offline: false }

/** Speech written down as it is said. */
interface Followed {
  /** Its number in the live connection. */
  turn: number
  /** Its place among the words of the person's turn. */
  slot: number
  /** Its sound, sent whole should the connection lose it. */
  pieces: Float32Array[]
  /** Its words so far. */
  text: string
}

/**
 * Voice mode's ears and mouth: the microphone, what was said, and the voice reading replies. It
 * knows nothing of agents or threads. One per page, outside React: the conversation it serves may
 * change page under it, when the first words spoken to a draft create the session.
 */
class VoiceEngine {
  /** The person finished a turn. */
  onTurn: (text: string) => void = () => {}

  private snapshot = OFF
  private readonly listeners = new Set<() => void>()
  private setup: VoiceSetup = DEFAULT_VOICE_SETUP
  private context: AudioContext | null = null
  private microphone: Microphone | null = null
  private speaker: Speaker | null = null
  private vad: SileroVad | null = null
  private letSleep = () => {}
  private heardLevel = 0
  /** A voice is being tried, which must not be taken for someone speaking. */
  private resting = false
  private unwatchSample = () => {}
  /** Each start has its own: late callbacks of a closed conversation find it changed. */
  private session = 0
  /** What was said in the current turn, in order; empty until written. */
  private words: string[] = []
  private transcribing = 0
  private turnEnded = false
  private retrying = 0
  /** Set when the provider listens as one speaks; `liveKey` tells what it was opened for. */
  private live: LiveEar | null = null
  private liveKey = ''
  private following: Followed | null = null
  /** Everything followed whose last words have not come, by its turn. */
  private readonly awaited = new Map<number, Followed>()

  private readonly ear = new Endpointer({
    onSpeech: (first) => {
      this.speaker?.hold()
      // A new turn replaces the previous one on screen; the same turn goes on adding to it.
      if (this.words.length === 0) this.set({ heard: '', said: '' })
      this.turnEnded = false
      this.set({ hearing: true, turn: 'open', error: null })
      if (first) this.follow()
    },
    onSound: (frame) => { if (this.following) this.live?.hear(frame) },
    onNoise: () => {
      this.set({ hearing: false })
      if (this.following?.pieces.length === 0) this.forget(this.following)
      this.settle()
    },
    onPiece: (samples) => {
      this.set({ hearing: false })
      if (this.following) this.following.pieces.push(samples)
      else void this.transcribe([samples], this.words.push('') - 1)
    },
    onTurnEnd: () => this.endTurn(),
  })

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  getSnapshot = (): VoiceSnapshot => this.snapshot

  /** Must run inside the tap that asked for it: browsers only let sound start from a gesture. */
  async start(): Promise<void> {
    if (this.snapshot.phase === 'starting' || this.snapshot.phase === 'on') return
    const session = ++this.session
    this.snapshot = OFF
    this.set({ phase: 'starting' })
    if (!window.isSecureContext) return this.fail(translate('composer.dictate.insecure'))

    // Safari: lets sound out of the loudspeaker rather than the earpiece while the microphone is open.
    const audioSession = (navigator as { audioSession?: { type: string } }).audioSession
    if (audioSession) audioSession.type = 'play-and-record'

    const context = new AudioContext({ latencyHint: 'interactive' })
    this.context = context
    void context.resume().catch(() => {})
    // A phone call or another app takes the sound away; take it back once it is over.
    context.addEventListener('statechange', () => {
      if (context === this.context && context.state !== 'running' && context.state !== 'closed' && document.visibilityState === 'visible') void context.resume().catch(() => {})
    })
    this.speaker = new Speaker(context, (request, signal, sink) => this.retry(() => streamSpeech(this.setup, request, signal, sink), signal), {
      onPassage: (passage) => this.set(passage === null ? { passage } : { passage, said: passage }),
      onError: (err) => {
        // Once for a reply: every passage of it may fail, and someone not looking only hears silence.
        if (!this.snapshot.error) this.cue('failed')
        this.set({ error: message(err, 'voice.error.speech') })
      },
    })
    this.configure(this.setup)
    this.unwatchSample = subscribeSample(() => this.rest(getSample().id !== null))
    document.addEventListener('visibilitychange', this.onVisible)
    this.letSleep = keepAwake()

    try {
      const weights = await loadWeights()
      if (session !== this.session) return
      this.vad = new SileroVad(weights)
    } catch {
      return this.fail(translate('voice.error.model'), session)
    }
    await this.listen(session)
    if (session === this.session && this.snapshot.phase === 'starting') {
      this.set({ phase: 'on' })
      this.cue('ready')
    }
  }

  stop(): void {
    this.session++
    this.unwatchSample()
    stopSample()
    document.removeEventListener('visibilitychange', this.onVisible)
    this.microphone?.stop()
    this.speaker?.close()
    void this.context?.close().catch(() => {})
    this.letSleep()
    const audioSession = (navigator as { audioSession?: { type: string } }).audioSession
    if (audioSession) audioSession.type = 'auto'
    this.microphone = null
    this.speaker = null
    this.context = null
    this.vad = null
    this.ear.reset()
    this.following = null
    this.awaited.clear()
    this.live?.close()
    this.live = null
    this.liveKey = ''
    this.words = []
    this.transcribing = 0
    this.retrying = 0
    this.turnEnded = false
    this.resting = false
    this.heardLevel = 0
    this.snapshot = OFF
    this.notify()
  }

  /** Follows the settings, which may change during a conversation. */
  configure(setup: VoiceSetup): void {
    this.setup = setup
    this.setPause()
    const { listening, speaking, language, projectId } = setup
    if (this.speaker) {
      this.speaker.speed = setup.prefs.speed
      this.speaker.thrifty = speaking !== null && speechModel(speaking)?.rationed === true
    }
    const { phase } = this.snapshot
    const key = (phase === 'starting' || phase === 'on') && listening && liveModel(listening.provider)
      ? JSON.stringify([listening.provider, language, projectId])
      : ''
    if (key === this.liveKey) return
    this.liveKey = key
    // What it had not finished writing goes the ordinary way.
    this.live?.close()
    this.live = key ? new LiveEar({ language, projectId }, {
      onPartial: (turn, text, finished) => {
        if (this.following?.turn !== turn) return
        this.following.text = text
        // The less finished they sound, the longer the pause that ends the turn.
        this.setPause(finished)
        this.showHeard()
      },
      onFinal: (turn, text) => {
        const followed = this.awaited.get(turn)
        if (!followed) return
        this.write(followed.slot, text)
        this.forget(followed)
        this.settle()
      },
      onLost: (turn) => {
        const followed = this.awaited.get(turn)
        if (!followed) return
        // What of it is still to be said follows piece by piece.
        void this.transcribe(followed.pieces, followed.slot)
        this.forget(followed)
        this.setPause()
      },
    }) : null
  }

  setMuted(muted: boolean): void {
    this.set({ muted })
    if (muted) this.breakOff()
  }

  /** While a voice is tried, the agent's waits and the microphone hears nothing. */
  private rest(resting: boolean): void {
    if (resting === this.resting) return
    this.resting = resting
    if (!resting) return this.speaker?.release()
    this.breakOff()
    this.speaker?.hold()
  }

  /** `apart` for what must be told from the rest: see `Speaker.say`. */
  say(passages: string[], apart = false): void {
    this.speaker?.say(passages, apart)
  }

  /** Nothing left to say. */
  hush(): void {
    this.speaker?.hush()
  }

  /** Ends the turn without waiting for the pause. */
  answerNow(): void {
    this.ear.finish()
  }

  get speaking(): boolean {
    return this.speaker?.busy ?? false
  }

  cue(cue: Cue): void {
    if (this.context && this.setup.prefs.cues) playCue(this.context, cue)
  }

  /** Something around the conversation failed: shown where its own errors are, until words are heard again. */
  report(error: string): void {
    this.set({ error })
  }

  /** Both voices right now, 0 to 1. */
  levels(): { agent: number; person: number } {
    return { agent: this.speaker?.level() ?? 0, person: this.snapshot.muted ? 0 : this.heardLevel }
  }

  private async listen(session: number): Promise<void> {
    const { context } = this
    if (!context) return
    try {
      const microphone = await openMicrophone(context, (frame) => this.hear(frame), () => {
        if (session !== this.session) return
        this.microphone?.stop()
        this.microphone = null
        this.breakOff()
        void this.listen(session)
      })
      if (session !== this.session) microphone.stop()
      else this.microphone = microphone
    } catch {
      this.fail(translate('composer.dictate.denied'), session)
    }
  }

  private hear(frame: Float32Array): void {
    const { vad, speaker } = this
    if (!vad || this.snapshot.muted || this.resting) return
    // Falls slower than it rises, like the meters people know.
    this.heardLevel = Math.max(loudness(frame), this.heardLevel * 0.82)
    const reading = speaker?.audible === true
    // Without interruptions the microphone rests while the agent speaks, so that it never answers itself.
    if (reading && !this.setup.prefs.interrupt) {
      this.heardLevel = 0
      return
    }
    this.ear.guarded = reading
    this.ear.push(frame, vad.process(frame))
  }

  // --- The person's words -------------------------------------------------------------

  /** Opens a stretch of speech in the live connection, when there is one. */
  private follow(): void {
    this.setPause()
    if (!this.live) return
    this.transcribing++
    this.following = { turn: this.live.begin(), slot: this.words.push('') - 1, pieces: [], text: '' }
    this.awaited.set(this.following.turn, this.following)
  }

  private showHeard(): void {
    this.set({ heard: [...this.words, this.following?.text].filter(Boolean).join(' ') })
  }

  private setPause(finished: number | null = null): void {
    const { pause } = this.setup.prefs
    this.ear.pause = finished === null ? VOICE_PAUSES[pause] : livePause(pause, finished)
  }

  private endTurn(): void {
    const { following } = this
    this.following = null
    if (following) this.live?.commit(following.turn)
    this.turnEnded = true
    this.set({ turn: 'closing' })
    this.settle()
  }

  /** The microphone goes silent: whole sentences still go out, one being said is dropped. */
  private breakOff(): void {
    const { following } = this
    if (following?.pieces.length === 0) this.forget(following)
    this.ear.reset()
    this.vad?.reset()
    this.heardLevel = 0
    this.set({ hearing: false })
    this.endTurn()
  }

  /** Its words came, or never will. */
  private forget(followed: Followed): void {
    this.live?.drop(followed.turn)
    this.awaited.delete(followed.turn)
    this.transcribing--
    if (this.following === followed) this.following = null
  }

  /** Writes down recordings sent whole, as one part of the turn. */
  private async transcribe(recordings: Float32Array[], slot: number): Promise<void> {
    const { session } = this
    const { language, projectId } = this.setup
    this.transcribing++
    try {
      const texts = await Promise.all(recordings.map((samples) => this.retry(() => transcribe(samples, language, projectId))))
      if (session === this.session) this.write(slot, texts.filter((text) => !isPhantom(text)).join(' '))
    } catch (err) {
      if (session !== this.session) return
      this.set({ error: message(err, 'composer.dictate.failed') })
      this.cue('failed')
    } finally {
      if (session === this.session) {
        this.transcribing--
        this.settle()
      }
    }
  }

  private write(slot: number, text: string): void {
    const real = !isPhantom(text)
    if (real) this.words[slot] = text.trim()
    this.showHeard()
    if (!real) return
    // What the agent was saying is over, and it stays quiet until they are done.
    this.speaker?.hush()
    this.speaker?.hold()
  }

  /** Hands the turn over once the person is done and every piece of it is written. */
  private settle(): void {
    if (this.transcribing > 0 || this.snapshot.hearing) return
    const text = this.words.filter(Boolean).join(' ')
    if (!text) {
      // Nothing was said after all: the voice goes on where it stopped.
      this.words = []
      this.set({ turn: 'none' })
      this.speakAgain()
      return
    }
    if (!this.turnEnded) return
    this.words = []
    this.turnEnded = false
    this.set({ turn: 'none' })
    this.speakAgain()
    this.onTurn(text)
  }

  private speakAgain(): void {
    if (!this.resting) this.speaker?.release()
  }

  // --- Around them --------------------------------------------------------------------

  /** Patience that shows: the screen says when the network is away. */
  async retry<T>(call: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const { session } = this
    let waiting = false
    try {
      return await patiently(call, () => signal?.aborted === true || session !== this.session, (err) => {
        if (waiting) return
        waiting = true
        this.retrying++
        this.set({ offline: !(err instanceof ApiRequestError) || this.snapshot.offline })
      })
    } finally {
      if (waiting && session === this.session && --this.retrying === 0) this.set({ offline: false })
    }
  }

  private fail(error: string, session = this.session): void {
    if (session !== this.session) return
    this.stop()
    this.set({ phase: 'failed', error })
  }

  private readonly onVisible = () => {
    if (document.visibilityState === 'visible') void this.context?.resume().catch(() => {})
  }

  private set(patch: Partial<VoiceSnapshot>): void {
    const keys = Object.keys(patch) as (keyof VoiceSnapshot)[]
    if (keys.every((key) => this.snapshot[key] === patch[key])) return
    this.snapshot = { ...this.snapshot, ...patch }
    this.notify()
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener()
  }
}

function message(err: unknown, fallback: 'voice.error.speech' | 'composer.dictate.failed'): string {
  return err instanceof ApiRequestError ? err.message : translate(fallback)
}

export const voiceEngine = new VoiceEngine()
