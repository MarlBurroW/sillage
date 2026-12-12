import type { Db } from '@sillage/db'
import type { OpencodeProviderModelsDto, OpencodeShownModels } from '@sillage/protocol'
import { readOpencodeShownModels, writeOpencodeShownModels } from '../../settings/app-settings.js'
import type { CatalogModel } from './model-catalog.js'

/**
 * Which models of each provider Sillage offers (Settings › OpenCode providers › Models). A
 * provider such as NanoGPT or OpenRouter brings hundreds of models at once, and they would all
 * land in the model picker.
 *
 * Sillage filters the catalog it reads instead of asking OpenCode to: OpenCode 2.5.1 has no list
 * of models to keep, only `providers.<id>.models.<model>.disabled`, one model at a time (probed:
 * a disabled model leaves `/api/model`). Turning a short selection into hundreds of disabled
 * entries would need the whole list before every launch, restart every OpenCode server at each
 * change, and break conversations already on a hidden model. Filtering here leaves OpenCode
 * whole: a hidden model is no longer offered, by the pickers, `list_models` or `start_session`,
 * but a conversation that uses it keeps it.
 */
export class OpencodeModelFilter {
  constructor(private readonly db: Db) {}

  read(): OpencodeShownModels {
    return readOpencodeShownModels(this.db)
  }

  /** Null offers every model of the provider again, those it adds later included. */
  set(provider: string, shown: string[] | null): void {
    const { [provider]: _previous, ...others } = this.read()
    writeOpencodeShownModels(this.db, shown === null ? others : { ...others, [provider]: [...new Set(shown)] })
  }
}

/** `provider/model`: OpenCode's provider IDs hold no slash, model IDs may (OpenRouter's). */
export const providerOf = (value: string): string => value.slice(0, Math.max(0, value.indexOf('/')))

/**
 * The catalog as offered. When OpenCode's default is hidden, the first model offered takes its
 * place, as when OpenCode names none: a new conversation must not start on a hidden model. When
 * every model is hidden, OpenCode chooses (the default stays null).
 */
export function offeredListing<T extends { models: CatalogModel[]; defaultModel: string | null }>(
  listing: T,
  shown: OpencodeShownModels,
): T {
  const kept = new Map(Object.entries(shown).map(([provider, models]) => [provider, new Set(models)]))
  const offered = (value: string) => kept.get(providerOf(value))?.has(value) ?? true
  const models = listing.models.filter((model) => offered(model.value))
  if (models.length === listing.models.length) return listing
  const { defaultModel } = listing
  return { ...listing, models, defaultModel: defaultModel === null || offered(defaultModel) ? defaultModel : models[0]?.value ?? null }
}

/**
 * Every provider of the catalog with all its models, for the selection window. A selection only
 * holds models still listed: one the provider dropped is left out.
 */
export function providerModels(models: CatalogModel[], shown: OpencodeShownModels): OpencodeProviderModelsDto[] {
  const providers = new Map<string, OpencodeProviderModelsDto>()
  for (const model of models) {
    const id = providerOf(model.value)
    const provider = providers.get(id) ?? { id, name: model.group, models: [], shown: null }
    provider.models.push({ value: model.value, name: model.name })
    providers.set(id, provider)
  }
  return [...providers.values()]
    .map((provider) => {
      const kept = shown[provider.id] ? new Set(shown[provider.id]) : null
      return kept ? { ...provider, shown: provider.models.map((model) => model.value).filter((value) => kept.has(value)) } : provider
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}
