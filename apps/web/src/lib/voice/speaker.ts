import { loudness } from './audio-math'
import { Sound } from './sound'
import { MAX_PASSAGE } from './spoken-text'

/** Passages fetched beyond the one playing: enough to bridge a slow answer, little to throw away when interrupted. */
const AHEAD = 2
/** Played again after a false interruption, so the sentence still makes sense. */
const REWIND_S = 0.4
/** Sound in hand before a passage starts, or goes on after running dry. */
const CUSHION_S = 0.3

/** A passage to fetch, with what was said just before it. */
export interface SpeechRequest {
  text: string
  previous: string
}

/** Where a download goes: `restart` before each attempt, then its bytes. */
export type SpeechSink = Pick<Sound, 'restart' | 'push'>

interface Passage {
  text: string
  /** Said on its own, whatever waits around it. */
  apart: boolean
  /** Null until its turn to be fetched. */
  sound: Sound | null
  aborter: AbortController
}

export interface SpeakerEvents {
  /** The passage being heard, or null once everything was said. */
  onPassage(text: string | null): void
  onError(error: unknown): void
}

/** Reads passages aloud, in order, each from its first words while the rest of it still downloads. */
export class Speaker {
  speed = 1
  /**
   * The provider counts requests rather than words: passages waiting for their turn are said in one
   * go, and only one ahead, to leave the others time to come.
   */
  thrifty = false
  private readonly output: GainNode
  private readonly analyser: AnalyserNode
  private readonly wave = new Float32Array(1024)
  private queue: Passage[] = []
  /** The chain fetching passages one after the other; a hush leaves it behind. */
  private chain: object | null = null
  /** Text of the passage fetched last. */
  private previous = ''
  /** Parts of the passage being heard, back to back, through a gain of their own that can fade them out. */
  private sources = new Set<AudioBufferSourceNode>()
  private fader: GainNode | null = null
  /** In the first passage: the first sample not scheduled yet. */
  private next = 0
  /** Since the last silence: this sample was heard at this time. */
  private anchor = { sample: 0, time: 0 }
  /** When what is scheduled ends. */
  private end = 0
  private held = false

  constructor(
    private readonly context: AudioContext,
    private readonly fetchSound: (request: SpeechRequest, signal: AbortSignal, sink: SpeechSink) => Promise<void>,
    private readonly events: SpeakerEvents,
  ) {
    this.output = context.createGain()
    this.analyser = context.createAnalyser()
    this.analyser.fftSize = 1024
    this.output.connect(this.analyser).connect(context.destination)
  }

  /** Something is being read, or about to be. */
  get busy(): boolean {
    return this.queue.length > 0
  }

  /** Sound is coming out right now. */
  get audible(): boolean {
    return this.sources.size > 0
  }

  /** `apart` keeps each of them from being said in one go with another: `onPassage` then tells when it alone is heard. */
  say(passages: string[], apart = false): void {
    if (passages.length === 0) return
    this.queue.push(...passages.map((text): Passage => ({ text, apart, sound: null, aborter: new AbortController() })))
    void this.load()
  }

  /** Silences the voice without forgetting where it was: someone may be interrupting. What comes meanwhile waits. */
  hold(): void {
    if (this.held) return
    this.held = true
    if (this.audible) {
      const { currentTime, sampleRate } = this.context
      const heard = this.anchor.sample + (currentTime - this.anchor.time) * sampleRate
      this.next = Math.max(0, Math.round(Math.min(heard, this.next) - REWIND_S * sampleRate))
    }
    this.silence()
  }

  /** Nobody is speaking any more: go on from where it stopped. */
  release(): void {
    if (!this.held) return
    this.held = false
    this.play()
  }

  /** Forgets everything left to say. */
  hush(): void {
    for (const passage of this.queue) passage.aborter.abort()
    this.queue = []
    this.chain = null
    this.previous = ''
    this.next = 0
    this.silence()
    this.events.onPassage(null)
  }

  /** How loud the voice is at this instant, for what moves with it on screen. */
  level(): number {
    if (!this.audible) return 0
    this.analyser.getFloatTimeDomainData(this.wave)
    return loudness(this.wave)
  }

  close(): void {
    this.hush()
    this.output.disconnect()
    this.analyser.disconnect()
  }

  private silence(): void {
    const { sources, fader, context } = this
    if (sources.size === 0) return
    this.sources = new Set()
    // A cut mid-wave clicks: fade over a few milliseconds, then stop.
    fader?.gain.setTargetAtTime(0, context.currentTime, 0.015)
    for (const source of sources) {
      source.onended = null
      source.stop(context.currentTime + 0.08)
    }
  }

