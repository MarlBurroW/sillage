import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { imageSize } from './image-size.js'

/**
 * Images out of the journal. Tool results carried every screenshot, generated image and viewed
 * file as base64, often twice (Claude keeps the same bytes in `payload` and `raw`): on the first
 * instance measured, 27 of the journal's 51 GB. They now live once per content in
 * `<data>/journal-media/<2 hex>/<sha256>`, and the stored JSON carries a marker in place of the
 * base64 text.
 *
 * Readers never see the marker: `EventLog` restores the base64 before parsing, so thread replay,
 * lazy bodies, exports, diffs and Claude forks read the same JSON as before. A journal stays the
 * authority on what happened (invariant I2); only where its image bytes sit has changed.
 */

/** Followed by the 64 hex characters of the SHA-256 of the decoded bytes. */
export const MEDIA_MARKER = 'sillage-media:sha256:'
const MARKER_PATTERN = /sillage-media:sha256:([0-9a-f]{64})/g

/** Small images (icons, 1 px placeholders) cost less inline than a file and a reference. */
const MIN_BASE64_LENGTH = 4096
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/
const DATA_URL = /^data:(image\/[a-z0-9.+-]+);base64,/i

export class JournalMedia {
  constructor(readonly dir: string) {}

  path(hash: string): string {
    return join(this.dir, hash.slice(0, 2), hash)
  }

  /** Writes the bytes unless the same content is already stored; returns their hash. */
  store(bytes: Buffer): string {
    const hash = createHash('sha256').update(bytes).digest('hex')
    const target = this.path(hash)
    if (!existsSync(target)) {
      mkdirSync(join(this.dir, hash.slice(0, 2)), { recursive: true })
      // Written aside then renamed: a crash never leaves a truncated file under a valid name.
      const temporary = `${target}.${process.pid}.tmp`
      writeFileSync(temporary, bytes)
      renameSync(temporary, target)
    }
    return hash
  }

  read(hash: string): Buffer | null {
    try { return readFileSync(this.path(hash)) } catch { return null }
  }

  /**
   * Copy of `value` with large base64 images replaced by markers, and the hashes it now refers
   * to. Only the branches holding an image are copied; the rest is shared with the input, which
   * stays untouched for live subscribers.
   */
  externalize<T>(value: T): { value: T; hashes: string[] } {
    const hashes = new Set<string>()
    const replace = (base64: string): string | null => {
      if (base64.length < MIN_BASE64_LENGTH || !BASE64.test(base64)) return null
      const hash = this.store(Buffer.from(base64, 'base64'))
      hashes.add(hash)
      return MEDIA_MARKER + hash
    }
    const walk = (node: unknown): unknown => {
      if (typeof node === 'string') {
        const url = DATA_URL.exec(node)
        if (!url) return node
        const marker = replace(node.slice(url[0].length))
        return marker ? url[0] + marker : node
      }
      if (Array.isArray(node)) {
        let copy: unknown[] | null = null
        node.forEach((item, index) => {
          const next = walk(item)
          if (next !== item) (copy ??= [...node])[index] = next
        })
        return copy ?? node
      }
      if (!node || typeof node !== 'object') return node
      const record = node as Record<string, unknown>
      let copy: Record<string, unknown> | null = null
      // Anthropic content blocks: { type: 'base64', media_type, data }, in payloads and raw lines.
      if (record.type === 'base64' && typeof record.data === 'string') {
        const marker = replace(record.data)
        if (marker) copy = { ...record, data: marker }
      }
      // Message blocks keep their size once the bytes leave: the thread reserves the space.
      if (record.type === 'image' && typeof record.url === 'string' && record.width === undefined) {
        const url = DATA_URL.exec(record.url)
        if (url && record.url.length - url[0].length >= MIN_BASE64_LENGTH) {
          const size = imageSize(Buffer.from(record.url.slice(url[0].length, url[0].length + 4096), 'base64'))
          if (size) copy = { ...record, ...size }
        }
      }
      for (const [key, item] of Object.entries(copy ?? record)) {
        const next = walk(item)
        if (next !== item) (copy ??= { ...record })[key] = next
      }
      return copy ?? record
    }
    const result = walk(value) as T
    return { value: result, hashes: [...hashes] }
  }

  /** Stored JSON with its markers back to base64. A missing file leaves its marker, visible as a broken image. */
  restore(json: string): string {
    if (!json.includes(MEDIA_MARKER)) return json
    return json.replace(MARKER_PATTERN, (marker, hash: string) => this.read(hash)?.toString('base64') ?? marker)
  }
}

/** Restores through an optional store: logs opened without one (tests, tools) read journals as stored. */
export function restoreMedia(media: JournalMedia | undefined, json: string): string {
  return media ? media.restore(json) : json
}
