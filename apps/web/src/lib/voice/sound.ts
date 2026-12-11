import { Stretcher } from './audio-math'
import { Mp3Frames, type Frames } from './mp3'
import { isWav, WavFrames } from './wav'

/** Sound to have before decoding for the first time: below, its few words would stop and start. */
const FIRST_S = 0.35
/** Each decoding starts over from the beginning: spaced out this way, they cost less than three whole ones. */
const GROWTH = 1.6
/** The last frames of a prefix miss what follows them, and come out wrong. */
const MARGIN_S = 0.06

/**
 * A passage as it downloads: samples at the context's own rate, playable long before its end. A
 * browser that refuses to decode a beginning, or a format without frames, only waits for the whole.
 */
export class Sound {
  /** Samples ready to be played. */
  length = 0
  /** No more will come. */
  complete = false

  private samples = new Float32Array(0)
  private bytes = new Uint8Array(16_384)
  private received = 0
  private frames: Frames = new Mp3Frames()
  private stretcher: Stretcher
  /** Samples of the original already passed on. */
  private taken = 0
  private next = FIRST_S
  private decoding: Promise<void> = Promise.resolve()
  private busy = false
  /** Distinguishes a download from the one that replaced it. */
  private attempt = 0

  constructor(private readonly context: AudioContext, private readonly speed: number, private readonly onGrow: () => void) {
    this.stretcher = new Stretcher(context.sampleRate, speed)
  }

  /** The download starts, or starts over: a second request says the same words in another way. */
  restart(): void {
    this.attempt++
    this.length = 0
    this.received = 0
    this.taken = 0
    this.next = FIRST_S
    this.frames = new Mp3Frames()
    this.stretcher = new Stretcher(this.context.sampleRate, this.speed)
  }

  push(chunk: Uint8Array): void {
    if (this.received + chunk.length > this.bytes.length) {
      const larger = new Uint8Array(Math.max(this.bytes.length * 2, this.received + chunk.length))
      larger.set(this.bytes.subarray(0, this.received))
      this.bytes = larger
    }
    this.bytes.set(chunk, this.received)
    this.received += chunk.length
    const received = this.bytes.subarray(0, this.received)
    if (this.frames instanceof Mp3Frames && isWav(received)) this.frames = new WavFrames()
    this.frames.scan(received)
    this.decodeMore()
  }

  /** Everything was received: resolves once its last sample is ready. */
  async finish(): Promise<void> {
    await this.decoding
    if (this.received > 0) await this.decode(this.received, true)
    this.end()
  }

  /** What was received is all there will be. */
  end(): void {
    this.complete = true
    this.onGrow()
  }

  read(from: number, to: number): Float32Array<ArrayBuffer> {
    return this.samples.slice(from, to)
  }

  private decodeMore(): void {
    const { end, seconds } = this.frames
    if (this.busy || this.complete || seconds < this.next) return
    this.next = seconds * GROWTH
    this.busy = true
    const { attempt } = this
    this.decoding = this.decode(end, false)
      .catch(() => { if (attempt === this.attempt) this.next = Infinity })
      .then(() => {
        this.busy = false
        this.decodeMore()
      })
  }

  private async decode(end: number, last: boolean): Promise<void> {
    const { attempt } = this
    // A copy: decoding takes its buffer away.
    const decoded = (await this.context.decodeAudioData(this.frames.file(this.bytes, end))).getChannelData(0)
    if (attempt !== this.attempt) return
    const usable = last ? decoded.length : decoded.length - Math.round(MARGIN_S * this.context.sampleRate)
    if (usable > this.taken) {
      this.append(this.stretcher.push(decoded.subarray(this.taken, usable)))
      this.taken = usable
    }
    if (last) this.append(this.stretcher.flush())
    this.onGrow()
  }

  private append(fresh: Float32Array): void {
    if (this.length + fresh.length > this.samples.length) {
      const larger = new Float32Array(Math.max(this.samples.length * 2, this.length + fresh.length))
      larger.set(this.samples.subarray(0, this.length))
      this.samples = larger
    }
    this.samples.set(fresh, this.length)
    this.length += fresh.length
  }
}
