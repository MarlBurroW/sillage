import { Link } from 'react-router-dom'
import type { AcpUseErrorCode } from '@sillage/protocol'
import { agentLabel } from '../../lib/agent-identities'
import { useConversation } from '../../lib/conversations'
import { useTranslate } from '../../lib/i18n'
import { useCurrentUser } from '../../lib/session'

/** Failures of an added agent a conversation keeps, and whether their cause is kept with the agent. */
const FAILURES = {
  agent_not_found: false,
  agent_removed: false,
  agent_disabled: false,
  agent_not_installed: true,
  agent_secret_missing: true,
  acp_sign_in_required: true,
  acp_protocol_unsupported: true,
  acp_start_failed: true,
  // About the message itself: the agent's own words are already in the thread.
  acp_turn_failed: false,
} satisfies Partial<Record<AcpUseErrorCode, boolean>>

type AgentFailureCode = keyof typeof FAILURES

export const isAgentFailure = (code: string): code is AgentFailureCode => Object.hasOwn(FAILURES, code)

/**
 * Why an added agent did not answer (docs/ACP-AGENTS.md, Errors). The journal holds the English
 * sentence a member may read, written again here in the reader's language. The cause may name a path
 * or a secret: only an administrator is led to it.
 */
export function AgentFailure({ conversationId, code, message }: { conversationId: string; code: AgentFailureCode; message: string }) {
  const t = useTranslate()
  const { data: conversation } = useConversation(conversationId)
  const { data: user } = useCurrentUser()
  if (!conversation) return <span className="break-words">{message}</span>
  const words = message.replace(/^.*? could not answer: /s, '')
  return <>
    <span className="font-medium whitespace-pre-wrap break-words">{t(`error.${code}`, { agent: agentLabel(conversation.agent), message: words })}</span>
    {FAILURES[code] && user?.isAdmin ? (
      <Link to={`/settings/${conversation.agent}`} className="mt-1 block w-fit underline underline-offset-2 hover:text-ink">{t('acp.error.cause')}</Link>
    ) : null}
  </>
}
