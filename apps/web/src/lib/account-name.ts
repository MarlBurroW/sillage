import type { AgentKind, ConversationDto } from '@sillage/protocol'
import { agentConfigSchema } from '@sillage/protocol'
import { useMemo } from 'react'
import { isExtraAccountAgent, useAgentAccounts } from './agent-accounts'
import { useClaudeHostLogin } from './claude-accounts'
import { useTranslate } from './i18n'

/**
 * Name shown for "the CLI's own sign-in". For Claude, administrators see the address it is signed
 * into: "CLI sign-in" told nobody which of their subscriptions it was. Others keep the generic
 * name, since the host login belongs to whoever runs the machine.
 */
export function useCliSignInLabel(agent: AgentKind | null): string {
  const t = useTranslate()
  const { data } = useClaudeHostLogin()
  return agent === 'claude' && data?.state === 'connected' && data.email ? data.email : t('composer.account.cli')
}

/**
 * Account a session runs on, for places that describe a session rather than choose its account.
 * Null when there is nothing to tell: no account choice for this CLI, or a session of someone
 * else, whose accounts this user cannot see.
 */
export function useSessionAccountName(conversation: ConversationDto, enabled = true): string | null {
  const t = useTranslate()
  const agent = conversation.agent
  const owned = enabled && conversation.isOwner
  const { accounts: list } = useAgentAccounts(isExtraAccountAgent(agent) ? agent : null, owned)
  const cli = useCliSignInLabel(agent)
  const account = useMemo(() => {
    const parsed = agentConfigSchema.safeParse(conversation.config)
    return parsed.success && 'account' in parsed.data ? (parsed.data.account ?? null) : null
  }, [conversation.config])
  if (!owned || !isExtraAccountAgent(agent)) return null
  // Without extra accounts there is nothing to tell apart.
  if (!list || (list.length === 0 && !account)) return null
  if (!account) return cli
  return list.find((entry) => entry.id === account)?.label ?? t('composer.account.missing')
}
