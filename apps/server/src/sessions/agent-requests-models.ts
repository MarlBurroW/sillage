import { eq } from 'drizzle-orm'
import { acpAgents, type ApiTokenRow, type Db, type ProjectRow } from '@sillage/db'
import {
  agentConfigSchema,
  agentDefaultOf,
  agentKindSchema,
  builtinAgentSchema,
  builtinRow,
  effortFieldOf,
  effortOf,
  isAcpAgent,
  permissionPosture,
  readProjectDefaults,
  withEffort,
  type AcpAgentKey,
  type AgentConfig,
  type AgentKind,
  type AgentModelDto,
  type AgentModelsDto,
  type BuiltinAgent,
} from '@sillage/protocol'
import { offeredAgents } from '../acp-agents/known.js'
import { installedModels, type AgentRegistry } from '../agents/registry.js'
import { AgentStartError } from '../agents/start-error.js'
import { readExecutionPolicy } from '../auth/api-tokens.js'
import type { AppContext } from '../context.js'
import { DomainError } from '../errors.js'
import { resolveTaskConfig } from '../http/v1/config.js'
import { allowedModels, assertAgentAllowed } from '../http/v1/execution-policy.js'
import { readUserSettings } from '../settings/user-settings.js'
import { Refusal, type Requester, type StartSessionPayload } from './agent-requests-shared.js'
import type { SessionManager } from './session-manager.js'

/** CLI, model and effort of what agents launch (`start_session`, `schedule_task`, `create_automation`), and the `list_models` catalog they choose from. */

/** How long a launch waits for a cold model catalog before starting with the CLI's own defaults. Warm catalogs answer instantly; a cold probe boots a CLI, which on Windows can outlast the caller's wait, and the probe keeps running to warm the cache for the next launch. */
const DEFAULTS_BUDGET_MS = 3000

/** `fallback` when `promise` outlasts `ms`; the promise keeps running, which is wanted for probes that warm a cache. Rejections also yield the fallback: callers here treat an unreachable catalog like a slow one. Only an added agent that cannot start is refused: nothing must be written for it. */
function withinBudget<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => resolve(fallback), ms)
    promise.then(
      (value) => { clearTimeout(timer); resolve(value) },
      (err) => { clearTimeout(timer); if (err instanceof AgentStartError) reject(err); else resolve(fallback) },
    )
  })
}

export class LaunchConfigs {
  constructor(
    private readonly ctx: AppContext,
    private readonly registry: AgentRegistry,
    private readonly sessions: Pick<SessionManager, 'modelsFor'>,
  ) {}

  /** A key or, for an agent an administrator added, what people call it: its name, or its key without the prefix. */
  parseAgent(value: unknown, fallback: AgentKind, token?: ApiTokenRow): AgentKind {
    if (value === undefined || value === null || value === '') return fallback
    const wanted = typeof value === 'string' ? value.toLowerCase() : value
    const parsed = agentKindSchema.safeParse(wanted)
    if (parsed.success) return parsed.data

    // A token hears only of the agents it may start.
    const policy = token ? readExecutionPolicy(token) : null
    const added = offeredAgents(this.ctx.db).filter(({ key }) => !policy || policy.agents.some((rule) => rule.agent === key))
    const called: AgentKind[] = added.filter(({ name, slug }) => name.toLowerCase() === wanted || slug === wanted).map(({ key }) => key)
    // The ACP registry has a Grok Build too: a name shared with a built-in CLI does not choose either.
    if (called.length > 0) called.push(...builtinAgentSchema.options.filter((kind) => this.registry.adapter(kind).label.toLowerCase() === wanted))
    if (called.length === 1) return called[0]!
    const listed = (agents: AgentKind[]) => agents.map((agent) => describeAgent(this.ctx.db, agent)).join(', ')
    throw new Refusal(called.length > 0
      ? `Several agents are called “${String(value)}”: pass the key instead (${listed(called)}).`
      : `Unknown CLI “${String(value)}”. Available values: ${listed([...builtinAgentSchema.options, ...added.map(({ key }) => key)])}.`)
  }

