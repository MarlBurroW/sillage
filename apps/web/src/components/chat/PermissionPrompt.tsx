import { ShieldQuestion } from 'lucide-react'
import { useMemo } from 'react'
import { offeredApprovals } from '@sillage/protocol'
import type { PermissionItem } from '../../lib/chat-fold'
import { decidePermission } from '../../lib/conversations'
import { proposedFiles } from '../../lib/edit-files'
import { useTranslate } from '../../lib/i18n'
import { permissionQuestion } from '../../lib/permission-question'
import { usePhoneLayout } from '../../lib/viewport'
import { EditDiff } from '../tools/EditDiff'
import { Button, ClampedBlock } from '../ui'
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
  // On a phone the card asks in one short sentence, and shows what would be written.
  const phone = usePhoneLayout()
  const question = phone && pending ? permissionQuestion(permission) : null
  const files = useMemo(() => phone ? proposedFiles(permission.toolName, permission.input) : [], [phone, permission])

  const STATUS_LABEL: Record<Exclude<PermissionItem['status'], 'pending'>, string> = {
    allowed: t('permission.status.allowed'),
    denied: t('permission.status.denied'),
    expired: t('request.status.expired'),
  }

  return (
    <RequestCard
      icon={ShieldQuestion}
      // CLI titles explain action and reason; fallback reconstructs a phrase from the tool name alone.
      title={question ? t(question.key, question.vars) : permission.title ?? t(pending ? 'permission.title.pending' : 'permission.title.past', { tool: permission.toolName })}
      detail={question ? question.said.length > 0 ? question.said.map((line) => <span key={line}>{line}</span>) : null : permission.description}
      // Why it asks despite the session's mode, in the CLI's words: a safety check that bypass mode
      // does not lift otherwise looks like a bug.
      info={permission.reason}
      pending={pending}
      canAnswer={canDecide}
      outcome={permission.status === 'pending' ? null : { label: STATUS_LABEL[permission.status], positive: permission.status === 'allowed' }}
      error={pending ? error : null}
    >
      {files.length > 0 ? files.map((file, index) => (
        <div key={`${file.path}-${index}`} className="mt-3">
          <p className="mb-1.5 font-mono type-13 [overflow-wrap:anywhere] text-ink-soft" data-selectable>{file.path}</p>
          <EditDiff path={file.path} hunks={file.hunks} />
        </div>
      )) : summary ? (
        <ClampedBlock max={question ? '20rem' : '10rem'} title={permission.title ?? permission.toolName} decisive={pending} className="sg-request-well mt-2.5 p-2 font-mono text-xs phone:mt-3 phone:px-3.5 phone:py-3 phone:type-13 phone:leading-[1.6]">
          <HighlightedCode code={summary.content} language={summary.language} wrap className="overflow-visible!" />
        </ClampedBlock>
      ) : null}
      {pending && canDecide ? (
        <RequestActions long={!offered.once}>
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
export function summarizeInput(input: unknown): { content: string; language: string } | null {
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
