import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createReadStream, createWriteStream } from 'node:fs'
import { chmod, mkdir, open, realpath, rename, stat } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { crc32, createGunzip, createInflateRaw } from 'node:zlib'
import { extract } from 'tar'
import { resolveBinary } from '../agents/cli-binary.js'
import { DomainError } from '../errors.js'
import { stopProcess } from '../platform/process-tree.js'

/** A download that is not what the registry says, or that would do more than fill its own folder. */
export const archiveRefused = (reason: string) =>
  new DomainError('agent_archive_refused', `Sillage refused this download, and installed nothing. ${reason}`, { params: { reason } })

/** What an archive may hold. The heaviest of the registry opens to 500 MB. */
export const ARCHIVE_LIMITS = { entries: 20_000, bytes: 2 * 1024 ** 3 }
type Limits = typeof ARCHIVE_LIMITS

/** The first bytes of a file say what it is; its address may end in a query or have no extension. */
const FORMATS = {
  zip: ['504b0304'],
  gzip: ['1f8b'],
  bzip2: ['425a68'],
  // ELF, PE, a script, then Mach-O: 32 and 64 bits, both byte orders, universal.
  program: ['7f454c46', '4d5a', '2321', 'feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', 'cafebabe'],
}

type Format = keyof typeof FORMATS

async function bytesAt(file: string, position: number, length: number): Promise<Buffer> {
  const handle = await open(file)
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, position)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

/** Enough for its format and its first line. */
const startOf = (file: string) => bytesAt(file, 0, 1024)

function formatOf(start: Buffer): Format | undefined {
  const hex = start.toString('hex', 0, 4)
  return (Object.keys(FORMATS) as Format[]).find((format) => FORMATS[format].some((magic) => hex.startsWith(magic)))
}

/**
 * How a command runs, read from its file: an install script may have put a native program in place of a
 * `.js` launcher. A first line decides; when it names Node, this one runs the file, with the options it gives.
 */
export async function runnerOf(file: string): Promise<{ run: 'node' | 'direct'; nodeArgs: string[] }> {
  const start = await startOf(file)
  const [line] = start.toString('latin1').split('\n', 1)
  if (line!.startsWith('#!')) {
    const [node, options] = /[\s/]node(?:\.exe)?(?:\s(.*))?$/.exec(line!.trimEnd()) ?? []
    return { run: node ? 'node' : 'direct', nodeArgs: options?.split(/\s+/) ?? [] }
  }
  return { run: formatOf(start) !== 'program' && /\.[cm]?js$/i.test(file) ? 'node' : 'direct', nodeArgs: [] }
}

/** A path a third party wrote, with `/` or `\`, as one that stays inside the folder it is joined to. */
export function insidePath(path: string): string {
  const parts = path.split(/[\\/]/)
  // Windows drops the dots and spaces that end a name, so that `.. ` is `..` there, and `a:b` is not the file it reads as.
  if (/^[\\/]/.test(path) || /[:\0]/.test(path) || parts.some((part) => part !== '.' && /^[. ]+$/.test(part))) {
    throw archiveRefused(`It holds a path that leaves its folder: ${path}`)
  }
  return parts.filter((part) => part !== '' && part !== '.').join('/')
}

/** `path` with its links followed, when that is strictly inside `folder`; null when it is not, or does not exist. */
export async function realInside(folder: string, path: string): Promise<string | null> {
  const [root, real] = await Promise.all([realpath(folder), realpath(path)]).catch(() => [])
  return root && real?.startsWith(root + sep) ? real : null
}

/**
 * Puts what was downloaded in `folder`, an empty one: the files of an archive, or a program under the name
 * `command` gives it. Returns the path of that command there. `file` is used up.
 */
export async function unpack(file: string, folder: string, command: string, signal: AbortSignal, limits: Limits = ARCHIVE_LIMITS): Promise<string> {
  const program = insidePath(command)
  const format = formatOf(await startOf(file))
  try {
    if (format === 'zip') await unzip(file, folder, limits, signal)
    else if (format === 'gzip') await untar(gunzip(file), folder, limits, signal)
    else if (format === 'bzip2') await bunzip(file, (tar) => untar(tar, folder, limits, signal))
    else if (format === 'program') {
      await mkdir(dirname(join(folder, program)), { recursive: true })
      await rename(file, join(folder, program))
    } else throw archiveRefused('It is neither an archive nor a program Sillage knows.')
  } catch (err) {
    signal.throwIfAborted()
    const { message, syscall, errno } = err as NodeJS.ErrnoException
    // A refusal, or the system's own (`tar` gives a call to some of its errors, but no number).
    // The rest is a library that could not read a third party's file.
    if (err instanceof DomainError || (syscall && errno)) throw err
    throw archiveRefused(`It cannot be opened: ${message}`)
  }
  const real = await realInside(folder, join(folder, program))
  if (!real || !(await stat(real)).isFile()) throw archiveRefused(`It does not hold the command the registry names: ${command}`)
  // Some are packed on Windows, which gives no file that permission.
  await chmod(real, 0o755)
  return program
}

/** Refuses the archive that would open to more than `limits`, whatever its own index says. */
function gauge(limits: Limits) {
  const folders = new Set<string>()
  let entries = 0
  let bytes = 0
  const one = () => { if (++entries > limits.entries) throw archiveRefused(`It holds more than ${limits.entries} files.`) }
  return {
    entry: (path: string) => {
      if (!path.endsWith('/')) one()
      // Each folder once, among those on its way too, which an archive does not have to list.
      for (let at = path.lastIndexOf('/'); at > 0 && !folders.has(path.slice(0, at)); at = path.lastIndexOf('/', at - 1)) {
        folders.add(path.slice(0, at))
        one()
      }
    },
    data: (chunk: Uint8Array) => { if ((bytes += chunk.byteLength) > limits.bytes) throw archiveRefused(`It opens to more than ${limits.bytes} bytes.`) },
  }
}

