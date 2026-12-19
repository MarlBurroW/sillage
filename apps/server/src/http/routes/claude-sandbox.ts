import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { ClaudeSandboxSupportDto } from '@sillage/protocol'
import type { ClaudeSandboxSupport } from '../../agents/claude/sandbox-support.js'
import { parseQuery, queryFlag } from '../query.js'
import { requireUser } from '../require-user.js'

const refreshQuerySchema = z.object({ refresh: queryFlag })

/**
 * Whether this host can run Claude Code's Bash sandbox, for the composer setting that asks for
 * it. Any signed-in user: every conversation owner chooses it. `?refresh=1` checks again after
 * the missing packages were installed.
 */
export function registerClaudeSandboxRoutes(app: FastifyInstance, support: ClaudeSandboxSupport | null): void {
  app.get('/api/agents/claude/sandbox', async (request): Promise<ClaudeSandboxSupportDto> => {
    requireUser(request)
    if (!support) return { state: 'unknown', reason: null, checkedAt: Date.now() }
    return support.read(parseQuery(refreshQuerySchema, request).refresh)
  })
}
