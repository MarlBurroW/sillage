const HEADER_BYTES = 44
/** What a file still being written gives as its size. */
const UNKNOWN = 0xffff_ffff

/** What turns bare 16-bit mono samples into a WAV file. A stream does not know its size yet. */
export function wavHeader(rate: number, bytes?: number): Buffer {
  const header = Buffer.alloc(HEADER_BYTES)
  header.write('RIFF', 0)
  header.writeUInt32LE(bytes === undefined ? UNKNOWN : HEADER_BYTES - 8 + bytes, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(rate, 24)
  header.writeUInt32LE(rate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(bytes ?? UNKNOWN, 40)
  return header
}
