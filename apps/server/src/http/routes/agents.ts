import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { conversations } from '@sillage/db'
import { PREFERRED_CLI_RELEASES, agentKindSchema, cliRelease, compareCliVersions, isAcpAgent, parseAgentConfig, type AgentAvailabilityDto, type AgentAvailabilityListDto, type AgentKind, type AgentModelsDto, type ProjectCommandsDto } from '@sillage/protocol'
import type { AcpAgents } from '../../acp-agents/service.js'
import type { CliDescription } from '../../agents/cli-binary.js'
import type { CliInstaller } from '../../agents/cli-install.js'
import { installedModels, type AgentAdapter } from '../../agents/registry.js'
import { AgentStartError } from '../../agents/start-error.js'
import type { PriceCatalog } from '../../pricing/catalog.js'
import type { QuotaBoard } from '../../quotas/board.js'
import type { AccountProviders } from '../../agents/accounts.js'
import { assertWorkingDirectory, projectCwd } from '../../workspace.js'
import { bringForwardUsageLimitResumes } from '../../usage-limits/resume-service.js'
import type { Services } from '../../composition.js'
import type { AppContext } from '../context.js'
import { DomainError, notFound, conflict } from '../errors.js'
import { parseQuery, queryFlag } from '../query.js'
import { requireAdmin, requireUser } from '../require-user.js'

/** `?refresh=1` bypasses the cache and probes the CLI again. */
const refreshQuerySchema = z.object({ refresh: queryFlag })
/** `?account=` reads an additional account instead of the CLI's own login. */
const accountQuerySchema = refreshQuerySchema.extend({ account: z.string().optional() })

const commandsQuerySchema = z.object({
  agent: agentKindSchema,
  worktreeId: z.string().optional(),
  account: z.string().optional(),
  refresh: z.string().optional(),
})

/** Failed CLI probes return 502, never an empty list: hardcoded catalogs or bare empty arrays would misrepresent availability. Missing, unauthenticated and slow CLIs all fail consistently. */
function cliUnavailable(
  adapter: AgentAdapter,
  code: string,
  message: string,
  err: unknown,
): DomainError {
  // Nothing was probed: the agent an administrator added is removed, turned off or unknown.
  if (err instanceof AgentStartError) return err
  return new DomainError(code, message, {
    status: 502,
    params: { label: adapter.label, error: err instanceof Error ? err.message : String(err) },
  })
}

type AgentRouteServices = Pick<Services, 'registry'> & {
  /** Any providers: the routes ask `get`, and tests register only the agent type they exercise. */
  accounts: AccountProviders
  /** Built with the application, which closes it. */
  installer: CliInstaller
  /** Absent in tests that have no added agent. */
  acpAgents?: AcpAgents
  /** Absent in tests that do not look at prices: models are then listed as the CLI reports them. */
  prices?: PriceCatalog | null
  /** Told every read, so the wall's quotas need not read again. Absent in tests that do not look. */
  quotas?: QuotaBoard | null
}

