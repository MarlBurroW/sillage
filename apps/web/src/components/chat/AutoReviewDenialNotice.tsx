import { ShieldX } from 'lucide-react'
import { autoReviewDenialStale, type AutoReviewDenialState } from '@sillage/protocol/chat-state'
import type { NoticeItem } from '../../lib/chat-fold'
import { allowDeniedAction } from '../../lib/conversations'
import { useTranslate, type MessageKey, type MessageParams } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { Badge, Button, InfoHint } from '../ui'
import { useRequestAnswer } from './RequestCard'
import { ThreadStrip } from './StepLine'

/** The v2 action Codex reviewed, as journaled with the denial: only the fields read here. */
type ReviewedAction =
  | { type: 'command'; command: string }
  | { type: 'execve'; argv: string[] }
  | { type: 'writeStdin'; stdin: string }
  | { type: 'applyPatch'; files: string[] }
  | { type: 'networkAccess'; target: string }
  | { type: 'mcpToolCall'; server: string; toolName: string; toolTitle: string | null }
  | { type: 'requestPermissions'; reason: string | null }

type Translate = (key: MessageKey, params?: MessageParams) => string

type Denial = AutoReviewDenialState & { action?: ReviewedAction; rationale?: string | null; riskLevel?: string | null }

/**
 * An action Codex's automatic review denied, shown where it happened with the one way Codex offers
 * past it: allowing that exact action once. The turn waits for nothing, so this is a warning, not a
 * request card. Denials journaled before the review was kept have no button; one made in a thread
 * the session has since left (`agentSessionId`, the thread it runs now) keeps it, disabled.
 */
export function AutoReviewDenialNotice({ conversationId, item, canDecide, agentSessionId }: {
  conversationId: string
  item: NoticeItem
  canDecide: boolean
  agentSessionId: string | null
}) {
  const t = useTranslate()
  const { answer, button, error } = useRequestAnswer<'allow'>()
  const denial = (item.details ?? {}) as Denial
  const stale = autoReviewDenialStale(denial, agentSessionId)
  const target = denial.action ? describeAction(denial.action) : null
  const allowable = canDecide && !!denial.reviewId && !denial.allowed
  const phone = usePhoneLayout()
  const state = denial.allowed ? 'allowed' : stale ? 'stale' : 'denied'

  if (!phone) return (
    <ThreadStrip role="status" data-auto-review-denial={state} tone="caution" icon={<ShieldX size={16} />} title={t('codex.autoReview.denied.title')}
      action={denial.allowed ? <Badge tone="positive">{t('codex.autoReview.allowed')}</Badge> : allowable ? <>
        <InfoHint label={t('request.info')}>{t(stale ? 'codex.autoReview.stale.hint' : 'codex.autoReview.allowOnce.hint')}</InfoHint>
        <Button size="low" variant="secondary" {...button('allow')} disabled={stale || button('allow').disabled}
          onClick={() => void answer('allow', () => allowDeniedAction(conversationId, denial.reviewId!))} data-auto-review-allow>
          {t('codex.autoReview.allowOnce')}
        </Button>
      </> : null}>
      {target ? <p className="font-mono text-xs whitespace-pre-wrap text-ink">{target}</p> : null}
      <p>{denial.rationale || t('codex.notice.autoReviewDenied')}</p>
      {denial.riskLevel ? <p className="text-xs">{t('codex.autoReview.risk', { level: riskLabel(t, denial.riskLevel) })}</p> : null}
      {error ? <p role="alert" className="text-critical">{error}</p> : null}
    </ThreadStrip>
  )

  return (
    <div role="status" className="sg-notice sg-notice-caution px-3 py-2 text-sm" data-auto-review-denial={state}>
      <div className="flex items-start gap-2">
        <ShieldX size={15} className="sg-notice-icon mt-0.5 shrink-0" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{t('codex.autoReview.denied.title')}</p>
          {target ? <p className="mt-1 font-mono text-xs break-words [overflow-wrap:anywhere]">{target}</p> : null}
          <p className="mt-1 text-xs text-ink-soft">
            {denial.rationale || t('codex.notice.autoReviewDenied')}
            {denial.riskLevel ? <> · {t('codex.autoReview.risk', { level: riskLabel(t, denial.riskLevel) })}</> : null}
          </p>
        </div>
        {denial.allowed ? <Badge tone="positive">{t('codex.autoReview.allowed')}</Badge> : null}
      </div>
      {allowable ? (
        <div className="mt-2 flex flex-wrap items-center gap-1 pl-6">
          <Button
            size="sm"
            variant="secondary"
            {...button('allow')}
            disabled={stale || button('allow').disabled}
            onClick={() => void answer('allow', () => allowDeniedAction(conversationId, denial.reviewId!))}
            data-auto-review-allow
          >
            {t('codex.autoReview.allowOnce')}
          </Button>
          <InfoHint label={t('request.info')}>
            {t(stale ? 'codex.autoReview.stale.hint' : 'codex.autoReview.allowOnce.hint')}
          </InfoHint>
        </div>
      ) : null}
      {error ? <p role="alert" className="mt-2 pl-6 text-xs text-critical">{error}</p> : null}
    </div>
  )
}

/** What was denied, in the words a person would use for it: the command, the host, the tool. */
function describeAction(action: ReviewedAction): string | null {
  switch (action.type) {
    case 'command': return action.command
    case 'execve': return action.argv.join(' ')
    case 'writeStdin': return action.stdin
    case 'applyPatch': return action.files.join('\n')
    case 'networkAccess': return action.target
    case 'mcpToolCall': return `${action.server} · ${action.toolTitle || action.toolName}`
    case 'requestPermissions': return action.reason
    default: return null
  }
}

function riskLabel(t: Translate, level: string): string {
  switch (level) {
    case 'low': return t('codex.autoReview.risk.low')
    case 'medium': return t('codex.autoReview.risk.medium')
    case 'high': return t('codex.autoReview.risk.high')
    case 'critical': return t('codex.autoReview.risk.critical')
    default: return level
  }
}
