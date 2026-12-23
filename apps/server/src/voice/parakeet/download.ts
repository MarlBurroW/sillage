import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import type { Download } from './release.js'

const unzip = promisify(gunzip)

/**
 * Fetches one file into `root`, unless it is already there. What an interrupted download left is
 * carried on with: the model weighs 650 MB, and a slow connection may never bring it in one go.
 * `received` is told how much of this file is here.
 */
export async function fetchFile(root: string, file: Download, received: (bytes: number) => void, signal: AbortSignal): Promise<void> {
  const target = join(root, file.path)
  // Only ever put in place whole and verified.
  if (await stat(target).then(() => true, () => false)) {
    received(file.bytes)
    return
  }
  const partial = `${target}.part`
  await mkdir(dirname(target), { recursive: true })

  let hash = createHash(file.digest.algorithm)
  let bytes = await stat(partial).then(({ size }) => size, () => 0)
  if (bytes > file.bytes) bytes = 0
  if (bytes > 0) await pipeline(createReadStream(partial), async (chunks: AsyncIterable<Buffer>) => { for await (const chunk of chunks) hash.update(chunk) }, { signal })

  if (bytes < file.bytes) {
    const response = await fetch(file.url, { signal, headers: bytes > 0 ? { range: `bytes=${bytes}-` } : {} })
    if (!response.ok || !response.body) throw new Error(`${new URL(file.url).host}: HTTP ${response.status}`)
    if (response.status !== 206) {
      bytes = 0
      hash = createHash(file.digest.algorithm)
    }
    received(bytes)
    const body = response.body
    await pipeline(async function* () {
      for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
        bytes += chunk.byteLength
        if (bytes > file.bytes) throw new Error(`${file.path} is longer than expected`)
        hash.update(chunk)
        received(bytes)
        yield chunk
      }
    }, createWriteStream(partial, { flags: bytes > 0 ? 'a' : 'w' }), { signal })
    // Kept for next time: a connection closed early is not a wrong file.
    if (bytes < file.bytes) throw new Error(`${new URL(file.url).host}: connection closed`)
  }
  if (hash.digest(file.digest.encoding) !== file.digest.value) {
    await rm(partial, { force: true })
    throw new Error(`${file.path} does not match its digest`)
  }
  received(file.bytes)
  if (!file.archive) return rename(partial, target)

  const folder = `${target}.unpacked`
  await rm(folder, { recursive: true, force: true })
  await unpack(await readFile(partial), folder)
  await rename(folder, target)
  await rm(partial, { force: true })
}

const BLOCK = 512

/** An npm archive's files: plain ones under `package/`. No `tar` on the machine is needed, Windows included. */
export async function unpack(archive: Buffer, folder: string): Promise<void> {
  const tar = await unzip(archive)
  const text = (from: number, length: number) => tar.toString('utf8', from, from + length).replace(/\0.*$/s, '')
  for (let at = 0; at + BLOCK <= tar.length && tar[at] !== 0;) {
    const size = Number.parseInt(text(at + 124, 12).trim() || '0', 8)
    const type = text(at + 156, 1)
    const prefix = text(at + 345, 155)
    const name = (prefix ? `${prefix}/` : '') + text(at, 100)
    const start = at + BLOCK
    at = start + Math.ceil(size / BLOCK) * BLOCK
    if (type !== '' && type !== '0') continue
    const path = join(folder, ...name.split('/').slice(1))
    if (!path.startsWith(folder + sep)) throw new Error(`Unexpected path in the archive: ${name}`)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, tar.subarray(start, start + size))
  }
}
