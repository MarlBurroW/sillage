import type { FastifyInstance } from 'fastify'
import type { Services } from '../../composition.js'
import type { LifecycleRegistry } from '../../lifecycle/registry.js'
import type { AppContext } from '../context.js'
import { registerDiscoveryRoutes } from './discovery.js'
import { registerMcpRoutes } from './mcp.js'
import { registerProjectCreationRoutes } from './projects.js'
import { registerTaskRoutes } from './tasks.js'

/**
 * Public API under `/api/v1`.
 *
 * Translates task terminology to conversations without replacing anything: a task
 * is an ordinary conversation in the same table and log, visible and resumable in
 * the interface. The authentication hook in `app.ts` ensures entry requires a token.
 */
export function registerV1Routes(
  app: FastifyInstance,
  ctx: AppContext,
  services: Pick<Services, 'log' | 'sessions' | 'events' | 'registry' | 'webhooks'>,
  /** The HTTP application's own: the MCP bridge holds a process per API session. */
  lifecycle: LifecycleRegistry,
): void {
  registerDiscoveryRoutes(app, ctx, services.registry, services.sessions)
  registerProjectCreationRoutes(app, ctx, services.events)
  registerTaskRoutes(app, ctx, services)
  registerMcpRoutes(app, ctx, lifecycle)
}