  /** Launched-session configuration matches interface proposals: project presets then account defaults for the selected CLI, overridden by requested model and effort. Agents cannot change other settings, especially permissions; delegated sessions gain no more latitude than human one-click launches. */
  async launchConfig(
    agent: AgentKind,
    project: ProjectRow | null,
    userId: string,
    payload: StartSessionPayload,
    token?: ApiTokenRow,
  ): Promise<AgentConfig> {
    if (token) {
      if (!project) throw new Refusal('Select a target project for this API token.')
      const override: Record<string, unknown> = {}
      if (payload.model !== undefined) override.model = payload.model
      if (payload.effort !== undefined) override[effortFieldOf(agent)] = payload.effort
      const resolved = await resolveTaskConfig(this.registry, token, project, {
        prompt: '', agent, config: override, worktreeId: null,
      }, readUserSettings(this.ctx.db, userId).agentDefaults, (config) => this.sessions.modelsFor(userId, config)).catch((err: unknown) => {
        // The task API names an added agent by its key, which programs read; an agent reads its name.
        if (isAcpAgent(agent) && err instanceof DomainError && err.params) {
          const { model, known, effort, allowed } = err.params
          if (err.code === 'model_unknown') throw this.unknownModel(agent, String(model), String(known))
          if (err.code === 'effort_unknown') throw this.unknownEffort(agent, model === agent ? '' : String(model), String(effort), String(allowed))
        }
        throw err
      })
      return resolved.config
    }
    const base =
      readProjectDefaults(project?.defaultConfig ?? null)[agent] ??
      agentDefaultOf(readUserSettings(this.ctx.db, userId).agentDefaults, agent)

    const requestedModel = typeof payload.model === 'string' ? payload.model.trim() : ''
    const requestedEffort = typeof payload.effort === 'string' ? payload.effort.trim().toLowerCase() : ''
    if (!requestedModel && !requestedEffort) {
      // Resolving sentinels reads the catalog: a cold one must not delay the session past the caller's wait, and the CLI applies the same defaults itself.
      return withinBudget(this.registry.adapter(agent).resolveDefaults(base), DEFAULTS_BUDGET_MS, base)
    }

    const listing = await this.sessions.modelsFor(userId, base).catch(() => null)
    const catalog = listing?.models ?? []

    let config: AgentConfig = { ...base }
    if (requestedModel) {
      const model = matchModel(catalog, requestedModel)
      // An added agent that gave options and no model has none to choose, where an empty catalog says nothing.
      if (!model && (catalog.length > 0 || listing?.options?.length)) {
        throw this.unknownModel(agent, requestedModel, catalog.map(nameModel).join(', '))
      }
      config = { ...config, model: model?.value ?? requestedModel }
    }

    // Effective model after defaults resolution determines which
    // effort levels are available.
    config = await this.registry.adapter(agent).resolveDefaults(config)

    const model = catalog.find((entry) => entry.value === config.model) ?? catalog.find((entry) => entry.isDefault)
    const efforts = effortsOf(listing, model)
    const current = effortOf(config)
    if (!requestedEffort && model?.defaultEffort && efforts.length > 0 && !efforts.includes(current)) {
      // Requested models use their own default effort rather than inherited defaults,
      // matching interface selection and avoiding invalid launches.
      config = withEffort(config, model.defaultEffort)
    }

    if (requestedEffort) {
      const effort = matchEffort(efforts, requestedEffort)
      if (!effort) throw this.unknownEffort(agent, config.model, requestedEffort, efforts.join(', '))
      config = withEffort(config, effort)
    }

    const parsed = agentConfigSchema.safeParse(config)
    if (!parsed.success) throw new Refusal(`Configuration refused: ${parsed.error.issues[0]?.message ?? 'invalid'}.`)
    return parsed.data
  }

