import type { GitActionDto, GitRepoStatusDto } from '@sillage/protocol'
import { useGitAction } from '../../../lib/git'
import { useTranslate } from '../../../lib/i18n'
import { usePhoneLayout } from '../../../lib/viewport'
import { failureNotice, useGitPane, useGitSaid } from './context'

/**
 * Fetch, pull, push and stash. Common rejection remedies appear in notices rather than menus:
 * force-with-lease for rejected pushes, merge or rebase for divergent pulls. These are terminal
 * follow-up commands the tab aims to spare users.
 */
export function useRepoActions(repo: GitRepoStatusDto) {
  const t = useTranslate()
  const { scope, notify } = useGitPane()
  const said = useGitSaid()
  const phone = usePhoneLayout()
  const fetch = useGitAction<void, GitActionDto>(scope, 'fetch')
  const pull = useGitAction<{ rebase?: boolean }, GitActionDto>(scope, 'pull')
  const push = useGitAction<{ force?: boolean }, GitActionDto>(scope, 'push')
  const stash = useGitAction<{ includeUntracked: boolean }, GitActionDto>(scope, 'stash')
  const busy = fetch.isPending || pull.isPending || push.isPending || stash.isPending

  const hasRemote = repo.remotes.length > 0
  const hasChanges = repo.staged.length + repo.unstaged.length > 0

  const doFetch = () =>
    fetch.mutate(undefined, {
      onSuccess: (result) => notify(said(result, t('git.notice.fetched'), { phoneDone: t('git.notice.fetched') })),
      onError: (error) => notify(failureNotice(error, t('git.action.failed'))),
    })

  const doPull = (rebase?: boolean) =>
    pull.mutate(
      { rebase },
      {
        onSuccess: (result) => notify(said(result, t('git.notice.pulled'), { idle: t('git.notice.upToDate') })),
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
        onSuccess: (result) => notify(said(result, t('git.notice.pushed'), { idle: t('git.notice.nothingToPush') })),
        onError: (error) => {
          const notice = failureNotice(error, t('git.action.failed'))
          if (notice.code === 'git_push_rejected' && !force) {
            notice.actions = [
              // The way out that loses nothing comes first. A phone's notice has room for one.
              ...(phone ? [] : [{ label: t('git.action.pull'), run: () => doPull() }]),
              { label: t('git.action.pushForce'), run: () => doPush(true) },
            ]
          }
          notify(notice)
        },
      },
    )

  const doStash = () =>
    stash.mutate(
      { includeUntracked: true },
      {
        onSuccess: (result) => notify(said(result, t('git.notice.stashed'), { idle: t('git.notice.nothingToStash') })),
        onError: (error) => notify(failureNotice(error, t('git.action.failed'))),
      },
    )

  return {
    busy, hasRemote, hasChanges, doFetch, doPull, doPush, doStash,
    fetching: fetch.isPending, pulling: pull.isPending, pushing: push.isPending,
    name: repo.branch ?? (repo.detached ? t('git.header.detached') : t('git.header.unborn')),
  }
}
