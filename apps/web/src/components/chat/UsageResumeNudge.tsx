import { Check, TimerReset } from 'lucide-react'
import { useState } from 'react'
import { useFeatures, useUpdateFeatures } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { readUsageLimitDetails } from '../../lib/usage-limit'

/**
 * Under a usage-limit stop that did not resume only because the account never turned the resume
 * on: turning it on where it is wanted (card 285), with its default settings. Shown to the
 * conversation's owner alone, whose setting decides. The stop itself stays as it was: the line says
 * so ("next time").
 */
export function UsageResumeNudge({ details }: { details: unknown }) {
  const t = useTranslate()
  const features = useFeatures()
  const update = useUpdateFeatures()
  const [state, setState] = useState<'idle' | 'sending' | 'done'>('idle')
  if (readUsageLimitDetails(details)?.reason !== 'disabled') return null
  if (state === 'done') {
    return (
      <span className="inline-flex items-center gap-1 text-[0.6875rem] text-positive" data-usage-resume-nudge="done">
        <Check size={12} aria-hidden />
        {t('usageLimit.nudge.done')}
      </span>
    )
  }
  // On meanwhile, from another window or Settings: nothing left to offer.
  if (state === 'idle' && features('usageResume')) return null
  return (
    <button type="button" disabled={state === 'sending'} data-usage-resume-nudge
      className="inline-flex items-center gap-1 rounded-sm text-[0.6875rem] text-accent hover:underline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60 pointer-coarse:py-2"
      onClick={() => {
        setState('sending')
        update.mutate({ usageResume: true }, { onSuccess: () => setState('done'), onError: () => setState('idle') })
      }}>
      <TimerReset size={12} aria-hidden />
      {t('usageLimit.nudge.enable')}
    </button>
  )
}
