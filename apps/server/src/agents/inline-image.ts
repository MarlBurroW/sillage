import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs'
import { extname, resolve } from 'node:path'
import { VIEWABLE_IMAGE_TYPES } from '@sillage/protocol'
import { imageSize } from '../events/image-size.js'

/** One event travels as base64 through the live stream, even when stored separately on disk. */
export const MAX_INLINE_IMAGE_BYTES = 4 * 1024 * 1024

/** Keep tool and message order. Missing and oversized images retain their path in the tool output. */
export function readImage(cwd: string, path: string, options?: { remaining: number; rasterOnly: boolean }) {
  const absolute = resolve(cwd, path)
  const mediaType = VIEWABLE_IMAGE_TYPES[extname(absolute).slice(1).toLowerCase()]
  if (!mediaType) return null
  const limit = options?.remaining ?? MAX_INLINE_IMAGE_BYTES
  try {
    // Check and read the same file. A growing render or a pipe must not tie up the daemon.
    const file = openSync(absolute, constants.O_RDONLY | constants.O_NONBLOCK | (options?.rasterOnly ? constants.O_NOFOLLOW : 0))
    try {
      const stat = fstatSync(file)
      if (!stat.isFile() || !stat.size || stat.size > limit) return null
      const bytes = Buffer.allocUnsafe(stat.size)
      if (readSync(file, bytes) !== stat.size || (options?.rasterOnly && !imageSize(bytes))) return null
      return { mediaType, data: bytes.toString('base64'), size: bytes.length }
    } finally {
      closeSync(file)
    }
  } catch {
    return null
  }
}
