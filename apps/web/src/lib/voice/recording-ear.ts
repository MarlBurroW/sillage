import { ApiRequestError } from '../api'
import { translate } from '../i18n'
import { loudness } from './audio-math'
import { EarError, type Ear } from './ear'
import { openMicrophone, type Microphone } from './microphone'
import { Scribe, type ScribeOptions } from './scribe'

/** Records the microphone, for the instance's provider to write down. */
export class RecordingEar implements Ear {
  private readonly scribe: Scribe
  private context: AudioContext | null = null
  private microphone: Microphone | null = null
  private peak = 0
  private closed = false

  constructor(options: ScribeOptions, onWords: (words: string) => void) {
    this.scribe = new Scribe(options, onWords)
  }

  async open(onLost: () => void): Promise<void> {
    // Created and resumed before awaiting anything: afterwards the tap no longer counts, and mobile
    // Safari and Chrome Android leave the sound suspended.
    const context = new AudioContext()
    this.context = context
    void context.resume().catch(() => {})
    try {
      this.microphone = await openMicrophone(context, (frame) => this.hear(frame), onLost)
    } catch {
      throw new EarError(translate('composer.dictate.denied'))
    }
    if (this.closed) return this.release()
    // A phone call or another app takes the sound away: what was said by then is kept.
    context.onstatechange = () => { if (context.state !== 'running') onLost() }
  }

  release(): void {
    this.microphone?.stop()
    this.microphone = null
    if (this.context) this.context.onstatechange = null
    void this.context?.close().catch(() => {})
    this.context = null
  }

  async finish(): Promise<string> {
    const words = await this.scribe.finish()
    const { error } = this.scribe
    if (error) throw new EarError(error instanceof ApiRequestError ? error.message : translate('composer.dictate.failed'))
    return words
  }

  close(): void {
    this.closed = true
    this.release()
    this.scribe.close()
  }

  takeLevel(): number {
    const { peak } = this
    this.peak = 0
    return peak
  }

  private hear(frame: Float32Array): void {
    this.peak = Math.max(this.peak, loudness(frame))
    this.scribe.hear(frame)
  }
}
