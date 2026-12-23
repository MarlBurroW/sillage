import { translate } from '../i18n'
import { correctText } from '../stt'
import { keepAwake } from './awake'
import { BrowserEar } from './browser-ear'
import { EarError, type Ear } from './ear'
import { RecordingEar } from './recording-ear'
import type { ScribeOptions } from './scribe'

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

interface DictationOptions extends ScribeOptions {
  /** The browser listens, rather than the instance's provider. */
  browser: boolean
  /** The instance has a model to correct dictated text. */
  corrected: boolean
}

interface DictationEvents {
  onState(state: DictationState): void
  /** All the words so far. */
  onWords(words: string): void
  /** Already in the interface language. The words heard by then stay. */
  onError(message: string): void
}

/** One dictation, from the microphone to its text. It knows nothing of where the words go. */
export class Dictation {
  private state: DictationState = 'idle'
  private readonly ear: Ear
  private letSleep = () => {}
  private over = false

  constructor(private readonly options: DictationOptions, private readonly events: DictationEvents) {
    const onWords = (words: string) => { if (!this.over) events.onWords(words) }
    this.ear = options.browser ? new BrowserEar(options.language, onWords) : new RecordingEar(options, onWords)
  }

  /** Must run inside the tap that asked for it. */
  async start(): Promise<void> {
    // Browsers hide the microphone from pages served over plain HTTP: no permission was refused.
    if (!window.isSecureContext) return this.end(translate('composer.dictate.insecure'))
    this.set('starting')
    try {
      await this.ear.open(() => void this.finish())
    } catch (err) {
      if (!this.over) this.end(reasonOf(err))
      return
    }
    if (this.over) return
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
    let words: string
    try {
      words = await this.ear.finish()
    } catch (err) {
      if (!this.over) this.end(reasonOf(err))
      return
    }
    if (this.over) return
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
    this.ear.close()
  }

  /** The loudest moment since the last call, 0 to 1. */
  takeLevel(): number {
    return this.ear.takeLevel()
  }

  private release(): void {
    this.ear.release()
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

const reasonOf = (err: unknown): string => (err instanceof EarError ? err.message : translate('composer.dictate.failed'))
