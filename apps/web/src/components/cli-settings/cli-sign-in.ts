import { isHostLoginAgent, type BuiltinAgent, type HostLoginAgent } from '@sillage/protocol'
import { isExtraAccountAgent, useAgentAccounts } from '../../lib/agent-accounts'
import { useClaudeHostLogin } from '../../lib/claude-accounts'
import { useHostLogin } from '../../lib/host-logins'
import { useTranslate } from '../../lib/i18n'
import { useOpencodeProviders } from '../../lib/opencode-providers'
import { useCurrentUser } from '../../lib/session'

/** What a CLI answers with: the machine's own sign-in, an account saved in Sillage, or the providers connected to it. */
type SignedInBy = 'machine' | 'account' | 'providers'
const SIGNED_IN_BY: Record<BuiltinAgent, SignedInBy> = {
  claude: 'machine', codex: 'machine', grok: 'machine', copilot: 'machine',
  // It keeps no sign-in of its own that a conversation could use.
  antigravity: 'account',
  opencode: 'providers',
}

export interface CliSignIn {
  by: SignedInBy
  /** `unknown`: nobody could tell, or the reader is not told. */
  state: 'checking' | 'connected' | 'disconnected' | 'unknown'
  /** Who it answers for, when the CLI says. */
  who?: string | null
  /** When it was last asked. */
  at?: number
}

/**
 * Whether a conversation started now would be answered, from what the CLI itself says of its sign-in.
 * Only administrators may ask about what the whole machine shares.
 */
export function useCliSignIn(agent: BuiltinAgent): CliSignIn {
  const by = SIGNED_IN_BY[agent]
  return { by, ...useAnswer(agent, by) }
}

function useAnswer(agent: BuiltinAgent, by: SignedInBy): Omit<CliSignIn, 'by'> {
  const t = useTranslate()
  const { data: user } = useCurrentUser()
  const admin = user?.isAdmin === true
  const claude = useClaudeHostLogin()
  const hosted = isHostLoginAgent(agent)
  const host = useHostLogin(hosted ? agent : ('codex' satisfies HostLoginAgent), admin && hosted)
  const saved = useAgentAccounts(by === 'account' && isExtraAccountAgent(agent) ? agent : null)
  const opencode = useOpencodeProviders(admin && by === 'providers')

  if (by === 'account') {
    const { query, summaries } = saved
    if (!summaries) return { state: query.isError ? 'unknown' : 'checking' }
    const ready = summaries.find((account) => account.ready)
    return { state: ready ? 'connected' : 'disconnected', who: ready?.label, at: query.dataUpdatedAt }
  }
  if (!admin) return { state: 'unknown' }
  if (by === 'providers') {
    const { data, isPending, dataUpdatedAt } = opencode
    if (!data) return { state: isPending ? 'checking' : 'unknown' }
    // Its free models answer without any provider: it is never signed out.
    const names = data.providers.filter(({ connections }) => connections.some((one) => !one.needsAuth)).map(({ name }) => name)
    return { state: 'connected', who: names.join(', ') || t('cliState.opencode.free'), at: dataUpdatedAt }
  }
  // Claude's own answers through its account page's route, with an address and an expiry.
  if (!hosted) {
    const { data, isPending } = claude
    if (isPending) return { state: 'checking' }
    return { state: data && data.state !== 'unavailable' ? data.state : 'unknown', who: data?.email, at: data?.checkedAt }
  }
  const { data, isPending, dataUpdatedAt } = host
  if (isPending) return { state: 'checking' }
  return {
    state: !data || data.state === 'unavailable' ? 'unknown' : data.state === 'disconnected' ? 'disconnected' : 'connected',
    who: data?.identity ?? (data?.state === 'env' ? t('hostLogin.state.env') : null),
    at: dataUpdatedAt,
  }
}
