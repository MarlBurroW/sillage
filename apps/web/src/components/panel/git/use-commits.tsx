import { useMemo, useState } from 'react'
import type { CommitDto, GitActionDto, GitRepoStatusDto, GitResetMode } from '@sillage/protocol'
import { copyText } from '../../../lib/clipboard'
import { COMMIT_PAGE, useCommits } from '../../../lib/commits'
import { useGitAction } from '../../../lib/git'
import { layoutGitGraph } from '../../../lib/git-graph'
import { useTranslate } from '../../../lib/i18n'
import { usePhoneLayout } from '../../../lib/viewport'
import { Button, ChoiceList, ConfirmDialog } from '../../ui'
import * as Sheet from '../../ui/Sheet'
import { failureNotice, useGitPane } from './context'

/** Past this many, the graph asks for the current branch alone rather than for more. */
export const MAX_COMMITS = 2000

export interface CommitActions {
  onCopy: () => void
  onBranch: () => void
  onRevert: () => void
  onReset: () => void
}

/**
 * Branch commits newest first with references and actions: branch here, revert, or reset. Includes
 * all authors and agent shell commits. Turn-by-turn agent work belongs in History instead.
 * `dialog`, to render, asks how far a reset goes; the window of a new branch is the caller's.
 */
export function useCommitGraph(repo: GitRepoStatusDto) {
  const t = useTranslate()
  const { scope, notify } = useGitPane()
  const [all, setAll] = useState(true)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [limit, setLimit] = useState(COMMIT_PAGE)
  const commits = useCommits(scope, limit, all)
  const revert = useGitAction<{ hash: string }, GitActionDto>(scope, 'revert')
  const reset = useGitAction<{ hash: string; mode: GitResetMode }>(scope, 'reset')
  const [resetting, setResetting] = useState<CommitDto | null>(null)
  const [branching, setBranching] = useState<CommitDto | null>(null)

  const onError = (error: unknown) => notify(failureNotice(error, t('git.action.failed')))
  const list = commits.data?.commits ?? []
  const graph = useMemo(() => layoutGitGraph(commits.data?.commits ?? []), [commits.data])
  const query = search.trim().toLocaleLowerCase()
  const matches = (commit: CommitDto) =>
    !query ||
    [commit.subject, commit.author, commit.hash, ...commit.refs].some((value) =>
      value.toLocaleLowerCase().includes(query),
    )

  const actionsOf = (commit: CommitDto): CommitActions => ({
    onCopy: () => {
      void copyText(commit.hash)
      notify({ tone: 'info', text: t('git.commits.copied') })
    },
    onBranch: () => setBranching(commit),
    onRevert: () =>
      revert.mutate(
        { hash: commit.hash },
        {
          onSuccess: (result) =>
            notify(
              result.conflicts
                ? { tone: 'critical', text: t('git.notice.conflicts') }
                : { tone: 'positive', text: t('git.commits.reverted', { hash: commit.shortHash }) },
            ),
          onError,
        },
      ),
    onReset: () => setResetting(commit),
  })

  const dialog = (
    <ResetDialog
      commit={resetting}
      branch={repo.branch}
      busy={reset.isPending}
      onClose={() => setResetting(null)}
      onConfirm={(mode) =>
        resetting &&
        reset.mutate(
          { hash: resetting.hash, mode },
          { onSuccess: () => notify(null), onError, onSettled: () => setResetting(null) },
        )
      }
    />
  )

  return {
    commits, list, graph,
    all,
    /** Another history: it starts from its top. */
    showAll: (next: boolean) => {
      setAll(next)
      setLimit(COMMIT_PAGE)
      setSelected(null)
    },
    search, setSearch, query, matches,
    selected: list.find((commit) => commit.hash === selected),
    select: setSelected,
    /** Null once everything is there, or once there is too much of it. */
    more: commits.data?.hasMore && limit < MAX_COMMITS ? () => setLimit((value) => Math.min(MAX_COMMITS, value + COMMIT_PAGE)) : null,
    capped: Boolean(commits.data?.hasMore) && limit >= MAX_COMMITS,
    busy: revert.isPending || reset.isPending,
    actionsOf, branching, setBranching, dialog,
  }
}

/**
 * Reset a branch to a commit while choosing what happens to later work. Explain soft, mixed, and
 * hard plainly because names assume prior knowledge and hard destroys work.
 */
function ResetDialog({
  commit,
  branch,
  busy,
  onClose,
  onConfirm,
}: {
  commit: CommitDto | null
  branch: string | null
  busy: boolean
  onClose: () => void
  onConfirm: (mode: GitResetMode) => void
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const [mode, setMode] = useState<GitResetMode>('mixed')
  // Each one is asked from the middle way: the last answer may have been the one that destroys work.
  const [openedFor, setOpenedFor] = useState(commit)
  if (commit !== openedFor) {
    setOpenedFor(commit)
    if (commit) setMode('mixed')
  }
  const title = t('git.commits.reset.title', { branch: branch ?? 'HEAD', hash: commit?.shortHash ?? '' })
  const choice = (
    <ChoiceList
      label={t('git.commits.reset.mode')}
      value={mode}
      onChange={setMode}
      wrapHints={!phone}
      options={[
        { value: 'soft', label: t('git.commits.reset.soft'), hint: t(phone ? 'git.commits.reset.softHint' : 'git.commits.desk.softHint') },
        { value: 'mixed', label: t('git.commits.reset.mixed'), hint: t(phone ? 'git.commits.reset.mixedHint' : 'git.commits.desk.mixedHint') },
        { value: 'hard', label: t('git.commits.reset.hard'), hint: t('git.commits.reset.hardHint') },
      ]}
    />
  )

  // The three effects are what one decides on: they are read whole.
  if (!phone) {
    return (
      <Sheet.Root open={commit !== null} onOpenChange={(value) => { if (!value && !busy) onClose() }}>
        <Sheet.Content width="form" busy={busy} aria-describedby={undefined}>
          <Sheet.Header title={title} detail={commit?.subject} busy={busy} />
          <Sheet.Body>{choice}</Sheet.Body>
          <Sheet.Footer>
            <Sheet.Close asChild><Button variant="ghost" disabled={busy}>{t('dialog.cancel')}</Button></Sheet.Close>
            <Button variant={mode === 'hard' ? 'danger' : 'primary'} busy={busy} onClick={() => onConfirm(mode)}>{t('git.commits.reset.confirm')}</Button>
          </Sheet.Footer>
        </Sheet.Content>
      </Sheet.Root>
    )
  }

  return (
    <ConfirmDialog
      open={commit !== null}
      onOpenChange={(value) => {
        if (!value) onClose()
      }}
      title={title}
      confirmLabel={t('git.commits.reset.confirm')}
      tone={mode === 'hard' ? 'critical' : 'accent'}
      busy={busy}
      onConfirm={() => onConfirm(mode)}
    >
      <p className="truncate font-mono text-xs text-ink-faint">{commit?.subject}</p>
      {choice}
    </ConfirmDialog>
  )
}
