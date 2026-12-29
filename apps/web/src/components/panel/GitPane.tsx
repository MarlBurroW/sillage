import './git/git-workspace.css'
import { GitBranch, Loader, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { GitActionDto, ProjectFolderDto } from '@sillage/protocol'
import type { TurnCheckpoint } from '../../lib/chat-fold'
import { useConversation } from '../../lib/conversations'
import { folderScope } from '../../lib/explorer-folders'
import { useGitAction, useGitStatus, useRefreshGit } from '../../lib/git'
import { useTranslate } from '../../lib/i18n'
import { clearCheckpoint, clearReviewGuide, usePanelCheckpoint, usePanelReviewGuide } from '../../lib/panel'
import { useProjectFolders } from '../../lib/project-folders'
import { useReviewGuides } from '../../lib/review-guides'
import { decodeScope } from '../../lib/workspace-scope'
import { RestoreCheckpointDialog } from '../chat/RestoreCheckpointDialog'
import { GitScreen } from '../phone/GitScreen'
import { PanelPage, usePhonePanel } from '../phone/PanelPage'
import { Banner, Button, EmptyState, IconButton, LoadFailed, StateTile } from '../ui'
import { GitContext, type GitNotice } from './git/context'
import { DeskGit } from './git/DeskGit'
import { ReviewGuideView } from './git/ReviewGuideView'
import { TurnChangesView } from './git/TurnChangesView'
import { PanelEmptyState } from './PanelEmptyState'
import { ToolBones } from './ToolLine'

interface GitPaneProps {
  scope: string
  /** Absent in project views without turns to display. */
  conversationId?: string
  checkpoints?: TurnCheckpoint[]
  canRestore?: boolean
  turnRunning: boolean
  onOpenFile: (path: string) => void
}

/** The repository of the session or of the project; in its place, one turn's changes or a guided review. */
export function GitPane({ scope: own, conversationId, checkpoints = [], canRestore = false, turnRunning, onOpenFile }: GitPaneProps) {
  const t = useTranslate()
  const phone = usePhonePanel() !== null
  // The folders attached to the project, each with its own repository. Another session starts from its own.
  const { kind, id } = decodeScope(own)
  const { data: conversation } = useConversation(conversationId)
  const attached = useProjectFolders(phone ? null : kind === 'project' ? id : conversation?.projectId).data ?? []
  const [folder, setFolder] = useState<{ of: string; folder: ProjectFolderDto } | null>(null)
  const selected = folder?.of === own ? attached.find((entry) => entry.id === folder.folder.id) ?? null : null
  const scope = selected ? folderScope(selected) : own

  const status = useGitStatus(scope)
  const refresh = useRefreshGit(scope)
  const [notice, setNotice] = useState<GitNotice | null>(null)
  // Thread-selected turn if it belongs to this conversation.
  const checkpointKey = usePanelCheckpoint()
  const checkpoint = conversationId ? (checkpoints.find((entry) => entry.key === checkpointKey) ?? null) : null
  const guideId = usePanelReviewGuide()
  const { data: guides } = useReviewGuides(conversation)
  const guide = guides?.find((entry) => entry.id === guideId) ?? null
  const [restoring, setRestoring] = useState<TurnCheckpoint | null>(null)

  // Completed turns may commit, switch branches, or rewrite everything: reread.
  const wasRunning = useRef(turnRunning)
  useEffect(() => {
    if (wasRunning.current && !turnRunning) refresh()
    wasRunning.current = turnRunning
  }, [turnRunning, refresh])

  // Success clears automatically; failure waits to be read.
  useEffect(() => {
    if (!notice || notice.tone === 'critical') return
    const timer = setTimeout(() => setNotice(null), 6000)
    return () => clearTimeout(timer)
  }, [notice])

  const repo = status.data?.repo ?? null

  // Before the repository's own state: a guide reads frozen trees, even once its worktree is gone.
  if (guide && conversation) {
    const { target } = guide
    const opener = target.scope === 'turn' ? checkpoints.find((entry) => entry.key === target.turnKey)?.openerText : null
    return (
      <div className="@container flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden pb-safe">
        <ReviewGuideView key={guide.id} guide={guide} conversation={conversation} opener={opener?.replace(/\s+/g, ' ').trim().slice(0, 80) || null} onClose={clearReviewGuide} />
      </div>
    )
  }

  if (repo && checkpoint && conversationId) {
    return (
      <GitContext.Provider value={{ scope: own, notify: setNotice, openFile: onOpenFile }}>
        <div className="git-workspace @container flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden pb-safe">
          <TurnChangesView
            conversationId={conversationId}
            checkpoint={checkpoint}
            label={checkpoint.openerText.replace(/\s+/g, ' ').trim().slice(0, 80) || null}
            canRestore={canRestore}
            onRestore={setRestoring}
            onClose={clearCheckpoint}
          />
          <RestoreCheckpointDialog
            conversationId={conversationId}
            checkpoint={restoring}
            openerText={restoring?.openerText ?? ''}
            onClose={() => setRestoring(null)}
          />
        </div>
      </GitContext.Provider>
    )
  }

  if (repo && phone) {
    return (
      <GitContext.Provider value={{ scope, notify: setNotice, openFile: onOpenFile }}>
        <GitScreen key={scope} repo={repo} notice={notice ? <Notice notice={notice} onDismiss={() => setNotice(null)} /> : null} refresh={() => { refresh(); return status.refetch() }} />
      </GitContext.Provider>
    )
  }

  if (repo) {
    return (
      // An attached folder is not the one the editor has open: its files are not at the same paths.
      <GitContext.Provider value={{ scope, notify: setNotice, openFile: selected ? undefined : onOpenFile }}>
        <div className="git-workspace flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <DeskGit key={scope} repo={repo} refreshing={status.isFetching} onRefresh={refresh} notice={notice} onDismiss={() => setNotice(null)}
            folders={attached.length > 0 ? { selected, others: attached, choose: (next) => { setNotice(null); setFolder(next ? { of: own, folder: next } : null) } } : null} />
        </div>
      </GitContext.Provider>
    )
  }

  if (phone) {
    return (
      <PanelPage title={t('panel.tab.git')}>
        <div className="git-workspace @container flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden pb-safe">
          {status.isPending ? (
            <p className="flex items-center gap-1.5 px-2.5 py-2 text-xs text-ink-faint">
              <Loader size={11} className="animate-spin" />
              {t('changes.diff.loading')}
            </p>
          ) : null}
          {status.error ? (
            <div className="p-2">
              <Banner>{status.error instanceof Error ? status.error.message : t('changes.diff.error')}</Banner>
            </div>
          ) : null}
          {status.data ? <NotARepository scope={scope} /> : null}
        </div>
      </PanelPage>
    )
  }

  return (
    <PanelPage title={t('panel.tab.git')}>
      {status.isPending ? <ToolBones rows={5} label={t('changes.diff.loading')} />
        : status.error ? <LoadFailed title={t('git.failed')} error={status.error} retry={() => status.refetch()} />
          : <DeskNotARepository scope={scope} back={selected ? () => setFolder(null) : null} />}
    </PanelPage>
  )
}

/** Action outcome with available remedies. */
function Notice({ notice, onDismiss }: { notice: GitNotice; onDismiss: () => void }) {
  const t = useTranslate()
  return (
    <div className="p-2">
      <Banner tone={notice.tone}>
        <span className="flex items-start gap-2">
          <span className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span className="break-words">{notice.text}</span>
            {notice.actions?.length ? (
              <span className="flex flex-wrap gap-1.5">
                {notice.actions.map((action) => (
                  <Button
                    key={action.label}
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      onDismiss()
                      action.run()
                    }}
                  >
                    {action.label}
                  </Button>
                ))}
              </span>
            ) : null}
          </span>
          <IconButton label={t('git.notice.dismiss')} size="sm" onClick={onDismiss} className="-my-1 -mr-1">
            <X size={14} />
          </IconButton>
        </span>
      </Banner>
    </div>
  )
}

