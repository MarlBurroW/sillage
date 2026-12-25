import type { FastifyInstance } from 'fastify'
import {
  checkSecretsBodySchema,
  putSecretBodySchema,
  secretNameSchema,
  type SecretListDto,
  type StoredSecretsDto,
} from '@sillage/protocol'
import type { SecretStore } from '../../secrets/store.js'
import { secretUses } from '../../secrets/uses.js'
import type { AppContext } from '../context.js'
import { notFound } from '../errors.js'
import { requireAdmin, requireUser } from '../require-user.js'

/**
 * Instance secret store.
 *
 * Administrators only, including reads: even names reveal the resources this
 * instance can access and need not be public.
 *
 * No route returns secret values. Fixing a typo therefore means replacing the
 * entire secret, the price of ensuring tokens never travel back to browsers.
 */
export function registerSecretRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  secrets: SecretStore,
): void {
  app.get('/api/secrets', async (request): Promise<SecretListDto> => {
    requireAdmin(request)
    const usedBy = secretUses(ctx.db)
    return {
      secrets: secrets.list().map((secret) => ({
        ...secret,
        usedBy: usedBy.get(secret.name) ?? [],
      })),
    }
  })

  /**
   * Which of the given names the store holds. Open to every account, unlike the list: a project
   * owner installing a server that references a secret must know whether a value is still needed,
   * and learns nothing beyond names they already typed.
   */
  app.post('/api/secrets/check', async (request): Promise<StoredSecretsDto> => {
    requireUser(request)
    const { names } = checkSecretsBodySchema.parse(request.body)
    return { stored: names.filter((name) => secrets.has(name)) }
  })

  /**
   * `PUT` rather than `POST`: writing a secret is idempotent, and replacement is
   * the common operation. `POST` would require distinguishing creation from
   * updating when nothing here makes that distinction.
   */
  app.put('/api/secrets', async (request, reply) => {
    requireAdmin(request)
    const body = putSecretBodySchema.parse(request.body)
    secrets.put(body.name, body.value)
    reply.status(204)
  })

  app.delete('/api/secrets/:name', async (request, reply) => {
    requireAdmin(request)
    const { name } = request.params as { name: string }
    // Validate before reaching the database: the name comes from the URL, and a
    // pattern rejected on writes has no reason to be accepted on deletion.
    if (!secrets.delete(secretNameSchema.parse(name))) {
      throw notFound('secret_not_found', 'Unknown secret.')
    }
    reply.status(204)
  })
}