  private unknownModel(agent: AgentKind, model: string, available: string): Refusal {
    return new Refusal(`Unknown model “${model}” for ${describeAgent(this.ctx.db, agent)}. Available: ${available || 'none, omit `model`'}.`)
  }

  /** `model` is empty when the agent chooses it: an added one then goes by its name. */
  private unknownEffort(agent: AgentKind, model: string, effort: string, levels: string): Refusal {
    const added = !model && isAcpAgent(agent) ? describeAgent(this.ctx.db, agent) : null
    if (levels) return new Refusal(`Unknown effort “${effort}” for ${added ?? model}. Levels: ${levels}.`)
    return new Refusal(added ? `No effort level is known for ${added}: omit \`effort\`.` : `Model ${model} does not support effort settings: omit \`effort\`.`)
  }

  // --- list_models ---------------------------------------------------------------

  async listModels(
    requester: Pick<Requester, 'userId' | 'agent' | 'apiToken'>,
    project: ProjectRow | null,
    payload: Record<string, unknown>,
  ): Promise<string> {
    const agents: AgentKind[] =
      payload.agent === undefined || payload.agent === null || payload.agent === ''
        ? [...builtinAgentSchema.options, ...offeredAgents(this.ctx.db).map(({ key }) => key)]
        : [this.parseAgent(payload.agent, requester.agent, requester.apiToken)]

    const policy = requester.apiToken ? readExecutionPolicy(requester.apiToken) : null
    if (payload.agent) for (const agent of agents) assertAgentAllowed(policy, agent)
    // CLIs the user hid or the instance disabled are not probed: an explicit `agent` still names them so the answer explains their absence.
    const hidden = new Set<AgentKind>(readUserSettings(this.ctx.db, requester.userId).hiddenAgents)
    const listed = agents.filter((kind) => !policy || policy.agents.some((rule) => rule.agent === kind))
    // Each cold catalog boots a CLI: probing in sequence summed their startups and outran the caller's wait. Independent probes run together.
    const sections = await Promise.all(listed.map(async (agent) => {
      const head = `## ${describeAgent(this.ctx.db, agent)}`
      const { cli } = this.registry.adapter(agent)
      try {
        cli?.assertEnabled()
      } catch (err) {
        // An added agent says what it became: turned off, removed, never there.
        return `${head}\n${err instanceof AgentStartError ? err.message : 'Disabled in Sillage settings.'}`
      }
      if (hidden.has(agent) && !payload.agent) return `${head}\nHidden by the user in Sillage: pass \`agent: "${agent}"\` to list it anyway.`
      const defaults = await this.launchConfig(agent, project, requester.userId, {}, requester.apiToken).catch(() => null)
      const lines = await (defaults ? this.sessions.modelsFor(requester.userId, defaults) : installedModels(this.registry.adapter(agent)))
        .then((listing) => {
          if (listing.options && listing.models.length === 0) return [describeWithoutModel(listing, policy?.agents.find((rule) => rule.agent === agent)?.efforts)]
          return allowedModels(policy, agent, listing.models).map((model) => {
            const efforts = model.efforts.map((entry) => entry.value)
            return `- \`${model.value}\` (${model.displayName})${model.isDefault ? ' [CLI default]' : ''}${efforts.length > 0 ? ` — efforts: ${efforts.join(', ')}` : ''}`
          })
        })
        .catch(() => null)
      const headline = defaults
        ? `${head} — defaults: model ${describeModel(defaults)}, effort ${describeEffort(defaults)}`
        : head
      if (!lines) return `${headline}\nCatalog unavailable: the CLI may not be installed, or it did not answer in time.`
      return [headline, ...lines].join('\n')
    }))
    return `${sections.join('\n\n')}\n\nIn start_session, \`model\` accepts a value or display name, and \`effort: "max"\` selects the highest level when the model has no level with that name.`
  }
}

