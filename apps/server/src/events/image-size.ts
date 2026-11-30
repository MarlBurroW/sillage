/** Pixel size read from the first bytes of a PNG, GIF, WebP or JPEG; undefined for anything else. */
export function imageSize(data: Buffer): { width: number; height: number } | undefined {
  let width = 0, height = 0
  if (data.length >= 24 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    width = data.readUInt32BE(16); height = data.readUInt32BE(20)
  } else if (data.length >= 10 && /^GIF8[79]a$/.test(data.subarray(0, 6).toString())) {
    width = data.readUInt16LE(6); height = data.readUInt16LE(8)
  } else if (data.length >= 30 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') {
    const kind = data.toString('ascii', 12, 16)
    if (kind === 'VP8X') { width = 1 + data.readUIntLE(24, 3); height = 1 + data.readUIntLE(27, 3) }
    else if (kind === 'VP8 ') { width = data.readUInt16LE(26) & 0x3fff; height = data.readUInt16LE(28) & 0x3fff }
    else if (kind === 'VP8L' && data[20] === 0x2f) {
      const bits = data.readUInt32LE(21); width = (bits & 0x3fff) + 1; height = ((bits >>> 14) & 0x3fff) + 1
    }
  } else if (data[0] === 0xff && data[1] === 0xd8) {
    for (let offset = 2; offset + 9 < data.length;) {
      if (data[offset] !== 0xff) break
      const marker = data[offset + 1]!
      if (marker === 0xd9 || marker === 0xda) break
      const length = data.readUInt16BE(offset + 2)
      if (length < 2) break
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        height = data.readUInt16BE(offset + 5); width = data.readUInt16BE(offset + 7); break
      }
      offset += 2 + length
    }
  }
  return width > 0 && height > 0 ? { width, height } : undefined
}
