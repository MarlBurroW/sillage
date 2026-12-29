import { Check, TimerReset } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useFeatures, useUpdateFeatures } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { readUsageLimitDetails } from '../../lib/usage-limit'
import { Button } from '../ui'
import { ThreadRule, ThreadStrip } from './StepLine'

/**
 * Under a usage-limit stop that did not resume only because the account never turned the resume
 * on: turning it on where it is wanted (card 285), with its default settings. Shown to the
 * conversation's owner alone, whose setting decides. The stop itself stays as it was: the line says
 * so ("next time").
 */
export function UsageResumeNudge({ details }: { details: unknown }) {
  const t = useTranslate()
  const { state, enable } = useResumeOffer(details)
  if (state === null) return null
  if (state === 'done') {
    return (
      <span className="inline-flex items-center gap-1 text-[0.6875rem] text-positive" data-usage-resume-nudge="done">
        <Check size={12} aria-hidden />
        {t('usageLimit.nudge.done')}
      </span>
    )
  }
  return (
    <button type="button" disabled={state === 'sending'} data-usage-resume-nudge
      className="inline-flex items-center gap-1 rounded-sm text-[0.6875rem] text-accent hover:underline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60 pointer-coarse:py-2"
      onClick={enable}>
      <TimerReset size={12} aria-hidden />
      {t('usageLimit.nudge.enable')}
    </button>
  )
}

/** The same on a larger screen: the stop and its offer in one strip, a line across the thread without an offer. */
export function UsageLimitStop({ details, children }: { details: unknown; children: ReactNode }) {
  const t = useTranslate()
  const { state, enable } = useResumeOffer(details)
  if (state === null) return <ThreadRule>{children}</ThreadRule>
  return (
    <ThreadStrip tone="caution" icon={<TimerReset size={16} />} data-usage-resume-nudge={state === 'done' ? 'done' : ''}
      action={state === 'done'
        ? <span className="inline-flex items-center gap-1.5 text-xs text-positive"><Check size={14} aria-hidden="true" />{t('usageLimit.nudge.done')}</span>
        : <Button size="low" variant="secondary" busy={state === 'sending'} onClick={enable}>{t('usageLimit.nudge.enable')}</Button>}>
      {children}
    </ThreadStrip>
  )
}

/** Whether there is something to offer after this stop, and how far that is. */
function useResumeOffer(details: unknown): { state: 'idle' | 'sending' | 'done' | null; enable: () => void } {
  const features = useFeatures()
  const update = useUpdateFeatures()
  const [state, setState] = useState<'idle' | 'sending' | 'done'>('idle')
  // Turned on meanwhile, from another window or Settings, nothing is left to offer.
  const offered = readUsageLimitDetails(details)?.reason === 'disabled' && (state !== 'idle' || !features('usageResume'))
  return {
    state: offered ? state : null,
    enable: () => {
      setState('sending')
      update.mutate({ usageResume: true }, { onSuccess: () => setState('done'), onError: () => setState('idle') })
    },
  }
}
