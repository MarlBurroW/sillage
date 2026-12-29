import { useState } from 'react'
import type { GitActionDto, GitBranchDto } from '@sillage/protocol'
import { useGitAction } from '../../../lib/git'
import { useTranslate } from '../../../lib/i18n'
import { ConfirmDialog } from '../../ui'
import { failureNotice, useGitPane, useGitSaid } from './context'

/**
 * Switching to a branch, merging it into the current one, deleting it. What git refuses comes back
 * with its usual way out; `dialog`, to render, asks before a deletion.
 */
export function useBranchActions() {
  const t = useTranslate()
  const { scope, notify } = useGitPane()
  const said = useGitSaid()
  const checkout = useGitAction<{ ref: string }>(scope, 'checkout')
  const merge = useGitAction<{ ref: string }, GitActionDto>(scope, 'merge')
  const remove = useGitAction<{ name: string; force: boolean }>(scope, 'branches', { method: 'delete' })
  const stash = useGitAction<{ includeUntracked: boolean }, GitActionDto>(scope, 'stash')
  const [deleting, setDeleting] = useState<GitBranchDto | null>(null)

  const onError = (error: unknown) => notify(failureNotice(error, t('git.action.failed')))

  const switchTo = (ref: string) =>
    checkout.mutate(
      { ref },
      {
        onSuccess: () => notify(null),
        onError: (error) => {
          const notice = failureNotice(error, t('git.action.failed'))
          // Usual remedy: stash work, switch, and restore later.
          if (notice.code === 'git_dirty_worktree') {
            notice.actions = [
              {
                label: t('git.branches.stashAndSwitch'),
                run: () =>
                  stash.mutate(
                    { includeUntracked: true },
                    { onSuccess: () => switchTo(ref), onError },
                  ),
              },
            ]
          }
          notify(notice)
        },
      },
    )

  const mergeInto = (ref: string) =>
    merge.mutate(
      { ref },
      {
        onSuccess: (result) => notify(said(result, t('git.branches.merged', { name: ref }), { idle: t('git.notice.upToDate'), phoneDone: t('git.branches.merged', { name: ref }) })),
        onError,
      },
    )

  const deleteBranch = (name: string, force: boolean) =>
    remove.mutate(
      { name, force },
      {
        onSuccess: () => notify(null),
        onError: (error) => {
          const notice = failureNotice(error, t('git.action.failed'))
          if (notice.code === 'git_branch_unmerged' && !force) {
            notice.actions = [{ label: t('git.branches.deleteForce'), run: () => deleteBranch(name, true) }]
          }
          notify(notice)
        },
        onSettled: () => setDeleting(null),
      },
    )

  const dialog = (
    <ConfirmDialog
      open={deleting !== null}
      onOpenChange={(value) => {
        if (!value) setDeleting(null)
      }}
      title={t('git.branches.delete.title', { name: deleting?.name ?? '' })}
      confirmLabel={t('git.branches.delete')}
      tone="critical"
      busy={remove.isPending}
      onConfirm={() => deleting && deleteBranch(deleting.name, false)}
    >
      <p>{t('git.branches.delete.body')}</p>
    </ConfirmDialog>
  )

  return {
    busy: checkout.isPending || merge.isPending || remove.isPending || stash.isPending,
    switchTo, mergeInto, setDeleting, dialog,
  }
}
