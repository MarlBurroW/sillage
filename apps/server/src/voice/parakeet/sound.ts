import { badRequest } from '../../errors.js'

export interface Sound {
  samples: Float32Array
  rate: number
}

/** The samples of a 16-bit WAV file, what the interface records in. Channels are averaged. */
export function readWav(file: Buffer): Sound {
  const unreadable = () => badRequest('audio_format', 'Only 16-bit WAV recordings can be transcribed on this machine.')
  if (file.length < 12 || file.toString('latin1', 0, 4) !== 'RIFF' || file.toString('latin1', 8, 12) !== 'WAVE') throw unreadable()
  let format: { channels: number; rate: number } | null = null
  for (let at = 12; at + 8 <= file.length;) {
    const id = file.toString('latin1', at, at + 4)
    const start = at + 8
    const size = Math.min(file.readUInt32LE(at + 4), file.length - start)
    if (id === 'fmt ' && size >= 16) {
      const channels = file.readUInt16LE(start + 2)
      const rate = file.readUInt32LE(start + 4)
      if (file.readUInt16LE(start) !== 1 || file.readUInt16LE(start + 14) !== 16 || channels === 0 || rate === 0) throw unreadable()
      format = { channels, rate }
    }
    if (id === 'data' && format) {
      const { channels, rate } = format
      const samples = new Float32Array(Math.floor(size / 2 / channels))
      for (let i = 0; i < samples.length; i++) {
        let sum = 0
        for (let channel = 0; channel < channels; channel++) sum += file.readInt16LE(start + (i * channels + channel) * 2)
        samples[i] = sum / channels / 32_768
      }
      return { samples, rate }
    }
    at = start + size + (size % 2)
  }
  throw unreadable()
}

/** The model's memory grows with what it hears at once: a long dictation goes in pieces. */
const LONGEST_S = 30
const SHORTEST_S = 20
const WINDOW_S = 0.2

/** Pieces of at most 30 seconds, each cut at the quietest moment of its last ten: between two words. */
export function pieces({ samples, rate }: Sound): Float32Array[] {
  const cut: Float32Array[] = []
  const window = Math.round(WINDOW_S * rate)
  let from = 0
  while (samples.length - from > LONGEST_S * rate) {
    let best = from + LONGEST_S * rate
    let quietest = Infinity
    for (let at = from + SHORTEST_S * rate; at + window <= from + LONGEST_S * rate; at += window) {
      let energy = 0
      for (let i = at; i < at + window; i++) energy += samples[i]! ** 2
      if (energy < quietest) {
        quietest = energy
        best = at + (window >> 1)
      }
    }
    cut.push(samples.slice(from, best))
    from = best
  }
  cut.push(samples.slice(from))
  return cut
}
