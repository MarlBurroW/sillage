import { VAD_RATE } from './silero'

const PHASES = 64
/** Zero crossings kept on each side: enough to keep street rumble from folding into speech. */
const LOBES = 8

/** Microphone sound, at whatever rate the device runs, down to the 16 kHz speech models expect. */
export class Downsampler {
  private readonly ratio: number
  private readonly half: number
  private readonly table: Float32Array[]
  private history: Float32Array
  /** Position of the next output sample, in input samples from the start of `history`. */
  private position: number

  constructor(inputRate: number) {
    this.ratio = inputRate / VAD_RATE
    const scale = Math.max(1, this.ratio)
    this.half = Math.ceil(LOBES * scale)
    // Windowed sinc, one row per sub-sample offset, each summing to one.
    this.table = Array.from({ length: PHASES }, (_, phase) => {
      const taps = Float32Array.from({ length: this.half * 2 }, (_, index) => {
        const x = (index - this.half + 1 - phase / PHASES) / scale
        const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)
        return Math.abs(x) >= LOBES ? 0 : sinc * (0.5 + 0.5 * Math.cos((Math.PI * x) / LOBES))
      })
      const sum = taps.reduce((total, tap) => total + tap, 0)
      return taps.map((tap) => tap / sum)
    })
    this.history = new Float32Array(this.half)
    this.position = this.half
  }

  push(input: Float32Array): Float32Array {
    const source = new Float32Array(this.history.length + input.length)
    source.set(this.history)
    source.set(input, this.history.length)

    const output: number[] = []
    while (Math.floor(this.position) + this.half < source.length) {
      const base = Math.floor(this.position)
      const taps = this.table[Math.min(PHASES - 1, Math.round((this.position - base) * PHASES))]!
      let sum = 0
      for (let i = 0; i < taps.length; i++) sum += taps[i]! * source[base - this.half + 1 + i]!
      output.push(sum)
      this.position += this.ratio
    }
    const keep = Math.max(0, Math.floor(this.position) - this.half)
    this.history = source.slice(keep)
    this.position -= keep
    return Float32Array.from(output)
  }
}

/** 16-bit mono WAV: every transcription provider reads it, and it needs no encoder. */
export function encodeWav(samples: Float32Array, rate = VAD_RATE): Blob {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2))
  const text = (offset: number, value: string) => [...value].forEach((char, i) => view.setUint8(offset + i, char.charCodeAt(0)))
  text(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) {
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i]!)) * 0x7fff, true)
  }
  return new Blob([view.buffer], { type: 'audio/wav' })
}

/**
 * Speeds speech up or slows it down at the same pitch (WSOLA), as it arrives: windows are laid
 * closer or further apart, each shifted a little to line up with the wave already written. Done here
 * because not every provider has a speed, and the browser's own `playbackRate` changes the pitch.
 */
export class Stretcher {
  private readonly step: number
  private readonly hop: number
  private readonly reach: number
  private readonly fade: Float32Array
  private input = new Float32Array(0)
  /** In `input`: the window written last, and where the next one would go at this exact speed. */
  private from = 0
  private target = 0
  /** Second half of the last window: the next one fades in over it. */
  private tail: Float32Array | null = null

  constructor(rate: number, private readonly speed: number) {
    this.hop = Math.round(rate * 0.015)
    this.reach = Math.round(rate * 0.009)
    this.step = this.hop * speed
    this.fade = Float32Array.from({ length: this.hop }, (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * i) / this.hop))
  }

  push(samples: Float32Array): Float32Array {
    if (Math.abs(this.speed - 1) < 0.01) return samples
    this.input = join([this.input, samples])
    const written: Float32Array[] = []
    const { hop, reach, fade, input } = this
    if (!this.tail) {
      if (input.length < hop * 2) return new Float32Array(0)
      written.push(input.slice(0, hop))
      this.tail = input.slice(hop, hop * 2)
      this.target = this.step
    }
    for (;;) {
      const nominal = Math.round(this.target)
      if (nominal + reach + hop * 2 > input.length) break
      // What would naturally follow the window just written: the next one should look like it.
      const follow = this.from + hop
      let best = nominal
      let score = -Infinity
      for (let candidate = Math.max(0, nominal - reach); candidate <= nominal + reach; candidate += 2) {
        let sum = 0
        for (let i = 0; i < hop; i += 4) sum += input[candidate + i]! * input[follow + i]!
        if (sum > score) {
          score = sum
          best = candidate
        }
      }
      const { tail } = this
      written.push(Float32Array.from(tail, (sample, i) => sample * (1 - fade[i]!) + input[best + i]! * fade[i]!))
      this.tail = input.slice(best + hop, best + hop * 2)
      this.from = best
      this.target += this.step
    }
    // Nothing before these is read again.
    const spent = Math.max(0, Math.min(this.from + hop, Math.round(this.target) - reach))
    this.input = input.slice(spent)
    this.from -= spent
    this.target -= spent
    return join(written)
  }

  /** The end of the sound: what was waiting for what follows. */
  flush(): Float32Array {
    if (Math.abs(this.speed - 1) < 0.01) return new Float32Array(0)
    // Too short to be stretched at all.
    if (!this.tail && this.input.length < this.hop * 2) return this.input
    const rest = this.push(new Float32Array(this.reach + this.hop * 2))
    return this.tail ? join([rest, this.tail]) : rest
  }
}

/** Pieces of one sound, end to end. */
export function join(parts: readonly Float32Array[]): Float32Array<ArrayBuffer> {
  const whole = new Float32Array(parts.reduce((total, part) => total + part.length, 0))
  let at = 0
  for (const part of parts) {
    whole.set(part, at)
    at += part.length
  }
  return whole
}

/** Loudness of a passage of sound, 0 to 1, on a scale where ordinary speech fills most of it. */
export function loudness(samples: Float32Array): number {
  let sum = 0
  for (const sample of samples) sum += sample * sample
  return Math.min(1, Math.sqrt(Math.sqrt(sum / samples.length)) * 1.9)
}
