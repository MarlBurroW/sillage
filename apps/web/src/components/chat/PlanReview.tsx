import { ClipboardCheck } from 'lucide-react'
import type { Settled } from '../../lib/asked-step'
import type { PlanItem } from '../../lib/chat-fold'
import { useThreadActions } from '../../lib/thread-host'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { Button, ClampedBlock } from '../ui'
import { Markdown } from './Markdown'
import { RequestActions, RequestCard, RequestFold, useRequestAnswer } from './RequestCard'

/**
 * Follow-ups the adapters offer (`PLAN_FOLLOW_UP_OPTIONS`), in the reader's language: the journal
 * carries the server's French wording. An id this client does not know keeps that wording.
 */
const FOLLOW_UPS: Record<string, { label: MessageKey; hint: MessageKey }> = {
  acceptEdits: { label: 'plan.followUp.acceptEdits', hint: 'plan.followUp.acceptEdits.hint' },
  manual: { label: 'plan.followUp.ask', hint: 'plan.followUp.ask.hint' },
  default: { label: 'plan.followUp.ask', hint: 'plan.followUp.ask.hint' },
  auto: { label: 'plan.followUp.auto', hint: 'plan.followUp.auto.hint' },
}

export function PlanReview({
  conversationId,
  item,
  canDecide,
}: {
  conversationId: string
  item: Settled<PlanItem> & { position?: number }
  canDecide: boolean
}) {
  const { decidePlan } = useThreadActions(item.position)
  const t = useTranslate()
  const { answer, button, error } = useRequestAnswer<string>()
  const pending = item.status === 'pending'

  const STATUS_LABEL: Record<Exclude<PlanItem['status'], 'pending'>, string> = {
    approved: t('plan.status.approved'),
    rejected: t('plan.status.rejected'),
    expired: t('request.status.expired'),
  }

  /**
   * Plan approval also chooses execution mode from adapter options, since only adapters know
   * CLI-supported follow-ups. Older logs without this field approve without mode changes.
   */
  const followUps = item.followUpOptions.length > 0
    ? item.followUpOptions.map((option) => {
        const known = FOLLOW_UPS[option.id]
        return { id: option.id, label: known ? t(known.label) : option.label, hint: known ? t(known.hint) : option.hint }
      })
    : [{ id: null, label: t('plan.review.approve'), hint: undefined }]

  const phone = usePhoneLayout()
  // On a phone the plan is read where it is, as long as it is, and its answers follow the reader.
  const plan = phone && pending ? <Markdown text={item.plan} /> : <ClampedBlock max={phone ? '24rem' : '20rem'} title={t('plan.review.title')} decisive={pending} className="sg-request-well p-2.5 roomy:px-4 roomy:py-3"><Markdown text={item.plan} /></ClampedBlock>

  return (
    <RequestCard
      icon={ClipboardCheck}
      title={t(pending ? 'plan.review.pendingTitle' : 'plan.review.title')}
      pending={pending}
      canAnswer={canDecide}
      outcome={item.status === 'pending' ? null : { label: STATUS_LABEL[item.status], positive: item.status === 'approved' }}
      tookMs={item.tookMs}
      error={pending ? error : null}
    >
      {pending || !phone ? <div className="mt-2.5 min-w-0 phone:mt-3">{plan}</div> : <div className="mt-1"><RequestFold label={t('plan.review.read')}>{plan}</RequestFold></div>}

      {pending && canDecide ? (
        <RequestActions long pinned>
          {followUps.map((option, index) => (
            <Button key={option.id ?? 'approve'} size="sm" variant={index === 0 ? 'primary' : 'secondary'} title={option.hint}
              {...button(option.id ?? 'approve')} onClick={() => void answer(option.id ?? 'approve', () => decidePlan(conversationId, item.id, 'approved', option.id))}>
              {option.label}
            </Button>
          ))}
          <Button size="sm" variant="ghost" {...button('rejected')} onClick={() => void answer('rejected', () => decidePlan(conversationId, item.id, 'rejected', null))}>
            {t('plan.review.continuePlanning')}
          </Button>
        </RequestActions>
      ) : null}
    </RequestCard>
  )
}
