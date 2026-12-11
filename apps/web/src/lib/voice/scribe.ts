import type { SpokenLanguage } from '@sillage/protocol'
import { ApiRequestError } from '../api'
import { transcribe } from '../stt'
import { isPhantom } from './answers'
import { join, loudness } from './audio-math'
import { LiveEar } from './live-ear'
import { patiently } from './patience'
import { VAD_FRAME, VAD_RATE } from './silero'

const seconds = (value: number) => (value * VAD_RATE) / VAD_FRAME

/** Shorter than any word. */
const TOO_SHORT = seconds(0.25)
/** How long the live connection is left alone after it failed. */
const REST = seconds(10)
/** A long dictation is cut at a quiet moment, since what one recording may weigh is capped everywhere… */
const LONG = seconds(5 * 60)
/** … then wherever it is. */
const TOO_LONG = seconds(8 * 60)
const QUIET_LEVEL = 0.15
const QUIET = seconds(0.3)

/** A stretch of sound and its words. */
interface Part {
  frames: Float32Array[]
  text: string
  /** In the live connection; null when it is written from its recording. */
  turn: number | null
  /** Its last words are in, or never will be. */
  settled: Promise<void>
  settle: () => void
}

export interface ScribeOptions {
  /** The provider writes words as they are said. */
  live: boolean
  language: SpokenLanguage
  projectId?: string
}

/**
 * Writes down everything it hears until told to finish. Live where the provider can; what the
 * connection loses is written from its recording, like everything is elsewhere, so that a bad
 * network costs time and not words.
 */
export class Scribe {
  /** Why some of it could not be written. The words that came live before stay. */
  error: unknown = null
  private readonly ear: LiveEar | null
  private readonly parts: Part[] = []
  private quiet = 0
  private finishing = false
  private closed = false

  /** `onWords` is told all the words so far, each time they change. */
  constructor(private readonly options: ScribeOptions, private readonly onWords: (words: string) => void) {
    this.ear = options.live ? new LiveEar(options, {
      onPartial: (turn, text) => this.write(this.at(turn), text),
      onFinal: (turn, text) => {
        const part = this.at(turn)
        this.write(part, text)
        this.settle(part)
      },
      onLost: (turn) => this.lose(this.at(turn)),
    }) : null
    this.open(options.live)
  }

  hear(frame: Float32Array): void {
    const part = this.parts.at(-1)!
    part.frames.push(frame)
    if (part.turn !== null) this.ear!.hear(frame)
    this.quiet = loudness(frame) < QUIET_LEVEL ? this.quiet + 1 : 0
    const { length } = part.frames
    const enough = this.ear && part.turn === null ? REST : LONG
    if (length < enough || (this.quiet < QUIET && length < TOO_LONG)) return
    this.end(part)
    this.open(this.ear !== null)
  }

  /** Nothing more is said: all the words, once the last ones are in. */
  async finish(): Promise<string> {
    this.finishing = true
    this.end(this.parts.at(-1)!)
    await Promise.all(this.parts.map(({ settled }) => settled))
    this.close()
    return this.words()
  }

  /** Nothing more is wanted. */
  close(): void {
    this.closed = true
    this.ear?.close()
  }

  private words(): string {
    return this.parts.map(({ text }) => text).filter(Boolean).join(' ')
  }

  private at(turn: number): Part {
    return this.parts.find((part) => part.turn === turn)!
  }

  private open(live: boolean): void {
    let settle = () => {}
    const settled = new Promise<void>((resolve) => { settle = resolve })
    this.parts.push({ frames: [], text: '', turn: live ? this.ear!.begin() : null, settled, settle })
    this.quiet = 0
  }

  private end(part: Part): void {
    if (part.turn === null) void this.record(part)
    else this.ear!.commit(part.turn)
  }

  private write(part: Part, text: string): void {
    part.text = text.trim()
    this.onWords(this.words())
  }

  private settle(part: Part): void {
    // Its sound was only kept for want of its words.
    part.frames = []
    part.settle()
  }

  private lose(part: Part): void {
    if (this.closed) return
    part.turn = null
    // What follows goes on in a part of its own: live again at once, unless it did not give a word.
    if (!this.finishing && part === this.parts.at(-1)) this.open(part.text !== '')
    void this.record(part)
  }

  private async record(part: Part): Promise<void> {
    if (part.frames.length >= TOO_SHORT) {
      try {
        const text = await this.transcribed(join(part.frames))
        if (!this.closed) this.write(part, isPhantom(text) ? '' : text)
      } catch (err) {
        this.error ??= err
      }
    }
    this.settle(part)
  }

  /** The network has as long as they speak to come back, and a while after that. */
  private async transcribed(sound: Float32Array): Promise<string> {
    const { language, projectId } = this.options
    for (;;) {
      const last = this.finishing
      try {
        return await patiently(() => transcribe(sound, language, projectId), () => this.closed)
      } catch (err) {
        if (last || this.closed || err instanceof ApiRequestError) throw err
      }
    }
  }
}