  /** One passage at a time, so that each carries on the tone of the one before, and only a few ahead. */
  private async load(): Promise<void> {
    if (this.chain) return
    const chain = (this.chain = {})
    for (;;) {
      const next = this.queue.slice(0, (this.thrifty ? 1 : AHEAD) + 1).findIndex(({ sound }) => sound === null)
      if (next < 0) break
      if (this.thrifty) this.gather(next)
      await this.fetch(this.queue[next]!)
      if (this.chain !== chain) return
    }
    this.chain = null
  }

  /** Adds to a passage those waiting behind it, as long as it stays one a screen can show. */
  private gather(at: number): void {
    const passage = this.queue[at]!
    for (let next = this.queue[at + 1]; next && !passage.apart && !next.apart; next = this.queue[at + 1]) {
      const text = `${passage.text} ${next.text}`
      if (text.length > MAX_PASSAGE) return
      passage.text = text
      this.queue.splice(at + 1, 1)
    }
  }

  private async fetch(passage: Passage): Promise<void> {
    const { text, aborter } = passage
    const sound = (passage.sound = new Sound(this.context, this.speed, () => this.play()))
    const request = { text, previous: this.previous }
    this.previous = text
    try {
      await this.fetchSound(request, aborter.signal, {
        restart: () => {
          // The new recording has its own rhythm: the passage is heard again from its start.
          if (this.queue[0] === passage && this.next > 0) {
            this.silence()
            this.next = 0
          }
          sound.restart()
        },
        push: (chunk) => sound.push(chunk),
      })
      await sound.finish()
    } catch (err) {
      // One passage that cannot be read must not silence the next ones; it stays on screen.
      sound.end()
      if (!aborter.signal.aborted) this.events.onError(err)
    }
  }

  /** Sends whatever is ready of the first passage to the loudspeaker. Called whenever there may be more. */
  private play(): void {
    const { context, output } = this
    const { currentTime, sampleRate } = context
    const passage = this.queue[0]
    if (this.held || !passage?.sound) return
    const { sound } = passage
    const ready = sound.length - this.next

    if (!this.audible) {
      if (ready <= 0 && sound.complete) return this.advance()
      if (ready <= 0 || (ready < CUSHION_S * sampleRate && !sound.complete)) return
      // On a whole sample: between two, the browser would interpolate the parts and their joints.
      this.end = Math.ceil((currentTime + 0.005) * sampleRate) / sampleRate
      this.anchor = { sample: this.next, time: this.end }
      const fader = (this.fader = context.createGain())
      fader.gain.setValueAtTime(0, currentTime)
      fader.gain.setTargetAtTime(1, this.end, 0.008)
      fader.connect(output)
      this.events.onPassage(passage.text)
    }
    if (ready <= 0) return

    const buffer = context.createBuffer(1, ready, sampleRate)
    buffer.copyToChannel(sound.read(this.next, sound.length), 0)
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(this.fader!)
    source.onended = () => {
      this.sources.delete(source)
      this.play()
    }
    source.start(this.end)
    this.sources.add(source)
    this.next = sound.length
    this.end += ready / sampleRate
  }

  private advance(): void {
    this.next = 0
    this.queue.shift()
    void this.load()
    if (this.queue.length > 0) this.play()
    else this.events.onPassage(null)
  }
}

export type Cue = 'ready' | 'sent' | 'working' | 'failed'

/** Notes as frequency, start and length in seconds, and loudness. Soft: they come back all day. */
const CUES: Record<Cue, [number, number, number, number][]> = {
  ready: [[587.3, 0, 0.16, 0.07], [880, 0.09, 0.3, 0.07]],
  sent: [[880, 0, 0.12, 0.05], [698.5, 0.07, 0.2, 0.05]],
  working: [[440, 0, 0.5, 0.022], [659.3, 0.16, 0.6, 0.014]],
  failed: [[330, 0, 0.2, 0.08], [262, 0.14, 0.4, 0.08]],
}

/** What the screen would show, for someone not looking at it. */
export function playCue(context: AudioContext, cue: Cue): void {
  const now = context.currentTime + 0.01
  for (const [frequency, at, length, volume] of CUES[cue]) {
    const tone = context.createOscillator()
    const envelope = context.createGain()
    tone.type = 'sine'
    tone.frequency.value = frequency
    envelope.gain.setValueAtTime(0, now + at)
    envelope.gain.linearRampToValueAtTime(volume, now + at + 0.015)
    envelope.gain.exponentialRampToValueAtTime(0.0001, now + at + length)
    tone.connect(envelope).connect(context.destination)
    tone.start(now + at)
    tone.stop(now + at + length + 0.05)
  }
}
