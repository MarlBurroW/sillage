export interface TarEntry { name: string; body?: string | Buffer; mode?: number; link?: string; type?: 'file' | 'hard link' | 'link' | 'device' | 'folder' | 'fifo'; size?: number }
const TYPES = { file: '0', 'hard link': '1', link: '2', device: '3', folder: '5', fifo: '6' }

/** An archive written by hand: no library would write some of these. */
export function tar(...entries: TarEntry[]): Buffer {
  const blocks = entries.flatMap(({ name, body = '', mode = 0o755, link = '', type = link ? 'link' : 'file', size }) => {
    const data = Buffer.from(body)
    const header = Buffer.alloc(512)
    const octal = (value: number, at: number, length: number) => header.write(`${value.toString(8).padStart(length - 1, '0')}\0`, at)
    header.write(name)
    octal(mode, 100, 8)
    octal(0, 108, 8)
    octal(0, 116, 8)
    octal(size ?? data.length, 124, 12)
    octal(0, 136, 12)
    header.write('        ', 148)
    header.write(TYPES[type], 156)
    header.write(link, 157)
    header.write('ustar\x0000', 257)
    octal(header.reduce((sum, byte) => sum + byte, 0), 148, 7)
    return [header, data, Buffer.alloc((512 - (data.length % 512)) % 512)]
  })
  return Buffer.concat([...blocks, Buffer.alloc(1024)])
}
