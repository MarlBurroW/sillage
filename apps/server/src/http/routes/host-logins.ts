import type { FastifyInstance } from 'fastify'
import { isHostLoginAgent, type HostLoginAgent, type HostLoginDto } from '@sillage/protocol'
import type { HostLogins } from '../../host-logins.js'
import { forbidden, DomainError, notFound } from '../errors.js'
import { requireUser } from '../require-user.js'
import { canWriteScope } from '../scope-access.js'

/**
 * The host sign-in of Codex, Grok and Copilot, which every conversation without an additional
 * account uses: instance-wide, so administrators only, reading included (it names the account).
 * Claude's lives with its accounts (`/api/claude-accounts/host-login`), its flow being different.
 */
export function registerHostLoginRoutes(app: FastifyInstance, logins: HostLogins): void {
  const agentOf = (request: { params: unknown }): HostLoginAgent => {
    const { agent } = request.params as { agent: string }
    if (!isHostLoginAgent(agent)) throw notFound('host_login_unknown_agent', 'No host sign-in for this CLI.')
    return agent
  }
  const admin = (request: Parameters<typeof requireUser>[0]) => {
    if (!canWriteScope(requireUser(request), null)) throw forbidden('admin_only', 'Administrators only.')
  }

  app.get('/api/host-logins/:agent', async (request): Promise<HostLoginDto> => {
    admin(request)
    return logins.read(agentOf(request))
  })

  /** Starts the device-code flow; progress is read through the GET above. */
  app.post('/api/host-logins/:agent', async (request, reply): Promise<HostLoginDto> => {
    admin(request)
    const agent = agentOf(request)
    try {
      const started = await logins.start(agent)
      reply.status(201)
      return started
    } catch (err) {
      // The CLI's own words: it knows why it could not start.
      throw new DomainError('host_login_failed', 'The CLI could not start its sign-in: {error}', {
        status: 502,
        params: { error: err instanceof Error ? err.message : String(err) },
      })
    }
  })

  app.delete('/api/host-logins/:agent', async (request, reply) => {
    admin(request)
    await logins.cancel(agentOf(request))
    reply.status(204)
  })
}
