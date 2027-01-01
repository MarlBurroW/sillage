import { TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { conversationPath, type ClaudeAccountDto, type ConversationDto, sessionReference, type HandoffDto, type WorktreeDto } from '@sillage/protocol'
import type { ChatState } from '@sillage/protocol/chat-state'
import { AgentIcon } from '../../components/AgentIcon'
import { columnLabel } from '../../components/board/columns'
import { UsageSummary } from '../../components/chat/UsageSummary'
import { CopyKey, CutText } from '../../components/ui'
import { useSessionAccountName } from '../../lib/account-name'
import { agentLabel } from '../../lib/agent-identities'
import { cardHref } from '../../lib/card-refs'
import { formatDateTime } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { sessionOriginLabel } from '../../lib/session-rows'
import { useProjects } from '../../lib/projects'
import { sessionVersionGap } from '../../lib/session-version'

/**
 * What a session is made of, a fact a line: what runs it, where it works, what it comes from, what it
 * used. Everything it used comes from the fold: the journal is the sole display source (I2), and alone
 * carries the detail of cached tokens.
 */
export function SessionFacts({ conversation, state, worktree, origin, continued, handoff, billingAccount }: {
  conversation: ConversationDto
  state: ChatState
  worktree: WorktreeDto | undefined
  /** Conversation this one was forked from. */
  origin: ConversationDto | undefined
  /** Conversation this one continues in another CLI. */
  continued: ConversationDto | undefined
  handoff: HandoffDto | undefined
  billingAccount: ClaudeAccountDto | null | undefined
}) {
  const t = useTranslate()
  const { data: projects } = useProjects()
  const project = projects?.find((entry) => entry.id === conversation.projectId)
  const account = useSessionAccountName(conversation)
  const agent = agentLabel(conversation.agent)
  // The process that holds the conversation, not the binary installed now: after an update an open session keeps the old one until it exits.
  const gap = sessionVersionGap(conversation.agent, state.cliVersion)
  const folder = worktree?.path ?? project?.workspacePath
  const { card } = conversation

  return (
    <>
      <div className="facts-head">
        <AgentIcon agent={conversation.agent} size={20} />
        <div className="min-w-0 flex-1">
          <p className="font-semibold break-words text-ink">{conversation.title}</p>
          <p className="text-xs text-ink-faint">{[project?.name ?? (conversation.projectId ? null : t('discussions.personal')), agent].filter(Boolean).join(', ')}</p>
        </div>
      </div>
      <dl className="facts">
        {state.model ? <Fact label={t('composer.setting.model')}><span className="font-mono text-xs">{state.model}</span></Fact> : null}
        {account ? <Fact label={t('shell.preview.account')}>{account}</Fact> : null}
        {state.cliVersion ? (
          <Fact label={t('session.fact.version')}>
            <span className="font-mono text-xs">{state.cliVersion}</span>
            {gap ? <span className="mt-1 flex items-start gap-1.5 text-xs text-caution"><TriangleAlert size={14} aria-hidden="true" className="mt-px shrink-0" />{gap}</span> : null}
          </Fact>
        ) : null}
        <Fact label={t('session.fact.usage')}><span className="flex flex-wrap gap-x-3 not-has-[*]:hidden"><UsageSummary account={billingAccount} rateLimit={state.rateLimit} costUsd={state.costUsd} inputTokens={state.inputTokens} outputTokens={state.outputTokens}
          cacheCreationTokens={state.cacheCreationTokens} cacheReadTokens={state.cacheReadTokens} /></span></Fact>
        {conversation.projectId ? <Fact label={t('session.fact.place')}>{worktree ? <span className="font-mono text-xs">{worktree.name}</span> : t('conversation.meta.projectFolder')}</Fact> : null}
        {folder ? <Fact label={t('session.fact.folder')} copy={folder}><CutText text={folder} className="block font-mono text-xs" /></Fact> : null}
        {card && conversation.projectId ? (
          <Fact label={t('session.fact.card')}>
            <Link to={cardHref(conversation.projectId, card.number)} className="facts-link">#{card.number} {card.title}</Link><span className="text-ink-faint">, {columnLabel(card.column)}</span>
          </Fact>
        ) : null}
        {/* A fork looks like what it comes from: without its origin, two threads of the same name could not be told apart. */}
        {origin ? <Fact label={t('session.fact.fork')}><Link to={conversationPath(origin)} className="facts-link">{origin.title}</Link></Fact> : null}
        {continued ? <Fact label={t('session.fact.continues')}><Link to={conversationPath(continued)} className="facts-link">{continued.title}</Link><span className="text-ink-faint">, {agentLabel(continued.agent)}</span></Fact> : null}
        {/* One can write in it as in any other, but something else drives it too: an unasked turn must have a known sender. */}
        {conversation.origin ? <Fact label={t('session.fact.origin')}>{sessionOriginLabel(t, conversation.origin)}</Fact> : null}
        <Fact label={t('session.fact.created')}>{formatDateTime(conversation.createdAt, { dateStyle: 'long', timeStyle: 'short' })}</Fact>
        <Fact label={t('session.fact.reference')} copy={sessionReference(conversation.id)}><CutText text={sessionReference(conversation.id)} className="block font-mono text-xs" /></Fact>
      </dl>
      {/* The very block a continuation received: one checks what was left out before saying it again. */}
      {handoff ? (
        <details className="facts-handoff">
          <summary>{t('conversation.meta.handoff')}<span className="text-ink-faint">{t('conversation.meta.handoffSize', { kilobytes: Math.max(1, Math.round(handoff.bytes / 1000)), budget: Math.round(handoff.budgetTokens / 1000) })}</span></summary>
          <pre tabIndex={0}>{handoff.text}</pre>
        </details>
      ) : null}
    </>
  )
}

function Fact({ label, copy, children }: { label: string; copy?: string; children: ReactNode }) {
  const t = useTranslate()
  return <>
    <dt>{label}</dt>
    <dd data-selectable>{copy === undefined ? <span className="min-w-0">{children}</span> : <><span className="min-w-0 flex-1">{children}</span><CopyKey text={copy} label={t('session.fact.copy', { what: label })} className="-my-1" /></>}</dd>
  </>
}
