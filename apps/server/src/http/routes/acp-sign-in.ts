import type { FastifyInstance } from 'fastify'
import type { AcpSignInDto } from '@sillage/protocol'
import { requireAdmin } from '../require-user.js'

/** The sign-in of an added agent, shared by the instance (docs/ACP-AGENTS.md). None is started from here, so none is open. */
export function registerAcpSignInRoutes(app: FastifyInstance): void {
  app.get('/api/acp-agents/:key/sign-in', async (request): Promise<AcpSignInDto | null> => {
    requireAdmin(request)
    return null
  })
}
