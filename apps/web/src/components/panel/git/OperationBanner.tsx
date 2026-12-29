import { AlertTriangle } from 'lucide-react'
import type { GitActionDto, GitOperation, GitRepoStatusDto } from '@sillage/protocol'
import { useGitAction } from '../../../lib/git'
import { useTranslate, type MessageKey } from '../../../lib/i18n'
import { usePhoneLayout } from '../../../lib/viewport'
import { Button, PageNotice } from '../../ui'
import { failureNotice, useGitPane, useGitSaid } from './context'

const OPERATION_LABELS: Record<GitOperation, MessageKey> = {
  merge: 'git.operation.merge',
  rebase: 'git.operation.rebase',
  'cherry-pick': 'git.operation.cherryPick',
  revert: 'git.operation.revert',
  bisect: 'git.operation.bisect',
}

/**
 * Git operation paused on conflicts: merge, rebase, cherry-pick, or revert. While active, show the
 * two possible exits: abort or continue after resolving and staging conflicts.
 */
export function OperationBanner({ repo }: { repo: GitRepoStatusDto }) {
  const t = useTranslate()
  const { scope, notify } = useGitPane()
  const said = useGitSaid()
  const phone = usePhoneLayout()
  const abort = useGitAction(scope, 'abort')
  const proceed = useGitAction<void, GitActionDto>(scope, 'continue')
  const operation = repo.operation
  if (!operation) return null

  const conflicts = repo.conflicted.length
  const busy = abort.isPending || proceed.isPending
  const onError = (error: unknown) => notify(failureNotice(error, t('git.action.failed')))
  const state = conflicts === 0
    ? t('git.operation.resolved')
    : t(conflicts > 1 ? 'git.operation.conflictsMany' : 'git.operation.conflictsOne', { count: conflicts })
  const quit = () => abort.mutate(undefined, { onError })
  const go = () =>
    proceed.mutate(undefined, {
      onSuccess: (result) => notify(said(result, t('git.notice.operationDone', { operation: operation[0]!.toUpperCase() + operation.slice(1) }))),
      onError,
    })
  const onward = t(operation === 'merge' ? 'git.operation.commitMerge' : 'git.operation.continue')

  if (!phone) {
    return (
      <PageNotice className="tool-notice-wide" data-git-operation={operation} action={
        <span className="tool-notice-actions">
          <Button size="low" variant="ghost" busy={abort.isPending} disabled={proceed.isPending} onClick={quit}>{t('git.operation.abort')}</Button>
          <Button size="low" variant="secondary" busy={proceed.isPending} disabled={abort.isPending || conflicts > 0} onClick={go}>{onward}</Button>
        </span>
      }>
        {t(OPERATION_LABELS[operation])} · {state}
      </PageNotice>
    )
  }

  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-2 gap-y-1.5 sg-notice sg-notice-caution px-2.5 py-2 text-xs"
    >
      <AlertTriangle size={14} className="shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="font-medium">{t(OPERATION_LABELS[operation])}</span>
        <span className="text-ink-soft">
          {' · '}
          {state}
        </span>
      </span>
      <span className="flex items-center gap-1">
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={quit}
        >
          {t('git.operation.abort')}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy || conflicts > 0}
          onClick={go}
        >
          {onward}
        </Button>
      </span>
    </div>
  )
}
