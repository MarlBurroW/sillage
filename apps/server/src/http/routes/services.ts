import type { ServiceAppAction, ServicesDto } from '@sillage/protocol'
import type { FastifyInstance } from 'fastify'
import { scanServiceApps } from '../../services/apps.js'
import { serviceView, type CliTaskStopper } from '../../services/visible.js'
import type { AppContext } from '../context.js'
import { HttpError } from '../errors.js'
import { requireUser } from '../require-user.js'

/** `stopTask` lets commands that are an agent's background tasks stop through their CLI. */
export function registerServiceRoutes(app: FastifyInstance, ctx: AppContext, stopTask?: CliTaskStopper): void {
  const { origins, scan, visible, visibleApps, scannedAt, stopProcess, controlApp } = serviceView(ctx)

  app.get('/api/services', async (request): Promise<ServicesDto> => {
    const user = requireUser(request)
    if (process.platform !== 'linux') return { supported: false, scannedAt: Date.now(), services: [], apps: [] }
    const [processes, apps] = await Promise.all([scan(), scanServiceApps(origins)])
    return {
      supported: true, scannedAt: scannedAt(),
      services: visible(processes, user.id, user.isAdmin),
      apps: visibleApps(apps, user.id, user.isAdmin),
    }
  })

  app.post('/api/services/:id/stop', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    if (process.platform !== 'linux') throw new HttpError(409, 'services_unsupported', 'Service discovery requires Linux.')
    await stopProcess(id, user.id, user.isAdmin, { stopTask })
    return reply.status(202).send({ stopping: true })
  })

  app.post('/api/services/apps/:id/:action', async (request, reply) => {
    const user = requireUser(request)
    const { id, action } = request.params as { id: string; action: string }
    if (!['stop', 'restart', 'reset'].includes(action)) throw new HttpError(404, 'not_found', 'Unknown action.')
    if (process.platform !== 'linux') throw new HttpError(409, 'services_unsupported', 'Service discovery requires Linux.')
    await controlApp(id, action as ServiceAppAction, user.id, user.isAdmin)
    return reply.status(202).send({ accepted: true })
  })
}