/**
 * `strict` makes an error of all that `tar` would otherwise correct or skip: an absolute path, `..`, a link that
 * leaves the folder, a file written through a link, a device. Owners and special bits are never taken over.
 */
async function untar(source: Readable, folder: string, limits: Limits, signal: AbortSignal): Promise<void> {
  const { entry: counted, data } = gauge(limits)
  await pipeline(source, async (chunks: AsyncIterable<Buffer>) => {
    const read = (async function* () {
      for await (const chunk of chunks) {
        data(chunk)
        yield chunk
      }
    })()
    await extract({
      cwd: folder,
      strict: true,
      preserveOwner: false,
      // Without a `return`: `tar` leaves at the mark that ends an archive, and would close a source that may still
      // write. bzip2 dies of it, as of a damaged file.
      input: { [Symbol.asyncIterator]: () => ({ next: () => read.next() }) },
      onEntry: ({ path }) => counted(path),
    })
    while (!(await read.next()).done);
  }, { signal })
}

function gunzip(file: string): Readable {
  const opened = createGunzip()
  createReadStream(file).on('error', (err) => opened.destroy(err)).pipe(opened)
  return opened
}

/** Node has no bzip2: the system's program opens it. */
async function bunzip(file: string, read: (tar: Readable) => Promise<void>): Promise<void> {
  const program = resolveBinary('bzip2')
  if (!program) throw archiveRefused('Opening it takes bzip2, which is not on this machine.')
  const child = spawn(program, ['-dc', file], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
  const closed = once(child, 'close')
  // Read below, unless the archive is refused first.
  closed.catch(() => {})
  try {
    await read(child.stdout)
    const [code] = await closed as [number | null]
    if (code !== 0) throw damaged()
  } finally {
    await stopProcess(child)
  }
}

/** The marks of a zip: of its end, of a file in its index, and of that file itself. */
const ZIP_END = Buffer.from('504b0506', 'hex')
const ZIP_LISTED = Buffer.from('504b0102', 'hex')
const ZIP_FILE = Buffer.from('504b0304', 'hex')
/** An entry takes a hundred bytes of it. */
const MAX_INDEX_BYTES = 32 * 1024 ** 2

const damaged = () => archiveRefused('It is damaged.')

/** What the index of a zip says of each file. It alone knows where one ends: a file may hold a whole zip. */
async function* zipIndex(file: string): AsyncGenerator<{ name: string; method: number; crc: number; packed: number; size: number; offset: number }> {
  // At the end, before a comment of 64 KB at most.
  const { size } = await stat(file)
  const tail = await bytesAt(file, Math.max(0, size - 65_557), 65_557)
  const end = tail.subarray(Math.max(0, tail.lastIndexOf(ZIP_END)))
  if (end.length < 22 || end.indexOf(ZIP_END) !== 0) throw damaged()
  const length = end.readUInt32LE(12)
  if (length > MAX_INDEX_BYTES) throw archiveRefused(`Its index weighs more than ${MAX_INDEX_BYTES} bytes.`)
  let rest = await bytesAt(file, end.readUInt32LE(16), length)
  for (let left = end.readUInt16LE(10); left > 0; left--) {
    if (rest.length < 46 || rest.indexOf(ZIP_LISTED) !== 0) throw damaged()
    const nameEnd = 46 + rest.readUInt16LE(28)
    yield {
      name: rest.toString(rest.readUInt16LE(8) & 0x800 ? 'utf8' : 'latin1', 46, nameEnd),
      method: rest.readUInt16LE(10), crc: rest.readUInt32LE(16), packed: rest.readUInt32LE(20), size: rest.readUInt32LE(24), offset: rest.readUInt32LE(42),
    }
    rest = rest.subarray(nameEnd + rest.readUInt16LE(30) + rest.readUInt16LE(32))
  }
}

/** What a zip says of links and permissions is left unread: a link becomes a file that holds its target, and every file can run. */
async function unzip(file: string, folder: string, limits: Limits, signal: AbortSignal): Promise<void> {
  const { entry: counted, data } = gauge(limits)
  for await (const { name, method, crc, packed, size, offset } of zipIndex(file)) {
    const isFolder = /[\\/]$/.test(name)
    const inside = insidePath(name)
    counted(isFolder ? `${inside}/` : inside)
    const path = join(folder, inside)
    if (isFolder) {
      await mkdir(path, { recursive: true })
      continue
    }
    if (method !== 0 && method !== 8) throw archiveRefused(`Its files are compressed in a way Sillage does not read: ${method}`)
    const header = await bytesAt(file, offset, 30)
    if (header.length < 30 || header.indexOf(ZIP_FILE) !== 0) throw damaged()
    const start = offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28)
    await mkdir(dirname(path), { recursive: true })
    const read = { bytes: 0, crc: 0 }
    await pipeline(
      packed > 0 ? createReadStream(file, { start, end: start + packed - 1 }) : Readable.from([]),
      method === 8 ? createInflateRaw() : new PassThrough(),
      async function* (chunks: AsyncIterable<Buffer>) {
        for await (const chunk of chunks) {
          data(chunk)
          read.bytes += chunk.byteLength
          read.crc = crc32(chunk, read.crc)
          yield chunk
        }
      },
      // One that is there already is refused: two names may differ by their case only.
      createWriteStream(path, { flags: 'wx', mode: 0o755 }),
      { signal },
    )
    if (read.bytes !== size || read.crc !== crc) throw damaged()
  }
}
