import { homedir } from 'node:os'
import { resolve } from 'node:path'
import type { Agent, Command, Config, ResponseBody } from '@sillage/opencode-bindings'
import type { ModelInfo, ModelRef, ProviderInfo } from '@sillage/opencode-bindings/v2'
import type { SlashCommandDto } from '@sillage/protocol'
import { usableSlashCommands } from '@sillage/protocol'
import { CachedProbe, CachedProbeMap } from '../cached-probe.js'
import { withProbeServer } from './probe.js'
import type { OpencodeServer } from './server.js'
import { toSlashCommands } from './catalog.js'
import { readAgents2, readCommands2, readModels2, toSlashCommands2 } from './v2/catalog.js'

/**
 * opencode catalogs from disposable server: connected-provider models, primary agents, directory
 * slash commands.
 *
 * Like other CLIs, no hardcoding; cache because probes start processes. Resolve binary per probe to
 * detect installation while daemon runs. Both majors land in one shape, so the adapter never asks
 * which server answered.
 */

type Providers = ResponseBody<'config.providers'>

export interface CatalogModel {
  /** `provider/model`, as conversations store it. */
  value: string
  name: string
  provider: string
  /** opencode effort variants. */
  variants: string[]
  /** Provider display name, the picker's section. */
  group: string
  /** Context window opencode reports (models.dev's limit), null when absent. */
  contextWindow: number | null
}

const contextLimit = (limit: { context?: unknown } | undefined): number | null =>
  typeof limit?.context === 'number' && limit.context > 0 ? limit.context : null

export interface CatalogAgent {
  /** What prompts name: the 1.x name, the 2.x ID. */
  value: string
  label: string
  description: string | null
  mode: 'primary' | 'subagent' | 'all'
  hidden: boolean
}

interface Listing {
  models: CatalogModel[]
  /** Model opencode would choose when unnamed. */
  defaultModel: string | null
  agents: CatalogAgent[]
}

const MODELS_TTL_MS = 60 * 60 * 1000
const COMMANDS_TTL_MS = 5 * 60 * 1000
/** How long a probe waits for the models of what Sillage declares, and for the list to settle. */
const DECLARED_FILL_MS = 5_000
/** A list a declared provider is missing from is asked again sooner: a runtime may only be off. */
const PARTIAL_TTL_MS = 5 * 60 * 1000

export class OpencodeCatalog {
  private readonly models = new CachedProbe(MODELS_TTL_MS, () => this.probeModels())
  private retry: NodeJS.Timeout | null = null
  private readonly commandProbes = new CachedProbeMap<{ commands: SlashCommandDto[] }>(
    COMMANDS_TTL_MS,
    (cwd) => this.probeCommands(cwd),
    (cwd) => resolve(cwd),
  )

  constructor(
    private readonly executable: () => Promise<string>,
    /** Providers declared in Sillage: a probe without them would miss their models. */
    private readonly declared: () => Record<string, unknown> = () => ({}),
    private readonly timing = { fillMs: DECLARED_FILL_MS, partialTtlMs: PARTIAL_TTL_MS },
  ) {}

  invalidate(): void {
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    this.models.invalidate()
    this.commandProbes.invalidate()
  }

  list(force = false): Promise<Listing & { fetchedAt: number }> {
    return this.models.read(force)
  }

  commands(cwd: string, force = false): Promise<{ commands: SlashCommandDto[]; fetchedAt: number }> {
    return this.commandProbes.read(cwd, force)
  }

  private async probeModels(): Promise<Listing> {
    const declared = this.declared()
    const expected = Object.keys(declared)
    const listing = await withProbeServer(await this.executable(), homedir(), (server, generation) =>
      generation === 2 ? listing2(server, expected, this.timing.fillMs) : listing1(server), declared)
    if (expected.some((id) => !listing.models.some((model) => model.provider === id))) this.retrySoon()
    return listing
  }

  /** Without this, a runtime switched on later would wait an hour for its models to show. */
  private retrySoon(): void {
    if (this.retry) clearTimeout(this.retry)
    this.retry = setTimeout(() => {
      this.retry = null
      this.models.invalidate()
    }, this.timing.partialTtlMs)
    this.retry.unref()
  }

  private async probeCommands(cwd: string): Promise<{ commands: SlashCommandDto[] }> {
    return withProbeServer(await this.executable(), cwd, async (server, generation) => ({
      commands: usableSlashCommands(generation === 2
        ? toSlashCommands2(await readCommands2(server))
        : toSlashCommands(await server.get<Command[]>('/command'))),
    }), this.declared())
  }
}

/**
 * 1.x: GET /config/providers returns usable providers (credentials/free), rather than GET
 * /provider listing roughly two hundred known providers.
 */
