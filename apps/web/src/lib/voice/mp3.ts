/** Kilobits per second by header index, for layer III: MPEG 1, then MPEG 2 and 2.5. */
const BITRATES = [
  [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
]
/** MPEG 1 rates; version 2 halves them, 2.5 halves them again. */
const RATES = [44_100, 48_000, 32_000]

/**
 * Follows a file of sound while it downloads, to know how much of it can be decoded already:
 * browsers decode files, not streams.
 */
export interface Frames {
  /** Where the last whole frame ends. */
  readonly end: number
  /** Sound held by the whole frames. */
  readonly seconds: number
  /** `bytes` is everything received so far, from the start. */
  scan(bytes: Uint8Array): void
  /** What comes before `end`, as a file of its own. */
  file(bytes: Uint8Array, end: number): ArrayBuffer
}

/** Those of an MP3. Anything else has no frame here, and is decoded once complete. */
export class Mp3Frames implements Frames {
  end = 0
  seconds = 0
  private next = 0

  scan(bytes: Uint8Array): void {
    if (this.next === 0 && bytes.length >= 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
      // An ID3 tag: its size leaves out its own ten bytes, seven bits per byte.
      this.next = 10 + (bytes[6]! << 21 | bytes[7]! << 14 | bytes[8]! << 7 | bytes[9]!)
    }
    for (;;) {
      const frame = frameAt(bytes, this.next)
      if (!frame || this.next + frame.length > bytes.length) return
      this.next += frame.length
      this.end = this.next
      this.seconds += frame.seconds
    }
  }

  file(bytes: Uint8Array, end: number): ArrayBuffer {
    return bytes.slice(0, end).buffer
  }
}

function frameAt(bytes: Uint8Array, at: number): { length: number; seconds: number } | null {
  if (at + 4 > bytes.length || bytes[at] !== 0xff || (bytes[at + 1]! & 0xe0) !== 0xe0) return null
  const version = (bytes[at + 1]! >> 3) & 3
  const layer = (bytes[at + 1]! >> 1) & 3
  const bitrate = BITRATES[version === 3 ? 0 : 1]![(bytes[at + 2]! >> 4) - 1]
  const base = RATES[(bytes[at + 2]! >> 2) & 3]
  if (version === 1 || layer !== 1 || !bitrate || !base) return null
  const rate = version === 3 ? base : version === 2 ? base / 2 : base / 4
  const samples = version === 3 ? 1152 : 576
  const padding = (bytes[at + 2]! >> 1) & 1
  return { length: Math.floor((samples / 8) * bitrate * 1000 / rate) + padding, seconds: samples / rate }
}
