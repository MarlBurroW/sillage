import { RotateCcw } from 'lucide-react'
import { useTranslate } from '../../lib/i18n'
import { RESTART_RESUME_REASONS, useAnswerRestartResumes, useRestartResumes } from '../../lib/restart-resume'
import { Button } from '../ui'

/** The turn of this session a restart cut, for as long as it can still be resumed. */
export function useCutTurn(conversationId: string) {
  const answer = useAnswerRestartResumes()
  const session = useRestartResumes().find((entry) => entry.conversationId === conversationId)
  return {
    status: session?.status ?? null,
    reason: session?.reason ? RESTART_RESUME_REASONS[session.reason] ?? null : null,
    resume: () => answer.mutate({ action: 'resume', conversationIds: [conversationId] }),
    busy: answer.isPending,
    error: answer.isError ? answer.error.message : null,
  }
}

/**
 * Under the notice of a restart that cut this session: what happens next, or the button that
 * resumes it. For its owner alone, whose quota it spends. Nothing once the session went on.
 */
export function RestartResume({ conversationId }: { conversationId: string }) {
  const t = useTranslate()
  const { status, reason, resume, busy, error } = useCutTurn(conversationId)
  if (!status) return null
  if (status === 'scheduled') {
    return <span className="block text-xs text-ink-faint" data-restart-resume="scheduled">{t('restartResume.scheduled')}</span>
  }
  return (
    <span className="mt-1.5 flex flex-col items-start gap-1.5" data-restart-resume="offered">
      {reason ? <span className="text-xs text-ink-soft">{t(reason)}</span> : null}
      <Button variant="secondary" size="sm" icon={<RotateCcw size={14} aria-hidden />} busy={busy} onClick={resume}>
        {t('restartResume.resume')}
      </Button>
      {error ? <span role="alert" className="text-xs text-critical">{error}</span> : null}
    </span>
  )
}
