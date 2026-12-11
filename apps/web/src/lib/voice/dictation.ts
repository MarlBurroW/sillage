import { ApiRequestError } from '../api'
import { translate } from '../i18n'
import { correctText } from '../stt'
import { loudness } from './audio-math'
import { keepAwake } from './awake'
import { openMicrophone, type Microphone } from './microphone'
import { Scribe, type ScribeOptions } from './scribe'

export type DictationState =
  | 'idle'
  /** The browser may be asking for the microphone. */
  | 'starting'
  | 'recording'
  /** Waiting for the last words, or for all of them where they are not written live. */
  | 'transcribing'
  /** The words are in; a chat model sets its spellings right. */
  | 'correcting'

/** The last syllable is still on its way when the button is pressed, from a Bluetooth headset most of all. */
const TAIL_MS = 200
/** A correction takes about a second. After this, the words do as they are. */
const CORRECTION_MS = 30_000

export interface DictationOptions extends ScribeOptions {
  /** The instance has a model to correct dictated text. */
  corrected: boolean
}

export interface DictationEvents {
  onState(state: DictationState): void
  /** All the words so far. */
  onWords(words: string): void
  /** Already in the interface language. The words heard by then stay. */
  onError(message: string): void
}

/** One dictation, from the microphone to its text. It knows nothing of where the words go. */
export class Dictation {
  private state: DictationState = 'idle'
  private readonly scribe: Scribe
  private context: AudioContext | null = null
  private microphone: Microphone | null = null
  private letSleep = () => {}
  private peak = 0
  private over = false

  constructor(private readonly options: DictationOptions, private readonly events: DictationEvents) {
    this.scribe = new Scribe(options, (words) => { if (!this.over) events.onWords(words) })
  }

  /** Must run inside the tap that asked for it. */
  async start(): Promise<void> {
    // Browsers hide the microphone from pages served over plain HTTP: no permission was refused.
    if (!window.isSecureContext) return this.end(translate('composer.dictate.insecure'))
    this.set('starting')
    // Created and resumed before awaiting anything: afterwards the tap no longer counts, and mobile
    // Safari and Chrome Android leave the sound suspended.
    const context = new AudioContext()
    this.context = context
    void context.resume().catch(() => {})
    try {
      this.microphone = await openMicrophone(context, (frame) => this.hear(frame), () => void this.finish())
    } catch {
      if (!this.over) this.end(translate('composer.dictate.denied'))
      return
    }
    if (this.over) return this.release()
    // A phone call or another app takes the sound away: what was said by then is kept.
    context.onstatechange = () => { if (context.state !== 'running') void this.finish() }
    this.letSleep = keepAwake()
    this.set('recording')
  }

  /** The person is done: the words settle, then it is over. */
  async finish(): Promise<void> {
    if (this.state !== 'recording') return
    this.set('transcribing')
    await new Promise((resolve) => setTimeout(resolve, TAIL_MS))
    this.release()
    if (this.over) return
    const words = await this.scribe.finish()
    if (this.over) return
    const { error } = this.scribe
    if (error) return this.end(error instanceof ApiRequestError ? error.message : translate('composer.dictate.failed'))
    if (words && this.options.corrected) {
      this.set('correcting')
      const { language, projectId } = this.options
      const corrected = await Promise.race([
        correctText({ text: words, language, projectId }).catch(() => words),
        new Promise<string>((resolve) => setTimeout(resolve, CORRECTION_MS, words)),
      ])
      if (this.over) return
      if (corrected !== words) this.events.onWords(corrected)
    }
    this.end()
  }

  /** The words do as they are: no more waiting for their correction. */
  hurry(): void {
    if (this.state === 'correcting') this.end()
  }

  /** Nobody wants the words any more: the microphone closes, and nothing is told. */
  cancel(): void {
    this.over = true
    this.release()
    this.scribe.close()
  }

  /** The loudest moment since the last call, 0 to 1. */
  takeLevel(): number {
    const { peak } = this
    this.peak = 0
    return peak
  }

  private hear(frame: Float32Array): void {
    this.peak = Math.max(this.peak, loudness(frame))
    this.scribe.hear(frame)
  }

  private release(): void {
    this.microphone?.stop()
    this.microphone = null
    if (this.context) this.context.onstatechange = null
    void this.context?.close().catch(() => {})
    this.context = null
    this.letSleep()
    this.letSleep = () => {}
  }

  private end(error?: string): void {
    this.cancel()
    if (error) this.events.onError(error)
    this.state = 'idle'
    this.events.onState('idle')
  }

  private set(state: DictationState): void {
    this.state = state
    if (!this.over) this.events.onState(state)
  }
}
