import { storageCompactionRequestSchema, storageSettingsSchema, type StorageDto } from '@sillage/protocol'
import type { FastifyInstance } from 'fastify'
import type { StorageService } from '../../storage/service.js'
import { HttpError } from '../errors.js'
import { requireAdmin } from '../require-user.js'

/** Settings › Storage. The database is the whole instance's: administrators only (scope rule). */
export function registerStorageRoutes(app: FastifyInstance, storage: StorageService): void {
  app.get('/api/storage', async (request): Promise<StorageDto> => {
    requireAdmin(request)
    return storage.status()
  })

  app.patch('/api/storage/settings', async (request) => {
    requireAdmin(request)
    return storage.updateSettings(storageSettingsSchema.partial().parse(request.body))
  })

  // Long operations answer at once; the page follows them through `GET /api/storage`.
  app.post('/api/storage/measure', async (request, reply) => {
    requireAdmin(request)
    void storage.measure.measure().catch(() => undefined)
    return reply.status(202).send({ accepted: true })
  })

  app.post('/api/storage/lighten', async (request, reply) => {
    requireAdmin(request)
    void storage.lightenNow().catch(() => undefined)
    return reply.status(202).send({ accepted: true })
  })

  app.post('/api/storage/reclaim', async (request, reply) => {
    requireAdmin(request)
    void storage.reclaim().catch(() => undefined)
    return reply.status(202).send({ accepted: true })
  })

  app.post('/api/storage/compaction', async (request, reply) => {
    requireAdmin(request)
    const body = storageCompactionRequestSchema.parse(request.body)
    try {
      storage.scheduleCompaction(body)
    } catch (error) {
      throw new HttpError(400, 'storage_place_invalid', error instanceof Error ? error.message : String(error))
    }
    return reply.status(202).send({ accepted: true })
  })

  app.delete('/api/storage/compaction', async (request, reply) => {
    requireAdmin(request)
    storage.cancelCompaction()
    return reply.status(204).send()
  })
}
