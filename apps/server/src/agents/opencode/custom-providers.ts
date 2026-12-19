import type { Db } from '@sillage/db'
import { OPENCODE_RUNTIME_KINDS, type OpencodeCustomKind, type OpencodeCustomProviderDto } from '@sillage/protocol'
import { DomainError } from '../../errors.js'
import { readOpencodeCustomProviders, writeOpencodeCustomProviders } from '../../settings/app-settings.js'

/**
 * Model endpoints of the user's own, declared in Sillage: a server speaking OpenAI's or
 * Anthropic's API, or OpenCode's local runtimes (Ollama, LM Studio, vLLM) at another address.
 *
 * Like MCP servers, they live in Sillage's database and reach OpenCode in the launch
 * configuration of each server Sillage starts; `~/.config/opencode` is never written, so the
 * user's own file stays theirs and OpenCode's terminal interface does not see these. No secret
 * is kept here: an endpoint's key goes to OpenCode like any provider's, since a declared provider
 * shows up among its integrations with an API-key method (probed 2.5.1).
 */

/** OpenCode's runtime packages for the two API families (its `providers` documentation, 2.5.1). */
const PACKAGES: Partial<Record<OpencodeCustomKind, string>> = {
  openai: '@opencode/ai/providers/openai-compatible',
  anthropic: '@opencode/ai/providers/anthropic-compatible',
}

const PROBE_TIMEOUT_MS = 8_000

export class OpencodeCustomProviders {
  constructor(
    private readonly db: Db,
    /** Servers started before a change run without it: catalogs and the kept providers server start over. */
    private readonly changed: () => void,
  ) {}

  list(): OpencodeCustomProviderDto[] {
    return readOpencodeCustomProviders(this.db).sort((a, b) => a.name.localeCompare(b.name))
  }

  has(id: string): boolean {
    return this.list().some((provider) => provider.id === id)
  }

  save(provider: OpencodeCustomProviderDto): void {
    const runtime = OPENCODE_RUNTIME_KINDS.includes(provider.kind)
    writeOpencodeCustomProviders(this.db, [
      ...this.list().filter((entry) => entry.id !== provider.id),
      { ...provider, baseUrl: provider.baseUrl.replace(/\/+$/, ''), models: runtime ? [] : [...new Set(provider.models)] },
    ])
    this.changed()
  }

  remove(id: string): boolean {
    const kept = this.list().filter((entry) => entry.id !== id)
    if (kept.length === this.list().length) return false
    writeOpencodeCustomProviders(this.db, kept)
    this.changed()
    return true
  }

  /** OpenCode's `providers` configuration, keyed by provider ID. */
  config(): Record<string, unknown> {
    return Object.fromEntries(this.list().map((provider) => [provider.id, toProviderConfig(provider)]))
  }
}

export function toProviderConfig(provider: OpencodeCustomProviderDto): Record<string, unknown> {
  const settings = { baseURL: provider.baseUrl }
  const pkg = PACKAGES[provider.kind]
  // A runtime keeps OpenCode's own package, name and model discovery: only its address moves.
  if (!pkg) return { settings }
  return {
    name: provider.name,
    package: pkg,
    settings,
    models: Object.fromEntries(provider.models.map((model) => [model, {}])),
  }
}

/**
 * Asks an endpoint which models it serves, before it is saved: the dialog lists them, and an
 * address or key that does not work is found there rather than at the first turn. Administrators
 * only, like the rest: the request leaves from the server and may target its private network,
 * which is the point (a runtime on another machine of the house).
 */
export async function probeEndpoint(kind: OpencodeCustomKind, baseUrl: string, key?: string): Promise<string[]> {
  const base = baseUrl.replace(/\/+$/, '')
  if (kind === 'ollama') {
    // OpenCode derives the native routes from the `/v1` address the same way.
    const { models } = await readJson<{ models?: { model?: unknown; name?: unknown }[] }>(`${base.replace(/\/v1$/, '')}/api/tags`, bearer(key))
    return names((models ?? []).map((model) => model.model ?? model.name))
  }
  const headers = kind === 'anthropic'
    ? { ...(key ? { 'x-api-key': key } : {}), 'anthropic-version': '2023-06-01' }
    : bearer(key)
  const { data } = await readJson<{ data?: { id?: unknown }[] }>(`${base}/models`, headers)
  return names((data ?? []).map((model) => model.id))
}

const bearer = (key?: string): Record<string, string> => (key ? { authorization: `Bearer ${key}` } : {})
const names = (values: unknown[]) => [...new Set(values.filter((value): value is string => typeof value === 'string' && value !== ''))].sort()

async function readJson<T>(url: string, headers: Record<string, string>): Promise<T> {
  const unreachable = (reason: string) =>
    new DomainError('opencode_endpoint_unreachable', 'Could not read the models of {url}: {reason}.', { status: 502, params: { url, reason } })
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) }).catch((err: unknown) => {
    throw unreachable(err instanceof Error ? (err.cause instanceof Error ? err.cause.message : err.message) : String(err))
  })
  if (!response.ok) throw unreachable(`HTTP ${response.status}`)
  try {
    return await response.json() as T
  } catch {
    throw unreachable('the answer is not JSON')
  }
}
