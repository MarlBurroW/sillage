import type { GitActionDto, GitRepoStatusDto } from '@sillage/protocol'
import { useGitAction } from '../../../lib/git'
import { useTranslate } from '../../../lib/i18n'
import { failureNotice, useGitPane } from './context'

/**
 * Fetch, pull, push and stash. Common rejection remedies appear in notices rather than menus:
 * force-with-lease for rejected pushes, merge or rebase for divergent pulls. These are terminal
 * follow-up commands the tab aims to spare users.
 */
export function useRepoActions(repo: GitRepoStatusDto) {
  const t = useTranslate()
  const { scope, notify } = useGitPane()
  const fetch = useGitAction<void, GitActionDto>(scope, 'fetch')
  const pull = useGitAction<{ rebase?: boolean }, GitActionDto>(scope, 'pull')
  const push = useGitAction<{ force?: boolean }, GitActionDto>(scope, 'push')
  const stash = useGitAction<{ includeUntracked: boolean }, GitActionDto>(scope, 'stash')
  const busy = fetch.isPending || pull.isPending || push.isPending || stash.isPending

  const hasRemote = repo.remotes.length > 0
  const hasChanges = repo.staged.length + repo.unstaged.length > 0

  const report = (result: GitActionDto) =>
    notify(
      result.conflicts
        ? { tone: 'critical', text: t('git.notice.conflicts') }
        : { tone: 'positive', text: result.summary ?? t('git.notice.done') },
    )

  const doFetch = () =>
    fetch.mutate(undefined, {
      onSuccess: (result) => notify({ tone: 'positive', text: result.summary ?? t('git.notice.fetched') }),
      onError: (error) => notify(failureNotice(error, t('git.action.failed'))),
    })

  const doPull = (rebase?: boolean) =>
    pull.mutate(
      { rebase },
      {
        onSuccess: report,
        onError: (error) => {
          const notice = failureNotice(error, t('git.action.failed'))
          if (notice.code === 'git_pull_diverged') {
            notice.actions = [
              { label: t('git.action.pullMerge'), run: () => doPull(false) },
              { label: t('git.action.pullRebase'), run: () => doPull(true) },
            ]
          }
          notify(notice)
        },
      },
    )

  const doPush = (force = false) =>
    push.mutate(
      { force },
      {
        onSuccess: report,
        onError: (error) => {
          const notice = failureNotice(error, t('git.action.failed'))
          if (notice.code === 'git_push_rejected' && !force) {
            notice.actions = [{ label: t('git.action.pushForce'), run: () => doPush(true) }]
          }
          notify(notice)
        },
      },
    )

  const doStash = () =>
    stash.mutate(
      { includeUntracked: true },
      {
        onSuccess: (result) => notify({ tone: 'positive', text: result.summary ?? t('git.notice.done') }),
        onError: (error) => notify(failureNotice(error, t('git.action.failed'))),
      },
    )

  return {
    busy, hasRemote, hasChanges, doFetch, doPull, doPush, doStash,
    fetching: fetch.isPending, pulling: pull.isPending, pushing: push.isPending,
    name: repo.branch ?? (repo.detached ? t('git.header.detached') : t('git.header.unborn')),
  }
}
