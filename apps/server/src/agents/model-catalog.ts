import type { AgentModelsDto } from '@sillage/protocol'
import type { PriceCatalog } from '../pricing/catalog.js'
import { installedModels, type AgentAdapter } from './registry.js'

/** One catalog for both composers. Each caller projects the account data it can expose. */
export async function modelCatalog(
  adapter: AgentAdapter, prices: PriceCatalog | null, credential?: string, refresh = false,
): Promise<AgentModelsDto> {
  const listing = await installedModels(adapter, credential, refresh)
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
}
