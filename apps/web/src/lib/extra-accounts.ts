import { useEffect, useState } from 'react'
import { isHomeAccountAgent, useAgentAccounts, useCreateAgentAccount, type AccountSummary, type ExtraAccountAgent, type HomeAccount, type HomeAccountAgent } from './agent-accounts'
import { useUpdateAgentDefault, useUserSettings } from './user-settings'

/**
 * Additional CLI accounts for screens outside settings. Supplies logic and data only: a common
 * account list, the account opened for connection, and adoption of the first added account for
 * new conversations. Callers choose presentation; onboarding needs badges rather than renameable
 * cards. Addition differs: Claude creates accounts after its form (pasted token or guided login),
 * while the other CLIs create them first and log in within their private home.
 */
export type { ExtraAccountAgent } from './agent-accounts'

export interface ExtraAccountSummary extends Omit<AccountSummary, 'kind'> {
  /** Account used by this CLI's new conversations. */
  isDefault: boolean
}

export function useExtraAccounts(
  agent: ExtraAccountAgent,
  options: {
    /**
     * Use the first account added here for new conversations. Useful when the CLI itself appears
     * disconnected, avoiding an absent default login. Disable when already connected to preserve
     * its choice.
     */
    adoptAsDefault: boolean
    /** Name given to the account created by `begin`. */
    defaultLabel: string
  },
) {
  const { accounts: raw, summaries } = useAgentAccounts(agent)
  const create = useCreateAgentAccount()
  const { data: settings } = useUserSettings()
  const updateDefault = useUpdateAgentDefault()

  const defaults = settings?.agentDefaults[agent]
  const accounts: ExtraAccountSummary[] = (summaries ?? []).map(({ id, label, ready }) => ({
    id,
    label,
    ready,
    isDefault: defaults?.account === id,
  }))

  // Accounts present on entry were not added here.
  const [known, setKnown] = useState<Set<string> | null>(null)
  useEffect(() => {
    if (raw && known === null) setKnown(new Set(raw.map((account) => account.id)))
  }, [raw, known])
  const firstAdded = known ? (accounts.find((account) => !known.has(account.id) && account.ready)?.id ?? null) : null

  useEffect(() => {
    if (!options.adoptAsDefault || !defaults || defaults.account !== null || !firstAdded || updateDefault.isPending) return
    updateDefault.mutate({ ...defaults, account: firstAdded })
  }, [options.adoptAsDefault, defaults, firstAdded, updateDefault])

  const [openedId, setOpenedId] = useState<string | null>(null)
  // Claude's accounts come from its own form, so there is no home to create and sign in here.
  const home: HomeAccountAgent | null = isHomeAccountAgent(agent) ? agent : null
  const opened = home ? (raw?.find((account): account is HomeAccount => account.id === openedId && 'status' in account) ?? null) : null

  const begin = () => {
    if (home) create.mutate({ agent: home, label: options.defaultLabel }, { onSuccess: (account) => setOpenedId(account.id) })
  }

  return {
    accounts,
    /** Account added on this screen once connected, otherwise null. */
    firstAdded,
    /** The account being signed in, with its CLI, for `LoginControls`. Never a Claude account. */
    opened: home && opened ? { agent: home, account: opened } : null,
    /** Create the account to connect. Claude uses its own form. */
    begin,
    creating: create.isPending,
    close: () => setOpenedId(null),
  }
}
