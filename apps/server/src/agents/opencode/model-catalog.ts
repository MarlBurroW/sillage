import { homedir } from 'node:os'
import { resolve } from 'node:path'
import type { Agent, Command, Config, ResponseBody } from '@sillage/opencode-bindings'
import type { ModelInfo, ModelRef, ProviderInfo } from '@sillage/opencode-bindings/v2'
import type { SlashCommandDto } from '@sillage/protocol'
import { OPENCODE_RUNTIME_KINDS, usableSlashCommands } from '@sillage/protocol'
import { CachedProbe, CachedProbeMap } from '../cached-probe.js'
import { withProbeServer } from './probe.js'
import type { OpencodeServer } from './server.js'
import { toSlashCommands } from './runner.js'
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
}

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
/** How long a probe waits for the models of a runtime declared in Sillage. */
const RUNTIME_FILL_MS = 5_000
/** A list a declared runtime is missing from is asked again sooner: the runtime may only be off. */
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
    private readonly timing = { runtimeFillMs: RUNTIME_FILL_MS, partialTtlMs: PARTIAL_TTL_MS },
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
    // OpenCode asks a declared runtime for its models, and lists them once it has answered.
    const runtimes = Object.keys(declared).filter((id) => (OPENCODE_RUNTIME_KINDS as readonly string[]).includes(id))
    const listing = await withProbeServer(await this.executable(), homedir(), (server, generation) =>
      generation === 2 ? listing2(server, runtimes, this.timing.runtimeFillMs) : listing1(server), declared)
    if (runtimes.some((id) => !listing.models.some((model) => model.provider === id))) this.retrySoon()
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
async function listing2(server: OpencodeServer, runtimes: string[] = [], runtimeFillMs = 0): Promise<Listing> {
  const [models, fallback, agents, providers] = await Promise.all([
    readModelsWith(server, runtimes, runtimeFillMs),
    server.get<{ data: ModelRef | null }>('/api/model/default'),
    readAgents2(server),
    // Names only: a failure leaves provider IDs as section titles.
    server.get<{ data?: ProviderInfo[] } | null>('/api/provider').then((response) => response?.data ?? [], () => []),
  ])
  const names = new Map(providers.map((provider) => [provider.id as string, provider.name]))
  const usable = models.filter((model) => model.enabled && model.status !== 'deprecated')
  const first = usable[0]
  return {
    models: providerSections(usable.map((model) => ({
      value: `${model.providerID}/${model.id}`,
      name: model.name,
      provider: model.providerID,
      variants: model.variants.map((variant) => variant.id).filter((id) => id !== 'default'),
      group: names.get(model.providerID) || model.providerID,
    }))),
    defaultModel: fallback.data ? `${fallback.data.providerID}/${fallback.data.id}` : first ? `${first.providerID}/${first.id}` : null,
    agents: agents.map((agent) => ({
      value: agent.id, label: agent.name, description: agent.description ?? null, mode: agent.mode, hidden: agent.hidden,
    })),
  }
}

/**
 * The list fills in passes and no event says when it is whole. Probed 2.5.1: models of connected
 * and declared providers are in the first list that is not empty, but those of a runtime whose
 * address Sillage declares (Ollama, LM Studio, vLLM) only come once it has answered, seconds later
 * on a slow link, and never when it is off. Read until each has a model, or give up.
 */
async function readModelsWith(server: OpencodeServer, runtimes: string[], fillMs: number): Promise<ModelInfo[]> {
  let models = await readModels2(server)
  const deadline = Date.now() + fillMs
  while (runtimes.some((id) => !models.some((model) => model.providerID === id)) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 250))
    models = (await server.get<{ data: ModelInfo[] }>('/api/model')).data
  }
  return models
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

