import { RotateCcw } from 'lucide-react'
import { useTranslate } from '../../lib/i18n'
import { RESTART_RESUME_REASONS, useAnswerRestartResumes, useRestartResumes } from '../../lib/restart-resume'
import { Button } from '../ui'

/**
 * Under the notice of a restart that cut this session: what happens next, or the button that
 * resumes it. For its owner alone, whose quota it spends. Nothing once the session went on.
 */
export function RestartResume({ conversationId }: { conversationId: string }) {
  const t = useTranslate()
  const answer = useAnswerRestartResumes()
  const session = useRestartResumes().find((entry) => entry.conversationId === conversationId)
  if (!session) return null
  if (session.status === 'scheduled') {
    return <span className="block text-xs text-ink-faint" data-restart-resume="scheduled">{t('restartResume.scheduled')}</span>
  }
  const reason = session.reason && RESTART_RESUME_REASONS[session.reason]
  return (
    <span className="mt-1.5 flex flex-col items-start gap-1.5" data-restart-resume="offered">
      {reason ? <span className="text-xs text-ink-soft">{t(reason)}</span> : null}
      <Button variant="secondary" size="sm" icon={<RotateCcw size={14} aria-hidden />} busy={answer.isPending}
        onClick={() => answer.mutate({ action: 'resume', conversationIds: [conversationId] })}>
        {t('restartResume.resume')}
      </Button>
      {answer.isError ? <span role="alert" className="text-xs text-critical">{answer.error.message}</span> : null}
    </span>
  )
}
