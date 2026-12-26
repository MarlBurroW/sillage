import { ShieldQuestion } from 'lucide-react'
import { offeredApprovals } from '@sillage/protocol'
import type { PermissionItem } from '../../lib/chat-fold'
import { decidePermission } from '../../lib/conversations'
import { useTranslate } from '../../lib/i18n'
import { ownChoices } from '../../lib/permission-choices'
import { Button, cx } from '../ui'
import { HighlightedCode } from './HighlightedCode'
import { NarrowLabel, RequestActions, RequestCard, useRequestAnswer } from './RequestCard'

export function PermissionPrompt({
  conversationId,
  permission,
  canDecide,
}: {
  conversationId: string
  permission: PermissionItem
  canDecide: boolean
}) {
  const t = useTranslate()
  const { answer, button, error } = useRequestAnswer<string>()
  const pending = permission.status === 'pending'
  // Only the approvals the CLI can keep: a session button it would apply once misleads.
  const offered = offeredApprovals(permission.suggestions)
  const choices = permission.exact ? ownChoices(permission.suggestions, t) : null
  const chosen = choices?.find(({ id }) => id === permission.option)?.label

  const STATUS_LABEL: Record<Exclude<PermissionItem['status'], 'pending'>, string> = {
    allowed: t('permission.status.allowed'),
    denied: t('permission.status.denied'),
    expired: t('request.status.expired'),
  }

  return (
    <RequestCard
      icon={ShieldQuestion}
      // CLI titles explain action and reason; fallback reconstructs a phrase from the tool name alone.
      title={permission.title ?? t(pending ? 'permission.title.pending' : 'permission.title.past', { tool: permission.toolName })}
      detail={permission.description}
      // Why it asks despite the session's mode, in the CLI's words: a safety check that bypass mode
      // does not lift otherwise looks like a bug. An added agent gives none, but may keep the answer.
      info={permission.reason ?? (choices?.some(({ scope }) => scope === 'always') ? t('permission.agentKeeps') : null)}
      pending={pending}
      canAnswer={canDecide}
      outcome={permission.status === 'pending' ? null : { label: STATUS_LABEL[permission.status], positive: permission.status === 'allowed' }}
      error={error}
    >
      <CallSubject input={permission.input} className={choices ? 'max-h-96' : 'max-h-40'} />
      {chosen && chosen !== t('permission.allow') && chosen !== t('permission.deny') ? <p className="mt-2 wrap-anywhere text-sm text-ink-soft" data-request-answer>{chosen}</p> : null}
      {pending && canDecide && choices ? (
        <RequestActions>
          {choices.map(({ id, label, scope, behavior }, index) => (
            <Button key={id} size="wrap" variant={behavior === 'deny' ? 'danger' : scope === 'once' && index === 0 ? 'primary' : 'secondary'} {...button(id)}
              onClick={() => void answer(id, () => decidePermission(conversationId, permission.id, behavior === 'allow' ? 'allowed' : 'denied', scope, id || undefined))}>
              <span className="min-w-0 wrap-anywhere whitespace-normal">{label}</span>
            </Button>
          ))}
        </RequestActions>
      ) : null}
      {pending && canDecide && !choices ? (
        <RequestActions>
          {offered.once ? (
            <Button size="sm" {...button('once')} onClick={() => void answer('once', () => decidePermission(conversationId, permission.id, 'allowed', 'once'))}>
              {t('permission.allow')}
            </Button>
          ) : null}
          {offered.session ? (
            <Button size="sm" variant={offered.once ? 'secondary' : 'primary'} aria-label={t('permission.allowSession')} {...button('session')} onClick={() => void answer('session', () => decidePermission(conversationId, permission.id, 'allowed', 'session'))}>
              <NarrowLabel wide={t('permission.allowSession')} narrow={t('permission.allowSession.narrow')} />
            </Button>
          ) : null}
          <Button size="sm" variant="danger" {...button('deny')} onClick={() => void answer('deny', () => decidePermission(conversationId, permission.id, 'denied', 'once'))}>
            {t('permission.deny')}
          </Button>
        </RequestActions>
      ) : null}
    </RequestCard>
  )
}

/** What a call is about. */
function CallSubject({ input, className }: { input: unknown; className: string }) {
  const t = useTranslate()
  const summary = summarizeInput(input)
  if (summary) return <HighlightedCode code={summary.content} language={summary.language} wrap className={cx('sg-request-well mt-2.5 overflow-auto p-2 font-mono text-xs', className)} />
  // An added agent may ask without a word of what for: whoever answers must know it.
  return input === null ? <p className="mt-2 text-xs text-ink-soft">{t('permission.unsaid')}</p> : null
}

/**
 * Call identity: command, path, or URL, otherwise full input JSON. Carry language to avoid
 * JSON-highlighting commands.
 */
function summarizeInput(input: unknown): { content: string; language: string } | null {
  if (input === null || input === undefined) return null
  // An added agent's own words, or the change or the arguments it asks for.
  if (typeof input === 'string') return { content: input, language: input.startsWith('diff --git ') ? 'diff' : input.startsWith('{') ? 'json' : '' }

  const fields = input as Record<string, unknown>
  if (typeof fields.command === 'string' && fields.command.length > 0) {
    return { content: fields.command, language: 'bash' }
  }
  for (const key of ['file_path', 'path', 'url']) {
    const value = fields[key]
    if (typeof value === 'string' && value.length > 0) return { content: value, language: '' }
  }
  return { content: JSON.stringify(input, null, 2), language: 'json' }
}