async function listing1(server: OpencodeServer): Promise<Listing> {
  const [providers, agents, config] = await Promise.all([
    server.get<Providers>('/config/providers'),
    server.get<Agent[]>('/agent'),
    server.get<Config>('/config'),
  ])
  const first = providers.providers[0]
  const fallback = first ? providers.default[first.id] : undefined
  return {
    models: providers.providers.flatMap((provider) => Object.values(provider.models).map((model) => ({
      value: `${provider.id}/${model.id}`,
      name: model.name,
      provider: provider.name,
      variants: Object.keys(model.variants ?? {}),
      group: provider.name,
      contextWindow: contextLimit(model.limit),
    }))),
    defaultModel: config.model ?? (first && fallback ? `${first.id}/${fallback}` : null),
    agents: agents.map((agent) => ({
      value: agent.name, label: agent.name, description: agent.description ?? null, mode: agent.mode, hidden: agent.hidden === true,
    })),
  }
}

/**
 * 2.x: GET /api/model already holds only usable models (probed 2.4.1: the free ones without
 * credentials). Variants include `default`, which means the model's own settings: Sillage's
 * "no variant".
 */
async function listing2(server: OpencodeServer, expected: string[] = [], fillMs = 0): Promise<Listing> {
  const [models, fallback, agents] = await Promise.all([
    readSettledModels(server, expected, fillMs),
    server.get<{ data: ModelRef | null }>('/api/model/default'),
    readAgents2(server),
  ])
  const usable = models.filter((model) => model.enabled && model.status !== 'deprecated')
  const names = await readProviderNames(server, new Set(usable.map((model) => model.providerID as string)))
  const first = usable[0]
  return {
    models: providerSections(usable.map((model) => ({
      value: `${model.providerID}/${model.id}`,
      name: model.name,
      provider: model.providerID,
      variants: model.variants.map((variant) => variant.id).filter((id) => id !== 'default'),
      group: names.get(model.providerID) || model.providerID,
      contextWindow: contextLimit(model.limit),
    }))),
    defaultModel: fallback.data ? `${fallback.data.providerID}/${fallback.data.id}` : first ? `${first.providerID}/${first.id}` : null,
    agents: agents.map((agent) => ({
      value: agent.id, label: agent.name, description: agent.description ?? null, mode: agent.mode, hidden: agent.hidden,
    })),
  }
}

/**
 * The list fills in passes during the first second or so, and no event says when it is whole.
 * Probed 2.5.1: the free models may come alone, then those of declared providers, in no fixed
 * order; a runtime whose address Sillage declares (Ollama, LM Studio, vLLM) is listed once it has
 * answered, seconds later on a slow link, and never when it is off. So the list is read until two
 * reads in a row agree and each declared provider has a model, or until the wait runs out.
 */
async function readSettledModels(server: OpencodeServer, expected: string[], fillMs: number): Promise<ModelInfo[]> {
  let models = await readModels2(server)
  const deadline = Date.now() + fillMs
  for (;;) {
    const before = models.length
    await new Promise((resolve) => setTimeout(resolve, 250))
    models = (await server.get<{ data: ModelInfo[] }>('/api/model')).data
    const whole = expected.every((id) => models.some((model) => model.providerID === id))
    if ((whole && models.length === before) || Date.now() >= deadline) return models
  }
}

/**
 * Provider names, the picker's section titles. `/api/provider` fills in passes like the models
 * (probed 2.5.1: empty at the first read, whole 300 ms later), so it is read once the models have
 * settled, and again for a second at most while a listed provider has no name. Names only: a
 * failure leaves provider IDs as titles.
 */
async function readProviderNames(server: OpencodeServer, listed: Set<string>): Promise<Map<string, string>> {
  const read = () => server.get<{ data?: ProviderInfo[] } | null>('/api/provider')
    .then((response) => new Map((response?.data ?? []).map((provider) => [provider.id as string, provider.name])), () => new Map<string, string>())
  let names = await read()
  for (let pass = 0; pass < 4 && [...listed].some((id) => !names.has(id)); pass++) {
    await new Promise((resolve) => setTimeout(resolve, 250))
    names = await read()
  }
  return names
}

/**
 * Models filed by provider: sections by provider name, the catalog's order kept inside. A
 * provider's Auto entry (GitHub Copilot's router, 2.2.7) leads its section: it is a choice of how
 * to pick, not one model among the others.
 */
export function providerSections(models: CatalogModel[]): CatalogModel[] {
  const sections = new Map<string, CatalogModel[]>()
  for (const model of models) {
    const section = sections.get(model.group) ?? []
    section.push(model)
    sections.set(model.group, section)
  }
  return [...sections.entries()].sort(([a], [b]) => a.localeCompare(b)).flatMap(([, section]) => [
    ...section.filter((model) => model.value.endsWith('/auto')),
    ...section.filter((model) => !model.value.endsWith('/auto')),
  ])
}

