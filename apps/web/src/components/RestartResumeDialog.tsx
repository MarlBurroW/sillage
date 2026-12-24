import * as Dialog from '@radix-ui/react-dialog'
import { RotateCcw, X } from 'lucide-react'
import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { conversationPath } from '@sillage/protocol'
import { relativeDate } from '../lib/dates'
import { useTranslate } from '../lib/i18n'
import { useProjects } from '../lib/projects'
import { openRestartResumes, RESTART_RESUME_REASONS, useAnswerRestartResumes, useOfferedResumes, useRestartResumesOpen } from '../lib/restart-resume'
import { Banner, Button, IconButton } from './ui'

/** The sessions a restart cut and that wait for the account, resumed one by one or together. */
export function RestartResumeDialog() {
  const t = useTranslate()
  const open = useRestartResumesOpen()
  const sessions = useOfferedResumes()
  const { data: projects } = useProjects()
  const answer = useAnswerRestartResumes()
  const close = () => openRestartResumes(false)
  // The last one answered, here or in its thread: nothing left to ask.
  useEffect(() => { if (open && sessions.length === 0) openRestartResumes(false) }, [open, sessions.length])

  return (
    <Dialog.Root open={open && sessions.length > 0} onOpenChange={(next) => { if (!next) close() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/35 backdrop-blur-sm" />
        <Dialog.Content aria-describedby={undefined} data-restart-resume-dialog
          className="surface fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] flex-col rounded-t-2xl border border-line shadow-pop sm:inset-x-auto sm:top-1/2 sm:bottom-auto sm:left-1/2 sm:w-[min(560px,calc(100vw-2rem))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl">
          <header className="flex items-start gap-3 border-b border-line px-5 py-4">
            <Dialog.Title className="min-w-0 flex-1 text-lg leading-snug font-semibold text-ink">{t('restartResume.dialog.title')}</Dialog.Title>
            <IconButton label={t('common.close')} onClick={close}><X size={18} /></IconButton>
          </header>
          <ul className="flex min-h-0 flex-col divide-y divide-line overflow-y-auto px-5">
            {sessions.map((session) => {
              const reason = session.reason && RESTART_RESUME_REASONS[session.reason]
              const project = projects?.find((entry) => entry.id === session.projectId)?.name
              return (
                <li key={session.conversationId} className="flex items-center gap-3 py-3">
                  <span className="min-w-0 flex-1">
                    <Link to={conversationPath({ id: session.conversationId, projectId: session.projectId })} onClick={close} className="block truncate text-sm font-medium text-ink hover:underline">{session.title}</Link>
                    <span className="block truncate text-xs text-ink-faint">{[project, relativeDate(session.cutAt)].filter(Boolean).join(' · ')}</span>
                    {reason ? <span className="block text-xs text-ink-soft">{t(reason)}</span> : null}
                  </span>
                  <Button variant="secondary" size="sm" disabled={answer.isPending} aria-label={t('restartResume.resumeOne', { title: session.title })}
                    onClick={() => answer.mutate({ action: 'resume', conversationIds: [session.conversationId] })}>
                    {t('restartResume.resume')}
                  </Button>
                </li>
              )
            })}
          </ul>
          {answer.isError ? <div className="px-5 pb-3"><Banner tone="critical">{answer.error.message}</Banner></div> : null}
          <footer className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-4">
            <Button variant="ghost" disabled={answer.isPending} onClick={() => answer.mutate({ action: 'dismiss', conversationIds: sessions.map((session) => session.conversationId) })}>{t('restartResume.dismiss')}</Button>
            <Button icon={<RotateCcw size={16} aria-hidden />} busy={answer.isPending} onClick={() => answer.mutate({ action: 'resume', conversationIds: sessions.map((session) => session.conversationId) })}>{t('restartResume.resumeAll')}</Button>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
