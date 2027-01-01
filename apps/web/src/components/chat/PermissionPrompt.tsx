import { ShieldQuestion } from 'lucide-react'
import { useMemo } from 'react'
import { offeredApprovals } from '@sillage/protocol'
import type { PermissionItem } from '../../lib/chat-fold'
import { useThreadActions } from '../../lib/thread-host'
import { proposedFiles } from '../../lib/edit-files'
import { useTranslate } from '../../lib/i18n'
import { ownChoices } from '../../lib/permission-choices'
import { permissionQuestion } from '../../lib/permission-question'
import { toolLabel } from '../../lib/tool-presentation'
import { pushToast } from '../../lib/toasts'
import { useUpdateCliOptions, useUserSettings } from '../../lib/user-settings'
import { usePhoneLayout } from '../../lib/viewport'
import { EditDiff } from '../tools/EditDiff'
import { Button, ClampedBlock } from '../ui'
import { HighlightedCode } from './HighlightedCode'
import { NarrowLabel, RequestActions, RequestCard, useRequestAnswer } from './RequestCard'

/** Longer than a passing message: it holds the only way back that needs no search. */
const NEVER_ASK_TOAST_MS = 15_000

export function PermissionPrompt({
  conversationId,
  permission,
  canDecide,
}: {
  conversationId: string
  permission: PermissionItem & { position?: number }
  canDecide: boolean
}) {
  const { decidePermission } = useThreadActions(permission.position)
  const t = useTranslate()
  const { answer, button, error } = useRequestAnswer<string>()
  const pending = permission.status === 'pending'
  // Only the approvals the CLI can keep: a session button it would apply once misleads.
  const offered = offeredApprovals(permission.suggestions)
  const choices = permission.exact ? ownChoices(permission.suggestions, t) : null
  const chosen = choices?.find(({ id }) => id === permission.option)?.label
  // A plain yes or no is already how it ended.
  const own = chosen && chosen !== t('permission.allow') && chosen !== t('permission.deny') ? chosen : null
  // On a phone the card asks in one short sentence. Everywhere it says what is asked once, and shows what would be written.
  const phone = usePhoneLayout()
  const question = pending ? permissionQuestion(permission) : null
  // In full access, a request looks like a bug: say it is Claude Code's, and offer to end them.
  const unexpected = pending && permission.neverAskOffer === true
  const settings = useUserSettings(unexpected && canDecide).data
  const update = useUpdateCliOptions()
  // The setting moves before the answer is in: the pressed button stays until then.
  const offersNeverAsk = unexpected && (settings?.cliOptions.claude.neverAskInBypass === false || button('never').busy)
  const neverAsk = async () => {
    // The option first: refused, the request must stay open rather than be allowed for less than was asked.
    await update.mutateAsync({ claude: { neverAskInBypass: true } })
    pushToast({ kind: 'neverAsk' }, { ttlMs: NEVER_ASK_TOAST_MS })
    await decidePermission(conversationId, permission.id, 'allowed', 'once')
  }
  const said = question ? question.said : permission.description ? [permission.description] : []
  const detail = unexpected ? [...said, t('permission.neverAsk.why')] : said
  const files = useMemo(() => proposedFiles(permission.toolName, permission.input), [permission])
  const tool = question?.vars?.tool ?? toolLabel(permission.toolName)

  const STATUS_LABEL: Record<Exclude<PermissionItem['status'], 'pending'>, string> = {
    allowed: t('permission.status.allowed'),
    denied: t('permission.status.denied'),
    expired: t('request.status.expired'),
  }

  return (
    <RequestCard
      icon={ShieldQuestion}
      title={phone ? question ? t(question.key, question.vars) : permission.title ?? t('permission.title.past', { tool: permission.toolName })
        : t(pending ? 'permission.title.pending' : 'permission.title.past', { tool })}
      detail={detail.length > 0 ? detail.map((line) => <span key={line}>{line}</span>) : null}
      // Why it asks despite the session's mode, in the CLI's words: a safety check that bypass mode
      // does not lift otherwise looks like a bug. An added agent gives none, but may keep the answer.
      info={permission.reason ?? (choices?.some(({ scope }) => scope === 'always') ? t('permission.agentKeeps') : null)}
      pending={pending}
      canAnswer={canDecide}
      outcome={permission.status === 'pending' ? null : { label: STATUS_LABEL[permission.status], positive: permission.status === 'allowed' }}
      answered={own}
      error={pending ? error : null}
    >
      {files.length > 0 ? files.map((file, index) => (
        <div key={`${file.path}-${index}`} className="mt-3">
          <p className="mb-1.5 font-mono type-13 [overflow-wrap:anywhere] text-ink-soft" data-selectable>{file.path}</p>
          <EditDiff path={file.path} hunks={file.hunks} />
        </div>
      )) : <CallSubject permission={permission} whole={!phone} max={choices ? '24rem' : question ? '20rem' : '10rem'} />}
      {own && phone ? <p className="mt-2 wrap-anywhere text-sm text-ink-soft" data-request-answer>{own}</p> : null}
      {pending && canDecide && choices ? (
        // On a phone a main answer in the agent's own words takes the first line alone.
        <RequestActions long={choices[0]!.label !== t('permission.allow')}>
          {choices.map(({ id, label, scope, behavior }, index) => (
            <Button key={id} size="wrap" variant={behavior === 'deny' ? 'danger' : scope === 'once' && index === 0 ? 'primary' : 'secondary'} {...button(id)}
              onClick={() => void answer(id, () => decidePermission(conversationId, permission.id, behavior === 'allow' ? 'allowed' : 'denied', scope, id || undefined))}>
              <span className="min-w-0 wrap-anywhere whitespace-normal">{label}</span>
            </Button>
          ))}
        </RequestActions>
      ) : null}
      {pending && canDecide && !choices ? (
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
          {offersNeverAsk ? (
            <Button size="wrap" variant="secondary" {...button('never')} onClick={() => void answer('never', neverAsk)}>
              <span className="min-w-0 wrap-anywhere whitespace-normal">{t('permission.neverAsk.action')}</span>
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

/** What a call is about. `whole` where its own line is not in the thread meanwhile: what else it says is read here. */
function CallSubject({ permission: { input, title, toolName, status }, whole, max }: { permission: PermissionItem; whole: boolean; max: `${number}rem` }) {
  const t = useTranslate()
  const summary = summarizeInput(input, whole)
  if (summary) {
    return (
      <ClampedBlock max={max} title={title ?? toolName} decisive={status === 'pending'} className="sg-request-well mt-2.5 p-2 font-mono text-xs phone:mt-3 phone:px-3.5 phone:py-3 phone:type-13 phone:leading-[1.6]">
        <HighlightedCode code={summary.content} language={summary.language} wrap className="overflow-visible!" />
      </ClampedBlock>
    )
  }
  // An added agent may ask without a word of what for: whoever answers must know it.
  return input === null ? <p className="mt-2 text-xs text-ink-soft phone:type-13">{t('permission.unsaid')}</p> : null
}

/**
 * Call identity: command, path, or URL, otherwise full input JSON. Carry language to avoid
 * JSON-highlighting commands. A path or an address says little of a search or of a page read for
 * something: with `whole`, the other arguments follow it.
 */
export function summarizeInput(input: unknown, whole = false): { content: string; language: string } | null {
  if (input === null || input === undefined) return null
  // An added agent's own words, or the change or the arguments it asks for.
  if (typeof input === 'string') return { content: input, language: input.startsWith('diff --git ') ? 'diff' : input.startsWith('{') ? 'json' : '' }

  const fields = input as Record<string, unknown>
  if (typeof fields.command === 'string' && fields.command.length > 0) {
    return { content: fields.command, language: 'bash' }
  }
  for (const key of ['file_path', 'path', 'url']) {
    const value = fields[key]
    if (typeof value !== 'string' || value.length === 0) continue
    const others = whole ? Object.entries(fields).filter(([name, other]) => name !== key && name !== 'description' && other !== null && other !== undefined) : []
    return { content: [value, ...others.map(([name, other]) => `${name}: ${typeof other === 'string' ? other : JSON.stringify(other)}`)].join('\n'), language: '' }
  }
  return { content: JSON.stringify(input, null, 2), language: 'json' }
}
