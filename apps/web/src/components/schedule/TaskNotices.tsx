import type { ScheduledTaskDto } from '@sillage/protocol'
import { ShieldAlert } from 'lucide-react'
import { useState } from 'react'
import { formatDayTime } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { Banner, Button } from '../ui'
import { CheckApprovalDialog } from './CheckReview'

/** What a task needs its owner to know: calls cut off, a model that changed, a check to approve, an action that failed. */
export function TaskNotices({ task, error }: { task: ScheduledTaskDto; error: Error | null }) {
  const t = useTranslate()
  const [reviewing, setReviewing] = useState(false)
  const webhook = task.webhook
  const check = webhook ? null : task.check
  // Newest first: the latest move is the one in effect. It stays up while its run is in the history.
  const moved = task.runs.find((entry) => entry.modelAliasMoved)
  return (
    <>
      {webhook?.trippedAt ? (
        <Banner tone="caution">
          {t('automation.tripped', { max: webhook.maxRunsPerHour, date: formatDayTime(webhook.trippedAt) })}
        </Banner>
      ) : null}
      {moved?.modelAliasMoved ? (
        <Banner tone="caution">
          <span data-model-alias-banner={moved.modelAliasMoved.alias}>
            {t('schedule.modelAliasMoved', {
              date: formatDayTime(moved.startedAt),
              alias: moved.modelAliasMoved.alias,
              model: moved.modelAliasMoved.model,
              previous: moved.modelAliasMoved.previous,
            })}
          </span>
        </Banner>
      ) : null}
      {check && !check.approved ? (
        <Banner tone="caution">
          <span className="block font-medium">{t('schedule.check.pendingTitle')}</span>
          <span className="block">{t('schedule.check.pending')}</span>
          <Button className="mt-1.5" size="sm" variant="secondary" icon={<ShieldAlert size={14} />} onClick={() => setReviewing(true)}>
            {t('schedule.check.review')}
          </Button>
        </Banner>
      ) : null}
      {error ? <Banner>{error.message}</Banner> : null}
      {check && !check.approved ? <CheckApprovalDialog task={task} open={reviewing} onOpenChange={setReviewing} /> : null}
    </>
  )
}
