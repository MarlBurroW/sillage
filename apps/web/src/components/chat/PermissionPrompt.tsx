import { ShieldQuestion } from 'lucide-react'
import { offeredApprovals } from '@sillage/protocol'
import type { PermissionItem } from '../../lib/chat-fold'
import { decidePermission } from '../../lib/conversations'
import { useTranslate } from '../../lib/i18n'
import { Button } from '../ui'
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
  const { answer, button, error } = useRequestAnswer<'once' | 'session' | 'deny'>()
  const pending = permission.status === 'pending'
  const summary = summarizeInput(permission.input)
  // Only the approvals the CLI can keep: a session button it would apply once misleads.
  const offered = offeredApprovals(permission.suggestions)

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
      // does not lift otherwise looks like a bug.
      info={permission.reason}
      pending={pending}
      canAnswer={canDecide}
      outcome={permission.status === 'pending' ? null : { label: STATUS_LABEL[permission.status], positive: permission.status === 'allowed' }}
      error={error}
    >
      {summary ? (
        <HighlightedCode code={summary.content} language={summary.language} wrap className="sg-request-well mt-2.5 max-h-40 overflow-auto p-2 font-mono text-xs" />
      ) : null}
      {pending && canDecide ? (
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

/**
 * Call identity: command, path, or URL, otherwise full input JSON. Carry language to avoid
 * JSON-highlighting commands.
 */
function summarizeInput(input: unknown): { content: string; language: string } | null {
  if (input === null || input === undefined) return null
  if (typeof input === 'string') return { content: input, language: '' }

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
