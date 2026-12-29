import { CircleX, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslate } from '../../lib/i18n'
import { Button } from '../ui'
import { useCutTurn } from './RestartResume'
import { ThreadStrip } from './StepLine'

/**
 * What is no failure: a turn a restart cut, which goes on from there, settings that waited, calls
 * refused on the way to an answer. The journal calls nearly every error recoverable, since the session
 * goes on after it: that says nothing of the turn.
 */
const CAUTIONS = new Set(['daemon_restarted', 'config_restart_deferred', 'config_applied_by_restart', 'auto_mode_unchecked', 'approval_nobody_to_ask'])

/** A turn that failed or was cut short, on every screen but a phone's: why, then what repairs it. */
export function ThreadError({ code, title, action, children, ...rest }: {
  code: string
  title?: ReactNode
  action?: ReactNode
  children?: ReactNode
  'data-restart-resume'?: 'scheduled' | 'offered'
}) {
  const caution = CAUTIONS.has(code)
  return (
    <ThreadStrip {...rest} data-thread-error="" tone={caution ? 'caution' : 'critical'} icon={caution ? <TriangleAlert size={16} /> : <CircleX size={16} />} title={title} action={action}>
      {children}
    </ThreadStrip>
  )
}

/** The same after a restart, for the one whose session it is: it resumes by itself, or from here. */
export function CutTurn({ conversationId, code, title, children }: { conversationId: string; code: string; title?: ReactNode; children?: ReactNode }) {
  const t = useTranslate()
  const { status, reason, resume, busy, error } = useCutTurn(conversationId)
  return (
    <ThreadError code={code} title={title} data-restart-resume={status === null ? undefined : status === 'scheduled' ? 'scheduled' : 'offered'}
      action={status && status !== 'scheduled' ? <Button size="low" variant="secondary" busy={busy} onClick={resume}>{t('restartResume.resume')}</Button> : null}>
      {children}
      {status === 'scheduled' ? <p>{t('restartResume.scheduled')}</p> : status && reason ? <p>{t(reason)}</p> : null}
      {error ? <p role="alert" className="text-critical">{error}</p> : null}
    </ThreadError>
  )
}
