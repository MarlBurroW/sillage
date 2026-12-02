import { readFile } from 'node:fs/promises'
import type { FastifyInstance } from 'fastify'
import { HttpError } from '../http/errors.js'
import { requireUser } from '../http/require-user.js'

export function registerExtensionDownload(app: FastifyInstance): void {
  app.get('/api/browser-extension/download', async (request, reply) => {
    requireUser(request)
    // The release includes the archive next to the bundle; source runs use the same build output.
    const locations = [new URL('./browser-extension.zip', import.meta.url), new URL('../../dist/browser-extension.zip', import.meta.url)]
    for (const location of locations) {
      const archive = await readFile(location).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null
        throw error
      })
      if (!archive) continue
      return reply.header('content-disposition', 'attachment; filename="sillage-browser-extension.zip"')
        .header('cache-control', 'no-store').type('application/zip').send(archive)
    }
    throw new HttpError(503, 'browser_extension_unavailable', 'The browser extension is missing from this installation. Build or update Sillage to include it.')
  })
}
