import type { AgentKind, ConversationDto } from '@sillage/protocol'
import { agentConfigSchema } from '@sillage/protocol'
import { useMemo } from 'react'
import { useAntigravityAccounts } from './antigravity-accounts'
import { useClaudeAccounts, useClaudeHostLogin } from './claude-accounts'
import { useCodexAccounts } from './codex-accounts'
import { useCopilotAccounts } from './copilot-accounts'
import { useGrokAccounts } from './grok-accounts'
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
  const on = (kind: AgentKind) => enabled && conversation.isOwner && agent === kind
  const claude = useClaudeAccounts(on('claude')).data?.accounts
  const codex = useCodexAccounts(on('codex')).data?.accounts
  const grok = useGrokAccounts(on('grok')).data?.accounts
  const antigravity = useAntigravityAccounts(on('antigravity')).data?.accounts
  const copilot = useCopilotAccounts(on('copilot')).data?.accounts
  const cli = useCliSignInLabel(agent)
  const account = useMemo(() => {
    const parsed = agentConfigSchema.safeParse(conversation.config)
    return parsed.success && 'account' in parsed.data ? (parsed.data.account ?? null) : null
  }, [conversation.config])
  if (!enabled || !conversation.isOwner || agent === 'opencode') return null
  const list = { claude, codex, grok, antigravity, copilot }[agent] as { id: string; label: string }[] | undefined
  // Without extra accounts there is nothing to tell apart.
  if (!list || (list.length === 0 && !account)) return null
  if (!account) return cli
  return list.find((entry) => entry.id === account)?.label ?? t('composer.account.missing')
}