/** Effort levels of a model or, when an added agent has levels without a model to choose, of the agent. */
function effortsOf(listing: AgentModelsDto | null, model?: AgentModelDto): string[] {
  return (model?.efforts ?? listing?.options?.find((option) => option.role === 'effort')?.choices ?? []).map((entry) => entry.value)
}

/** An added agent that offers no model, or was never asked: it may have levels all the same, those of `allowed` for a token. */
function describeWithoutModel(listing: AgentModelsDto, allowed: string[] | null | undefined): string {
  const efforts = effortsOf(listing).filter((effort) => !allowed || allowed.includes(effort))
  return `No model known: omit \`model\`${efforts.length > 0 ? ` — efforts: ${efforts.join(', ')}` : ' and `effort`'}.`
}

function nameModel(model: AgentModelDto): string {
  return model.displayName && model.displayName !== model.value ? `${model.value} (${model.displayName})` : model.value
}

/** Finds models by agent-supplied names, often user labels such as 'Astra' or 'opus' instead of exact IDs. */
export function matchModel(catalog: AgentModelDto[], wanted: string): AgentModelDto | null {
  const needle = wanted.toLowerCase()
  const exact = catalog.find((model) => model.value.toLowerCase() === needle)
  if (exact) return exact
  const named = catalog.find((model) => model.displayName.toLowerCase() === needle)
  if (named) return named
  const partial = catalog.filter(
    (model) => model.value.toLowerCase().includes(needle) || model.displayName.toLowerCase().includes(needle),
  )
  // Require unique candidates: guessing between models would choose on behalf
  // of the user.
  return partial.length === 1 ? (partial[0] ?? null) : null
}

/** `max` selects a literal level when available (Codex has one below `ultra`), otherwise the model maximum. Users request maximum effort without knowing models may stop at `xhigh`. Catalog levels run lowest to highest. */
export function matchEffort(efforts: string[], wanted: string): string | null {
  if (efforts.includes(wanted)) return wanted
  if (wanted === 'max' || wanted === 'maximum') return efforts.at(-1) ?? null
  if (wanted === 'min' || wanted === 'minimum') return efforts[0] ?? null
  return null
}

/** `claude`, or `Goose (acp-goose)` for an added agent, which people know by its name. Same as `agentName` in `mcp/sillage-mcp.mjs`. */
export function describeAgent(db: Db, agent: AgentKind): string {
  const added = db.select({ name: acpAgents.name }).from(acpAgents).where(eq(acpAgents.key, agent as AcpAgentKey)).get()
  return added ? `${added.name} (${agent})` : agent
}

export function describeModel(config: AgentConfig): string {
  return config.model || 'CLI default'
}

export function describeEffort(config: AgentConfig): string {
  return effortOf(config) || 'CLI default'
}

/** What each CLI asks a person about, in the words a launching agent reads. */
const ASKS_BEFORE: Record<BuiltinAgent, string> = {
  claude: 'Permissions are manual, following project defaults: it will pause to ask the user before acting.',
  codex: 'It will ask for user approval outside its sandbox, following project defaults.',
  opencode: 'It will ask for user permission before writing or executing, following project defaults.',
  grok: 'It will ask for user permission before writing or executing, following project defaults.',
  antigravity: 'It will ask for user permission before writing or executing, following project defaults.',
  copilot: 'It will ask for user permission before using tools, paths or URLs, following project defaults.',
}

/**
 * Warns the launching agent that the session will stop and wait for the user (`asks` or
 * `unsandboxed` in `PERMISSION_POSTURE`), so it does not take the silence for progress. Without
 * its sandbox a session still stops for what its policy guards. A session that runs on its own,
 * or only partly asks, gets no sentence: a partial promise would mislead more than none. That of an
 * added agent is unknown, and is said to be.
 */
export function describePermissions(config: AgentConfig): string | null {
  const posture = permissionPosture(config)
  if (posture === 'unknown') return 'It may stop to ask; Sillage cannot tell when.'
  return (posture === 'asks' || posture === 'unsandboxed') ? builtinRow(ASKS_BEFORE, config.agent) ?? null : null
}
