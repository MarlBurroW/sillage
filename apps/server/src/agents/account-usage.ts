import type { AccountProviders } from './accounts.js'
import type { AgentAdapter } from './registry.js'
import { notFound } from '../errors.js'

/** Resolve only the signed-in user's credentials and never fall back to another login. */
export async function readAccountUsage(
  adapter: AgentAdapter, accounts: AccountProviders, userId: string, account: string | null, force = false,
) {
  if (!account) return adapter.usage(force)
  const credential = accounts.get(adapter.kind).credential(userId, account)
  if (credential === null || !adapter.usageForAccount) {
    throw notFound('agent_account_not_found', 'Unknown account for this CLI.')
  }
  return adapter.usageForAccount(account, credential, force)
}
