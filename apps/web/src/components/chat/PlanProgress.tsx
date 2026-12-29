import { Circle, CircleCheck, CircleDot } from 'lucide-react'
import { useState } from 'react'
import type { PlanProgressItem } from '../../lib/chat-fold'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { cx } from '../ui'
import { StepLine } from './StepLine'

/** The work plan. A larger screen says how far it is in one line, and which step is under way, and opens on them all. */
export function PlanProgress({ item }: { item: PlanProgressItem }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const [open, setOpen] = useState(false)
  if (item.items.length === 0) return null
  if (!phone) {
    const done = item.items.filter((step) => step.status === 'completed').length
    const total = item.items.length
    const now = item.items.find((step) => step.status === 'in_progress')
    return (
      <StepLine name={t('plan.progress.title')} detail={now
        ? t(done > 1 ? 'plan.progress.now.many' : 'plan.progress.now.one', { done, total, step: now.text })
        : t(done > 1 ? 'plan.progress.count.many' : 'plan.progress.count.one', { done, total })}
        end={done === total ? <CircleCheck size={14} aria-label={t('plan.progress.completed')} className="shrink-0 text-positive" /> : null}
        open={open} onToggle={() => setOpen(!open)}>
        <PlanSteps item={item} />
      </StepLine>
    )
  }
  return (
    <div className="rounded-lg border border-line bg-surface/60 p-3">
      <p className="mb-2 text-xs font-medium text-ink-faint">{t('plan.progress.title')}</p>
      <PlanSteps item={item} />
    </div>
  )
}

function PlanSteps({ item }: { item: PlanProgressItem }) {
  const t = useTranslate()
  return (
    <ul className="flex flex-col gap-2">
      {item.items.map((step, index) => {
        const Icon = step.status === 'completed' ? CircleCheck : step.status === 'in_progress' ? CircleDot : Circle
        return (
          <li key={index} className="flex items-start gap-2 text-sm">
            <Icon size={14} className={cx('mt-0.5 shrink-0', step.status === 'in_progress' ? 'text-accent' : 'text-ink-faint')} aria-label={t(`plan.progress.${step.status}`)} />
            <span className={cx('min-w-0 break-words', step.status === 'completed' && 'text-ink-faint line-through')}>{step.text}</span>
          </li>
        )
      })}
    </ul>
  )
}