/** A folder without a repository, and the first thing one would type in a terminal. */
function useInit(scope: string) {
  const t = useTranslate()
  const init = useGitAction<void, GitActionDto>(scope, 'init')
  const error = init.error ? (init.error instanceof Error ? init.error.message : t('git.action.failed')) : null
  return { run: () => init.mutate(undefined), pending: init.isPending, error }
}

/**
 * Explain non-Git directories and offer initialization, the natural first terminal action for
 * projects created without cloning.
 */
function NotARepository({ scope }: { scope: string }) {
  const t = useTranslate()
  const { run, pending, error } = useInit(scope)

  return (
    <PanelEmptyState>
      <EmptyState
        icon={<GitBranch size={22} />}
        title={t('changes.diff.notGitRepo')}
        description={error ?? t('git.init.description')}
        action={
          <Button size="sm" disabled={pending} onClick={run}>
            {pending ? t('git.init.pending') : t('git.init.action')}
          </Button>
        }
      />
    </PanelEmptyState>
  )
}

function DeskNotARepository({ scope, back }: {
  scope: string
  /** From an attached folder, to the one the panel starts from. */
  back: (() => void) | null
}) {
  const t = useTranslate()
  const { run, pending, error } = useInit(scope)
  return (
    <StateTile icon={<GitBranch size={22} />} title={t('git.init.title')} text={error ?? t('git.init.description')} alert={error !== null}
      action={<span className="flex gap-2">
        {back ? <Button size="sm" variant="ghost" onClick={back}>{t('git.folder.back')}</Button> : null}
        <Button size="sm" variant="secondary" busy={pending} onClick={run}>{t('git.init.action')}</Button>
      </span>} />
  )
}
