import type { FastifyInstance } from 'fastify'
import { z, ZodError } from 'zod'
import {
  OPENCODE_RUNTIME_KINDS,
  beginOpencodeAttemptBodySchema,
  completeOpencodeAttemptBodySchema,
  connectOpencodeBodySchema,
  probeOpencodeEndpointBodySchema,
  renameOpencodeCredentialBodySchema,
  saveOpencodeCustomProviderBodySchema,
  setOpencodeShownModelsBodySchema,
  type OpencodeAttemptDto,
  type OpencodeAttemptStatusDto,
  type OpencodeCustomProviderListDto,
  type OpencodeEndpointModelsDto,
  type OpencodeProviderListDto,
  type OpencodeProviderModelsDto,
  type OpencodeProviderModelsListDto,
} from '@sillage/protocol'
import { probeEndpoint, type OpencodeCustomProviders } from '../../agents/opencode/custom-providers.js'
import { OpencodeProvidersUnsupported, type OpencodeProviders } from '../../agents/opencode/providers.js'
import { DomainError, badRequest, notFound, conflict } from '../errors.js'
import { parseQuery, queryFlag } from '../query.js'
import { requireAdmin } from '../require-user.js'

/** `?refresh=1` asks OpenCode for its catalogs again. */
const refreshQuerySchema = z.object({ refresh: queryFlag })

type Providers = Pick<OpencodeProviders,
  'list' | 'connect' | 'begin' | 'status' | 'complete' | 'cancel' | 'disconnect' | 'disconnectAll' | 'activate' | 'rename'>
type CustomProviders = Pick<OpencodeCustomProviders, 'list' | 'has' | 'save' | 'remove'>
/** The models offered per provider: the whole catalog to choose from, and the choice. */
interface OfferedModels {
  list: (force: boolean) => Promise<OpencodeProviderModelsDto[]>
  set: (provider: string, shown: string[] | null) => void
}

/**
 * OpenCode model providers. A connection, and an endpoint declared for OpenCode, serve every
 * conversation on the machine, so all these routes belong to administrators (scope rule:
 * global). Secrets go through once, to OpenCode; nothing returned here carries one.
 */
