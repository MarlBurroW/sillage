import { inArray } from 'drizzle-orm'
import { conversations } from '@sillage/db'
import type { AgentKind, DiskUsageDto, ResourcesDto } from '@sillage/protocol'
import type { FastifyInstance } from 'fastify'
import type { LifecycleRegistry } from '../../lifecycle/registry.js'
import { DiskUsage } from '../../resources/disk-usage.js'
import { ServerHeap } from '../../instance/heap.js'
import { ResourceSampler, SAMPLE_INTERVAL_MS } from '../../resources/sampler.js'
import { visibleConsumers } from '../../resources/visible.js'
import { detectChannel } from '../../update/channel.js'
import { serviceView } from '../../services/visible.js'
import type { AppContext } from '../context.js'
import { conflict } from '../errors.js'
import { requireAdmin, requireUser } from '../require-user.js'

export function registerResourceRoutes(app: FastifyInstance, ctx: AppContext, lifecycle: LifecycleRegistry): void {
  const view = serviceView(ctx)
  const sampler = new ResourceSampler(view, ctx.config.paths.data)
  const heap = new ServerHeap(ctx.db, detectChannel())
  const disk = new DiskUsage(ctx.config.paths.data)
  // The sampler runs while someone reads it (`read` starts it); stopped once the server answers no more reads.
  lifecycle.add({ name: 'resources', stop: () => sampler.stop() })

  app.get('/api/resources', async (request): Promise<ResourcesDto> => {
    const user = requireUser(request)
    const sample = await sampler.read()
    let consumers: ResourcesDto['consumers'] = null
    let rest: ResourcesDto['rest'] = null
    if (sample.consumers) {
      const ids = [...new Set(sample.consumers.map((entry) => entry.conversationId).filter((id) => id !== null))]
      const agents = new Map<string, AgentKind>(ids.length ? ctx.db.select({ id: conversations.id, agent: conversations.agent })
        .from(conversations).where(inArray(conversations.id, ids)).all().map((row) => [row.id, row.agent]) : [])
      ;({ consumers, rest } = visibleConsumers(sample.consumers, {
        processes: view.visible(sample.processes, user.id, user.isAdmin),
        apps: view.visibleApps(sample.apps, user.id, user.isAdmin),
        agents, isAdmin: user.isAdmin,
      }))
    }
    return {
      sampledAt: sample.at,
      intervalMs: SAMPLE_INTERVAL_MS,
      host: sample.machine.host,
      cpu: sample.cpu,
      memory: sample.machine.memory,
      disk: sample.disk,
      network: sample.network,
      envelope: sample.envelope,
      heap: heap.dto(user.isAdmin),
      consumers,
      rest,
      canInspectDisk: user.isAdmin && process.platform === 'linux',
    }
  })

  // Folder sizes reveal every project of the machine: administrators only.
  const diskAccess = (request: Parameters<typeof requireUser>[0]) => {
    requireAdmin(request)
    if (process.platform !== 'linux') throw conflict('disk_usage_unsupported', 'Measuring folders requires Linux.')
  }

  app.get('/api/resources/disk', async (request): Promise<DiskUsageDto> => {
    diskAccess(request)
    return disk.current()
  })

  app.post('/api/resources/disk/measure', async (request): Promise<DiskUsageDto> => {
    diskAccess(request)
    return disk.measure((request.body as { force?: boolean } | undefined)?.force === true)
  })
}
