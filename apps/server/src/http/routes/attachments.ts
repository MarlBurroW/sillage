import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { eq } from 'drizzle-orm'
import { cards, projects } from '@sillage/db'
import type { AppContext } from '../context.js'
import type { FastifyInstance } from 'fastify'
import { MAX_ATTACHMENT_BYTES, type AttachmentDto } from '@sillage/protocol'
import type { AttachmentStore } from '../../attachments/store.js'
import { badRequest, forbidden, notFound } from '../errors.js'
import { parseRange } from '../range.js'
import { requireUser } from '../require-user.js'
import { canReadProject } from '../../projects/access.js'

/** Browser-displayable types served unchanged; audio and video play in the conversation. */
const INLINE_DISPOSITION = /^image\/|^audio\/|^video\/|^text\/plain$|^application\/pdf$/

export function registerAttachmentRoutes(app: FastifyInstance, store: AttachmentStore, ctx: AppContext): void {
  app.post('/api/attachments', async (request, reply) => {
    const user = requireUser(request)

    const file = await request.file({ limits: { fileSize: MAX_ATTACHMENT_BYTES } })
    if (!file) throw badRequest('no_file', 'No file received.')

    const content = await file.toBuffer().catch(() => null)
    // `toBuffer` fails when the limit is exceeded, so size is checked
    // during reading without ever loading an oversized file into memory.
    if (!content) {
      throw badRequest('file_too_large', 'File is too large (maximum {maxMb} MB).', {
        maxMb: Math.round(MAX_ATTACHMENT_BYTES / 1024 / 1024),
      })
    }
    if (content.byteLength === 0) throw badRequest('empty_file', 'File is empty.')

    // `basename` neutralizes names containing paths: names are displayed and sent
    // to agents, and must not identify directories.
    const dto: AttachmentDto = await store.save({
      userId: user.id,
      filename: basename(file.filename).slice(0, 200) || 'fichier',
      content,
    })
    return reply.status(201).send(dto)
  })

  app.get('/api/attachments/:id', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }

    const row = store.get(id)
    if (!row) throw notFound('attachment_not_found', 'Attachment not found.')
    // Ticket files follow project visibility; chat attachments
    // remain private to their author.
    if (row.cardId) {
      const project = ctx.db.select({ ownerId: projects.ownerId, visibility: projects.visibility })
        .from(cards).innerJoin(projects, eq(cards.projectId, projects.id))
        .where(eq(cards.id, row.cardId)).get()
      if (!project || !canReadProject(project, user.id)) {
        throw notFound('attachment_not_found', 'Attachment not found.')
      }
    } else if (row.userId !== user.id) throw forbidden('attachment_forbidden', 'This attachment is not yours.')

    const info = await stat(row.storagePath).catch(() => null)
    if (!info) throw notFound('attachment_file_missing', 'The file is gone from disk.')

    const disposition = INLINE_DISPOSITION.test(row.mimeType) ? 'inline' : 'attachment'
    reply
      .type(row.mimeType)
      .header('accept-ranges', 'bytes')
      .header(
        'content-disposition',
        `${disposition}; filename*=UTF-8''${encodeURIComponent(row.filename)}`,
      )
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', row.cardId ? 'private, no-store' : 'private, max-age=31536000, immutable')
    // Players seek through byte ranges; without them a video restarts from the top on every scrub.
    const range = parseRange(request.headers.range, info.size)
    if (range === 'unsatisfiable') {
      return reply.code(416).header('content-range', `bytes */${info.size}`).send()
    }
    if (range) {
      return reply
        .code(206)
        .header('content-range', `bytes ${range.start}-${range.end}/${info.size}`)
        .header('content-length', range.end - range.start + 1)
        .send(createReadStream(row.storagePath, { start: range.start, end: range.end }))
    }
    return reply.header('content-length', info.size).send(createReadStream(row.storagePath))
  })

  app.delete('/api/attachments/:id', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }

    const row = store.get(id)
    if (!row) return reply.status(204).send()
    if (row.userId !== user.id) throw forbidden('attachment_forbidden', 'This attachment is not yours.')
    // Removing sent attachments would rewrite conversation history, which the
    // journal must replay identically (invariant I2).
    // A notification's files stay as long as the notification: the history must not lose them.
    if (row.conversationId || row.cardId || row.notificationId) {
      throw badRequest('already_sent', 'This attachment is already part of the conversation.')
    }

    await store.remove(id)
    return reply.status(204).send()
  })
}