export function registerOpencodeProviderRoutes(app: FastifyInstance, providers: Providers, custom: CustomProviders, offered: OfferedModels): void {
  const failed = (err: unknown) => {
    // A body that does not validate is the caller's mistake, not OpenCode's.
    if (err instanceof DomainError || err instanceof ZodError) return err
    if (err instanceof OpencodeProvidersUnsupported) {
      return conflict('opencode_providers_v1', 'Connecting providers from Sillage needs OpenCode 2: update it in Settings › OpenCode › General, or run `opencode auth login`.')
    }
    return new DomainError('opencode_providers_failed', 'OpenCode could not do it: {error}.', { status: 502, params: { error: err instanceof Error ? err.message : String(err) } })
  }
  /** Runs one administrator action on OpenCode, in the route's own error vocabulary. */
  const run = async <T>(request: Parameters<typeof requireAdmin>[0], action: () => Promise<T>): Promise<T> => {
    requireAdmin(request)
    try {
      return await action()
    } catch (err) {
      throw failed(err)
    }
  }
  const idOf = (request: { params: unknown }) => (request.params as { id: string }).id

  app.get('/api/opencode/providers', (request): Promise<OpencodeProviderListDto> =>
    run(request, async () => ({ providers: await providers.list() })))

  app.post('/api/opencode/providers/:id/connect', async (request, reply) => {
    await run(request, () => providers.connect(idOf(request), connectOpencodeBodySchema.parse(request.body)))
    return reply.status(204).send()
  })

  app.post('/api/opencode/providers/:id/attempts', (request): Promise<OpencodeAttemptDto> =>
    run(request, () => providers.begin(idOf(request), beginOpencodeAttemptBodySchema.parse(request.body))))

  app.get('/api/opencode/attempts/:id', (request): Promise<OpencodeAttemptStatusDto> =>
    run(request, () => providers.status(idOf(request))))

  app.post('/api/opencode/attempts/:id/complete', async (request, reply) => {
    await run(request, () => providers.complete(idOf(request), completeOpencodeAttemptBodySchema.parse(request.body).code))
    return reply.status(204).send()
  })

  app.delete('/api/opencode/attempts/:id', async (request, reply) => {
    await run(request, () => providers.cancel(idOf(request)))
    return reply.status(204).send()
  })

  app.delete('/api/opencode/credentials/:id', async (request, reply) => {
    await run(request, () => providers.disconnect(idOf(request)))
    return reply.status(204).send()
  })

  app.post('/api/opencode/credentials/:id/activate', async (request, reply) => {
    await run(request, () => providers.activate(idOf(request)))
    return reply.status(204).send()
  })

  app.patch('/api/opencode/credentials/:id', async (request, reply) => {
    await run(request, () => providers.rename(idOf(request), renameOpencodeCredentialBodySchema.parse(request.body).label))
    return reply.status(204).send()
  })

  app.get('/api/opencode/custom-providers', (request): OpencodeCustomProviderListDto => {
    requireAdmin(request)
    return { providers: custom.list() }
  })

  app.put('/api/opencode/custom-providers/:id', async (request, reply) => {
    await run(request, async () => {
      const { provider, key } = saveOpencodeCustomProviderBodySchema.parse(request.body)
      if (provider.id !== idOf(request)) throw badRequest('invalid_request', 'The provider ID does not match the address.')
      // A new ID that OpenCode's catalog already uses would be merged into that provider instead
      // of declaring one. A runtime's ID is OpenCode's on purpose: only its address moves.
      if (!custom.has(provider.id) && !OPENCODE_RUNTIME_KINDS.includes(provider.kind)
        && (await providers.list()).some((entry) => entry.id === provider.id)) {
        throw conflict('opencode_provider_id_taken', 'OpenCode already has a provider named “{id}”: choose another identifier.', { id: provider.id })
      }
      custom.save(provider)
      if (key) await providers.connect(provider.id, { method: 'key', key })
    })
    return reply.status(204).send()
  })

  app.delete('/api/opencode/custom-providers/:id', async (request, reply) => {
    await run(request, async () => {
      const id = idOf(request)
      if (!custom.has(id)) throw notFound('not_found', 'This provider is not declared in Sillage.')
      // Its accounts first, while OpenCode still knows the provider. An OpenCode that cannot
      // answer must not keep the entry in place: the declaration is Sillage's to drop.
      await providers.disconnectAll(id).catch(() => undefined)
      custom.remove(id)
      // The ID may come back for another endpoint, whose models would start out hidden.
      offered.set(id, null)
    })
    return reply.status(204).send()
  })

  /** Reading may start an OpenCode server, like the model picker's catalog it shares. */
  app.get('/api/opencode/provider-models', (request): Promise<OpencodeProviderModelsListDto> =>
    run(request, async () => ({ providers: await offered.list(parseQuery(refreshQuerySchema, request).refresh) })))

  app.put('/api/opencode/provider-models/:id', async (request, reply) => {
    await run(request, async () => {
      const id = idOf(request)
      const { shown } = setOpencodeShownModelsBodySchema.parse(request.body)
      if (shown?.some((value) => !value.startsWith(`${id}/`))) {
        throw badRequest('invalid_request', 'Every model must belong to the provider “{id}”.', { id })
      }
      offered.set(id, shown)
    })
    return reply.status(204).send()
  })

  app.post('/api/opencode/endpoint-models', (request): Promise<OpencodeEndpointModelsDto> =>
    run(request, async () => {
      const { kind, baseUrl, key } = probeOpencodeEndpointBodySchema.parse(request.body)
      return { models: await probeEndpoint(kind, baseUrl, key || undefined) }
    }))
}
