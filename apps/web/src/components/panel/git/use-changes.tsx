import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { GitArea, GitChangeDto, GitRepoStatusDto } from '@sillage/protocol'
import { parseUnifiedDiff } from '../../../lib/diff'
import { useGitAction, useGitFileDiff } from '../../../lib/git'
import { useTranslate } from '../../../lib/i18n'
import { usePhoneLayout } from '../../../lib/viewport'
import { ConfirmDialog } from '../../ui'
import { splitPath } from './change-kind'
import { failureNotice, useGitPane } from './context'

/** Into the commit, out of it, or thrown away: the last one only once `dialog`, to render, has asked. */
export function useChanges(repo: GitRepoStatusDto) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { scope, notify } = useGitPane()
  const stage = useGitAction<{ paths?: string[] }>(scope, 'stage')
  const unstage = useGitAction<{ paths?: string[] }>(scope, 'unstage')
  const discard = useGitAction<{ paths: string[] }>(scope, 'discard')
  /** Changes proposed for discard, awaiting confirmation. */
  const [discarding, setDiscarding] = useState<GitChangeDto[] | null>(null)

  const onError = (error: unknown) => notify(failureNotice(error, t('git.changes.failed')))

  const confirmDiscard = () => {
    if (!discarding) return
    discard.mutate(
      { paths: discarding.map((change) => change.path) },
      { onError, onSettled: () => setDiscarding(null) },
    )
  }

  const dialog = (
    <ConfirmDialog
      open={discarding !== null}
      onOpenChange={(value) => {
        if (!value) setDiscarding(null)
      }}
      title={
        discarding && discarding.length === 1
          ? t('git.changes.discard.title', { name: splitPath(discarding[0]!.path).name })
          : t(phone ? 'git.changes.discardAll.title' : 'git.changes.desk.discardAll.title')
      }
      confirmLabel={t('git.changes.discard.confirm')}
      tone="critical"
      busy={discard.isPending}
      onConfirm={confirmDiscard}
    >
      {discarding && discarding.length === 1 ? (
        <p>
          {discarding[0]!.kind === 'untracked'
            ? t('git.changes.discard.body.untracked')
            : t(phone ? 'git.changes.discard.body.tracked' : 'git.changes.desk.discard.tracked')}
        </p>
      ) : (
        <p>{t(phone ? 'git.changes.discardAll.body' : 'git.changes.desk.discardAll.body', { count: discarding?.length ?? 0 })}</p>
      )}
    </ConfirmDialog>
  )

  return {
    busy: stage.isPending || unstage.isPending || discard.isPending,
    total: repo.staged.length + repo.unstaged.length + repo.conflicted.length,
    stage: (paths: string[]) => stage.mutate({ paths }, { onError }),
    /** Without paths, everything. */
    unstage: (paths?: string[]) => unstage.mutate(paths ? { paths } : {}, { onError }),
    setDiscarding,
    dialog,
  }
}

export type ChangeSide = 'staged' | 'unstaged'

/**
 * Checking files for the commit, at the pace of the finger: a box turns at once, its file changes
 * group when Git has answered, and quick taps wait for each other since each rewrites the index.
 */
export function useCommitChoice(repo: GitRepoStatusDto) {
  const t = useTranslate()
  const { scope, notify } = useGitPane()
  const { mutateAsync: stage } = useGitAction<{ paths?: string[] }>(scope, 'stage')
  const { mutateAsync: unstage } = useGitAction<{ paths?: string[] }>(scope, 'unstage')
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  /** Boxes ahead of the repository; true once Git has done it, and only the reading is to come. */
  const [turned, setTurned] = useState<ReadonlyMap<string, boolean>>(new Map())
  const key = (side: ChangeSide, path: string) => `${side}:${path}`

  useEffect(() => {
    setTurned((current) => current.size === 0 ? current : new Map([...current].filter(([, done]) => !done)))
  }, [repo])

  const move = useCallback((from: ChangeSide, paths: string[]) => {
    const mark = (state: boolean | null) => setTurned((current) => {
      const next = new Map(current)
      for (const path of paths) {
        if (state === null) next.delete(key(from, path))
        else next.set(key(from, path), state)
      }
      return next
    })
    mark(false)
    queue.current = queue.current
      .then(() => (from === 'staged' ? unstage : stage)({ paths }))
      .then(() => mark(true), (error: unknown) => {
        mark(null)
        notify(failureNotice(error, t('git.changes.failed')))
      })
  }, [stage, unstage, notify, t])

  return {
    checked: (side: ChangeSide, path: string) => (side === 'staged') !== turned.has(key(side, path)),
    move,
  }
}

/** Bound rendering before rows and tooltips so thousands of untracked files cannot freeze the UI. */
const PAGE_SIZE = 100

/** The part of a group that is drawn, and the search that comes with a long one. */
export function useChangePage(changes: GitChangeDto[]) {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return needle ? changes.filter((change) =>
      [change.path, change.oldPath].some((path) => path?.toLocaleLowerCase().includes(needle)),
    ) : changes
  }, [changes, query])
  const lastPage = Math.max(0, Math.ceil(filtered.length / PAGE_SIZE) - 1)
  const currentPage = Math.min(page, lastPage)
  const start = currentPage * PAGE_SIZE
  // The same array until the files change: their lines are drawn from it.
  const shown = useMemo(() => filtered.slice(start, start + PAGE_SIZE), [filtered, start])
  return {
    query,
    setQuery: (next: string) => { setQuery(next); setPage(0) },
    searchable: changes.length > PAGE_SIZE || query !== '',
    filtered, shown, start, pageSize: PAGE_SIZE, currentPage, lastPage, setPage,
  }
}

/** What changed in one file, read once it is asked for. */
export function useChangeDiff(path: string, area: GitArea) {
  const { scope } = useGitPane()
  const { data, error, isPending } = useGitFileDiff(scope, path, area, true)
  const file = useMemo(() => (data ? (parseUnifiedDiff(data.patch)[0] ?? null) : null), [data])
  return { data, error, isPending, file }
}