export function registerAgentRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  services: AgentRouteServices,
): void {
  const { registry, installer, accounts, acpAgents } = services
  const prices = services.prices ?? null
  const quotas = services.quotas ?? null
  /** CLI names come from requests: unknown names return 404 rather than silently defaulting. */
  /** Resolves additional account references with their owner: browser-provided IDs belonging to someone else must reveal neither tokens nor usage. Null for unknown accounts or CLIs without accounts. */
  const accountCredential = (agent: AgentKind, userId: string, accountId: string): string | null =>
    accounts.get(agent).credential(userId, accountId)
  const resolveAdapter = (agent: string): AgentAdapter => {
    const adapter = registry.find(agent)
    if (!adapter) throw notFound('unknown_agent', 'Unknown CLI: {agent}.', { agent })
    return adapter
  }
  const descriptions = new Map<string, CliDescription>()
  const describe = async (adapter: AgentAdapter, force = false): Promise<CliDescription> => {
    // Polling progress must not execute the binary while npm is replacing it, especially on Windows.
    const previous = descriptions.get(adapter.kind)
    if (previous && installer.state(adapter.kind).status === 'running') return previous
    const current = await adapter.cli.describe(force)
    descriptions.set(adapter.kind, current)
    return current
  }
  const paramsAgent = (params: unknown) => (params as { agent: string }).agent

  /** CLI presence and versions across agents. Sillage no longer bundles binaries: system-installed CLIs require the screen to explain which is missing and why rather than offer agents the server cannot launch. `?refresh=1` forces a probe after an external installation. Reading an added agent starts nothing, refreshed or not. */
  app.get('/api/agents', async (request) => {
    requireUser(request)
    const force = parseQuery(refreshQuerySchema, request).refresh

    // An added agent that is turned off stays, for screens that name it to say so: the registry leaves it out.
    const added: ReturnType<AcpAgents['described']> = acpAgents?.described() ?? new Map()
    const adapters = [...registry.all().filter(({ kind }) => !added.has(kind)), ...[...added.keys()].map((key) => registry.adapter(key))]

    // Run concurrently: missing CLIs require PATH resolution, installed CLIs require
    // process launches, and serializing them would delay
    // the screen unnecessarily.
    const agents = await Promise.all(
      adapters.map(async (adapter): Promise<AgentAvailabilityDto> => {
        const description = await describe(adapter, force)
        const custom = added.get(adapter.kind)
        return {
          ...description,
          preferredVersion: cliRelease(adapter.kind)?.version ?? null,
          install: installer.state(adapter.kind),
          // From the same version the screen shows, so what it offers matches the release it names.
          capabilities: adapter.capabilities(description.version),
          ...(custom ? { custom } : {}),
        }
      }),
    )
    const retired = acpAgents?.retired() ?? []
    return { agents, ...(retired.length > 0 ? { retired } : {}) } satisfies AgentAvailabilityListDto
  })

  /** Installs the recommended CLI version in Sillage's managed prefix. Returns before completion: packages weigh hundreds of megabytes, and waiting inside the request would depend on proxy patience. Progress is available through `GET /api/agents`. */
  app.post('/api/agents/:agent/install', async (request, reply) => {
    requireAdmin(request)
    const adapter = resolveAdapter(paramsAgent(request.params))
    if (isAcpAgent(adapter.kind) || !adapter.cli.installable) {
      throw conflict('cli_install_unmanaged', 'This CLI is disabled or uses a custom executable. Update it outside Sillage.')
    }
    const installed = await describe(adapter)
    if (installed.version && (compareCliVersions(installed.version, PREFERRED_CLI_RELEASES[adapter.kind].version) ?? 0) > 0) {
      throw conflict('cli_newer_version', 'A newer version is already installed. Sillage will not downgrade it.')
    }

    if (!installer.start(adapter.kind)) {
      throw conflict(
        'install_in_progress',
        'An installation of {label} is already in progress.',
        { label: adapter.label },
      )
    }
    return reply.status(202).send(installer.state(adapter.kind))
  })

  app.delete('/api/agents/:agent/install', async (request, reply) => {
    requireAdmin(request)
    const adapter = resolveAdapter(paramsAgent(request.params))
    if (isAcpAgent(adapter.kind) || !installer.cancel(adapter.kind)) {
      throw conflict('cli_install_not_queued', 'Only a waiting installation can be cancelled.')
    }
    return reply.status(204).send()
  })

  /** Account usage, read on demand rather than pushed: each read starts a CLI process, and values matter only when viewed. `?refresh=1` bypasses the cache; `?account=` reads an additional user account using its token. */
  app.get('/api/agents/:agent/usage', async (request) => {
    const user = requireUser(request)
    const adapter = resolveAdapter(paramsAgent(request.params))
    const { refresh: force, account } = parseQuery(accountQuerySchema, request)

    try {
      if (!account) {
        const usage = await adapter.usage(force)
        quotas?.recordRead(adapter.kind, null, usage)
        return usage
      }
      const credential = accountCredential(adapter.kind, user.id, account)
      if (credential === null || !adapter.usageForAccount) {
        throw notFound('agent_account_not_found', 'Unknown account for this CLI.')
      }
      const usage = await adapter.usageForAccount(account, credential, force)
      quotas?.recordRead(adapter.kind, account, usage)
      return usage
    } catch (err) {
      if (err instanceof DomainError) throw err
      quotas?.recordFailure(adapter.kind, account ?? null)
      throw cliUnavailable(
        adapter,
        'usage_unavailable',
        'Could not read usage from {label}: {error}.',
        err,
      )
    }
  })

  /**
   * Spends one free quota reset (Codex), after the interface asked for an explicit confirmation.
   * Same ownership as the account itself: the CLI's own login belongs to the admin (scope rule:
   * global), an additional account to its owner. On `reset`, sessions waiting on that account's
   * limit resume on the next pass instead of at the window's end.
   */
  app.post('/api/agents/:agent/usage/reset', async (request) => {
    const user = requireUser(request)
    const adapter = resolveAdapter(paramsAgent(request.params))
    const { account } = z.object({ account: z.string().min(1).nullable().default(null) }).parse(request.body ?? {})
    if (!adapter.consumeUsageReset) throw notFound('usage_reset_unsupported', 'This CLI offers no quota reset.')
    let credential: string | null = null
    if (account === null) {
      requireAdmin(request)
    } else {
      credential = accountCredential(adapter.kind, user.id, account)
      if (credential === null) throw notFound('agent_account_not_found', 'Unknown account for this CLI.')
    }
    let outcome
    try {
      outcome = await adapter.consumeUsageReset(credential)
    } catch (err) {
      throw cliUnavailable(adapter, 'usage_reset_failed', 'Could not use a quota reset with {label}: {error}.', err)
    }
    const resumed = outcome === 'reset' ? bringForwardUsageLimitResumes(ctx.db, adapter.kind, account) : 0
    return { outcome, resumed }
  })

  /** Model catalog of the CLI's own login, or of an additional account with `?account=` because plans decide the list. `?refresh=1` bypasses the cache like `/usage`, for a list that changed after a login; that starts an added agent, hence for an administrator only. */
  app.get('/api/agents/:agent/models', async (request) => {
    const user = requireUser(request)
    const agent = paramsAgent(request.params)
    const { account, refresh } = parseQuery(accountQuerySchema, request)
    if (refresh && isAcpAgent(agent)) {
      requireAdmin(request)
      // What it finds, a failure included, is the agent's state: the lists below are the last ones it gave.
      await acpAgents?.check(agent)
    }
    const adapter = resolveAdapter(agent)
    const credential = account ? accountCredential(adapter.kind, user.id, account) : undefined
    if (account && credential == null) throw notFound('agent_account_not_found', 'Unknown account for this CLI.')

    let listing: AgentModelsDto
    try {
      listing = await installedModels(adapter, credential ?? undefined, refresh)
    } catch (err) {
      throw cliUnavailable(
        adapter,
        'model_list_unavailable',
        'Could not read models from {label}: {error}.',
        err,
      )
    }
    listing = { ...listing, recent: recentModels(ctx.db, user.id, adapter.kind) }
    if (!prices) return listing
    // An alias is priced and named as the model it resolves to (the hint): 'opus' itself is in no list.
    return {
      ...listing,
      models: listing.models.map((model) => {
        const listed = (model.hint ? prices.priceOf(model.hint) : null) ?? prices.priceOf(model.value)
        const publicName = (model.hint ? prices.nameOf(model.hint) : null) ?? prices.nameOf(model.value)
        // The CLI's own window first: a gateway may cap a model below its vendor's.
        const contextWindow = model.contextWindow ?? (model.hint ? prices.contextOf(model.hint) : null) ?? prices.contextOf(model.value)
        return { ...model, listPrice: listed, publicName, contextWindow }
      }),
    }
  })

  /** Slash commands offered in conversation drafts. Conversations receive their list from the runner on the first turn; before then only a directory and selected CLI exist. Project-scoped like `/files`, using the same directory because project commands live in the tree. `?refresh=1` bypasses the cache like `/usage`. */
  app.get('/api/projects/:id/commands', async (request): Promise<ProjectCommandsDto> => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const { agent, worktreeId, refresh, account } = parseQuery(commandsQuerySchema, request)
    const cwd = projectCwd(ctx.db, id, user.id, worktreeId)
    // Before the CLI, whose spawn failure would blame its own binary.
    assertWorkingDirectory(cwd)
    const adapter = resolveAdapter(agent)

    const credential = account ? accountCredential(agent, user.id, account) : undefined
    if (account && credential == null) throw notFound('agent_account_not_found', 'Unknown account for this CLI.')
    try {
      return await adapter.commands(cwd, refresh === '1', credential ?? undefined)
    } catch (err) {
      throw cliUnavailable(
        adapter,
        'command_list_unavailable',
        'Could not read commands from {label}: {error}.',
        err,
      )
    }
  })
}

/** Recent models offered at the top of a picker: enough to find yesterday's choice, not a history. */
const RECENT_MODELS = 5

/**
 * The account's latest models with one CLI, most recent first. The session's announced model
 * comes first, the configured one when no session opened yet; benchmark runs are not choices the
 * user made.
 */
export function recentModels(db: AppContext['db'], userId: string, agent: AgentKind): string[] {
  const rows = db.select({ model: conversations.model, config: conversations.config })
    .from(conversations)
    .where(and(eq(conversations.userId, userId), eq(conversations.agent, agent), isNull(conversations.benchmarkId)))
    .orderBy(desc(conversations.updatedAt))
    .limit(100)
    .all()
  const recent: string[] = []
  for (const row of rows) {
    let model = row.model
    if (!model) {
      try { model = parseAgentConfig(row.config).model } catch { model = null }
    }
    if (typeof model !== 'string' || !model || recent.includes(model)) continue
    recent.push(model)
    if (recent.length === RECENT_MODELS) break
  }
  return recent
}

