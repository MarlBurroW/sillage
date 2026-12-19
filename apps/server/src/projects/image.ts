import { readFile, stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { eq } from 'drizzle-orm'
import { projectImages, type Db } from '@sillage/db'
import { MAX_PROJECT_IMAGE_BYTES, type ProjectImageDto } from '@sillage/protocol'
import { Refusal } from '../errors.js'
import type { AppEvents } from '../events/app-events.js'

type ListEvents = Pick<AppEvents, 'listsChanged'>

/** Project image type detected from content, or null for nonimages. */
export function sniffProjectImage(buffer: Buffer): string | null {
  if (buffer.subarray(0, 4).toString('latin1') === '\x89PNG') return 'image/png'
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg'
  if (buffer.subarray(0, 4).toString('latin1') === 'GIF8') return 'image/gif'
  if (
    buffer.subarray(0, 4).toString('latin1') === 'RIFF' &&
    buffer.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return 'image/webp'
  }
  // SVG is text: XML prologues, doctypes or comments may precede the root tag,
  // so search the beginning rather than only the first byte.
  if (!buffer.includes(0) && /<svg[\s>]/i.test(buffer.subarray(0, 4096).toString('utf8'))) {
    return 'image/svg+xml'
  }
  return null
}

export function projectImageDto(
  projectId: string,
  image: { updatedAt: number; provisional: boolean } | null | undefined,
): ProjectImageDto | null {
  if (!image) return null
  return { url: `/api/projects/${projectId}/image?v=${image.updatedAt}`, provisional: image.provisional }
}

/** Replaces or initially sets the project image, from the interface or an agent's `set_project_image`. */
export function writeProjectImage(
  db: Db,
  events: ListEvents,
  projectId: string,
  image: { mimeType: string; data: Buffer; provisional: boolean },
): { updatedAt: number; provisional: boolean } {
  const row = { projectId, ...image, updatedAt: Date.now() }
  db.insert(projectImages)
    .values(row)
    .onConflictDoUpdate({ target: projectImages.projectId, set: row })
    .run()
  events.listsChanged({ reach: 'shared', kinds: ['projects'] })
  return row
}

export function removeProjectImage(db: Db, events: ListEvents, projectId: string): void {
  if (db.delete(projectImages).where(eq(projectImages.projectId, projectId)).run().changes) {
    events.listsChanged({ reach: 'shared', kinds: ['projects'] })
  }
}

/**
 * The image file an agent names, checked as the interface checks an upload. Absolute: the daemon
 * does not share the session's working directory, so the MCP server resolves the path first.
 */
export async function readProjectImageFile(path: string): Promise<{ mimeType: string; data: Buffer }> {
  if (!isAbsolute(path)) throw new Refusal(`${path} is not an absolute path.`)
  // Check size before reading: accidentally referenced videos or archives must not enter memory
  // merely to be rejected.
  const info = await stat(path).catch((error: Error) => {
    throw new Refusal(`Cannot read ${path}: ${error.message}`)
  })
  if (!info.isFile()) throw new Refusal(`${path} is not a file.`)
  if (info.size > MAX_PROJECT_IMAGE_BYTES) {
    throw new Refusal(`Image too large (${Math.round(info.size / 1024)} KiB, maximum ${MAX_PROJECT_IMAGE_BYTES / 1024} KiB). It is displayed at a small size: resize to 256 pixels per side and retry.`)
  }
  const data = await readFile(path).catch((error: Error) => {
    throw new Refusal(`Cannot read ${path}: ${error.message}`)
  })
  const mimeType = sniffProjectImage(data)
  if (!mimeType) throw new Refusal(`${path} is not a recognized image. Accepted formats: PNG, JPEG, GIF, WebP, SVG.`)
  return { mimeType, data }
}

export function readProjectImage(db: Db, projectId: string) {
  return db.select().from(projectImages).where(eq(projectImages.projectId, projectId)).get()
}
