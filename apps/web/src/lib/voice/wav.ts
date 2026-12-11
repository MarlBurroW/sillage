import type { Frames } from './mp3'

const HEADER = 44

/** A WAV file, whatever it holds. */
export function isWav(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
}

/**
 * The same for 16-bit mono samples behind a plain header, which the server puts before those of a
 * provider that only gives samples. Any other WAV has no frame here, and is decoded once complete.
 */
export class WavFrames implements Frames {
  end = 0
  seconds = 0
  /** What the header says its sound weighs: more than there will ever be when it was not known yet. */
  private declared = 0

  scan(bytes: Uint8Array): void {
    if (bytes.length < HEADER) return
    const view = new DataView(bytes.buffer, bytes.byteOffset, HEADER)
    // Samples, one channel, two bytes each, and nothing between this and the sound.
    if (view.getUint32(16, true) !== 16 || view.getUint32(20, true) !== 0x1_0001 || view.getUint16(34, true) !== 16 || view.getUint32(36) !== 0x6461_7461) return
    this.declared = view.getUint32(40, true)
    const sound = Math.min(this.declared, bytes.length - HEADER) & ~1
    this.end = HEADER + sound
    this.seconds = sound / 2 / view.getUint32(24, true)
  }

  /** Its sizes set right: browsers trust the header, and a file still being written has none to give. */
  file(bytes: Uint8Array, end: number): ArrayBuffer {
    const { buffer } = bytes.slice(0, end)
    if (this.end > 0) {
      const view = new DataView(buffer)
      view.setUint32(4, end - 8, true)
      view.setUint32(40, Math.min(this.declared, end - HEADER), true)
    }
    return buffer
  }
}
