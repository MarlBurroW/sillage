import { RotateCcw } from 'lucide-react'
import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { conversationPath } from '@sillage/protocol'
import { relativeDate } from '../lib/dates'
import { useTranslate } from '../lib/i18n'
import { useProjects } from '../lib/projects'
import { openRestartResumes, RESTART_RESUME_REASONS, useAnswerRestartResumes, useOfferedResumes, useRestartResumesOpen } from '../lib/restart-resume'
import { usePhoneLayout } from '../lib/viewport'
import { Banner, Button, PageNotice } from './ui'
import * as Sheet from './ui/Sheet'

/** The sessions a restart cut and that wait for the account, resumed one by one or together. */
export function RestartResumeDialog() {
  const t = useTranslate()
  const open = useRestartResumesOpen()
  const sessions = useOfferedResumes()
  const { data: projects } = useProjects()
  const answer = useAnswerRestartResumes()
  const phone = usePhoneLayout()
  const close = () => openRestartResumes(false)
  // The last one answered, here or in its thread: nothing left to ask.
  useEffect(() => { if (open && sessions.length === 0) openRestartResumes(false) }, [open, sessions.length])

  return (
    <Sheet.Root open={open && sessions.length > 0} onOpenChange={(next) => { if (!next) close() }}>
      <Sheet.Content width={phone ? '35rem' : 'form'} data-restart-resume-dialog>
        <Sheet.Header title={t('restartResume.dialog.title')} />
        <Sheet.Body className="py-0">
          <ul className="flex flex-col divide-y divide-line">
            {sessions.map((session) => {
              const reason = session.reason && RESTART_RESUME_REASONS[session.reason]
              const project = projects?.find((entry) => entry.id === session.projectId)?.name
              return (
                <li key={session.conversationId} className="flex items-center gap-3 py-3">
                  <span className="relative min-w-0 flex-1">
                    {/* On a phone the whole of what describes a session leads to it. */}
                    <Link to={conversationPath({ id: session.conversationId, projectId: session.projectId })} onClick={close} className="block truncate text-sm font-medium text-ink hover:underline phone:type-16 phone:font-normal phone:after:absolute phone:after:-inset-y-3 phone:after:inset-x-0">{session.title}</Link>
                    <span className="block truncate text-xs text-ink-faint phone:type-13">{[project, relativeDate(session.cutAt)].filter(Boolean).join(phone ? ' · ' : ', ')}</span>
                    {reason ? <span className="block text-xs text-ink-soft phone:type-13">{t(reason)}</span> : null}
                  </span>
                  <Button variant="secondary" size={phone ? 'sm' : 'low'} disabled={answer.isPending} aria-label={t('restartResume.resumeOne', { title: session.title })}
                    onClick={() => answer.mutate({ action: 'resume', conversationIds: [session.conversationId] })}>
                    {t('restartResume.resume')}
                  </Button>
                </li>
              )
            })}
          </ul>
          {answer.isError ? <div className="pb-3">{phone ? <Banner tone="critical">{answer.error.message}</Banner> : <PageNotice tone="critical" box>{answer.error.message}</PageNotice>}</div> : null}
        </Sheet.Body>
        <Sheet.Footer className="flex-wrap">
          <Button variant="ghost" disabled={answer.isPending} onClick={() => answer.mutate({ action: 'dismiss', conversationIds: sessions.map((session) => session.conversationId) })}>{t('restartResume.dismiss')}</Button>
          <Button icon={phone ? <RotateCcw size={16} aria-hidden /> : undefined} busy={answer.isPending} onClick={() => answer.mutate({ action: 'resume', conversationIds: sessions.map((session) => session.conversationId) })}>{t('restartResume.resumeAll')}</Button>
        </Sheet.Footer>
      </Sheet.Content>
    </Sheet.Root>
  )
}
