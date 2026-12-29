import {
  Ellipsis,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  Loader,
  Search,
  Tag,
} from 'lucide-react'
import { useState } from 'react'
import type { CommitDto, GitRepoStatusDto } from '@sillage/protocol'
import { relativeDate } from '../../../lib/dates'
import { useNow } from '../../../lib/now'
import { useGitAction } from '../../../lib/git'
import { useTranslate } from '../../../lib/i18n'
import { useOverlayHistory } from '../../../lib/overlay-history'
import { Banner, ConfirmDialog, IconButton, Menu, cx } from '../../ui'
import { CommitPage } from '../../phone/CommitPage'
import { CommitMenuItems } from './CommitMenuItems'
import { failureNotice, useGitPane } from './context'
import { GraphRail } from './GraphRail'
import { useCommitGraph, type CommitActions } from './use-commits'
import { graphColor, type GraphRow } from '../../../lib/git-graph'
import { fieldAttributes } from '../../../lib/field-kind'

/** The history on a phone, where a commit is a page over it; larger screens have DeskGraph. */
export function CommitsSection({ repo }: { repo: GitRepoStatusDto }) {
  const t = useTranslate()
  // Ages move with time even when the panel around stays still: the clock only redraws the rows,
  // which read the time as they draw, since a commit made after its last tick is newer than it.
  useNow()
  const { scope, notify } = useGitPane()
  const create = useGitAction<{ name: string; from?: string; checkout: boolean }>(scope, 'branches')
  const { commits, list, graph, all, showAll, search, setSearch, query, matches, selected, select, more, capped, busy: acting, actionsOf, branching, setBranching, dialog } = useCommitGraph(repo)
  const { data, error, isPending, isFetching } = commits
  const busy = acting || create.isPending
  // The commit covers the list: Back returns to it.
  useOverlayHistory(selected !== undefined, () => select(null))

  return (
    <section className="git-history flex min-h-0 min-w-0 flex-1 flex-col" aria-label={t('git.graph.title')}>
      <div className="git-history-toolbar">
        <div className="git-history-title">
          <GitCommitHorizontal size={18} />
          <strong>{t('git.graph.history')}</strong>
          <span>{list.length}</span>
        </div>
        <div className="git-scope-select cramped:hidden!">
          <GitBranch size={14} aria-hidden="true" />
          <select
            aria-label={t('git.graph.scope')}
            value={all ? 'all' : 'current'}
            onChange={(event) => showAll(event.target.value === 'all')}
            className="h-8 min-w-0 rounded border border-line bg-surface px-2 text-xs"
          >
            <option value="all">{t('git.graph.all')}</option>
            <option value="current">{t('git.graph.current')}</option>
          </select>
        </div>
        <label className="git-search">
          <Search size={15} aria-hidden="true" />
          <input
            {...fieldAttributes('search')}
            type="search"
            aria-label={t('git.graph.search')}
            placeholder={t('git.graph.search')}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="h-8 min-w-24 flex-1 rounded border border-line bg-sunken px-2 text-xs"
          />
        </label>
        <span className="sr-only" aria-live="polite">
          {t('git.graph.count', { count: query ? list.filter(matches).length : list.length })}
        </span>
      </div>
      {query ? (
        <p className="border-b border-line px-3 py-2 text-xs text-ink-faint cramped:hidden">{t('git.graph.searchHint')}</p>
      ) : null}
      <div className="git-history-body">
        <div className="git-history-list min-h-32 flex-1 overflow-auto phone:min-h-0" data-git-scroll data-lowers-keyboard>
          <div style={{ minWidth: graph.width * 18 + 230 }}>
            {isPending ? (
              <p className="flex items-center gap-1.5 px-2.5 py-2 text-xs text-ink-faint">
                <Loader size={11} className="animate-spin" />
                {t('changes.commits.loading')}
              </p>
            ) : null}

            {error ? (
              <div className="p-2">
                <Banner>{error instanceof Error ? error.message : t('changes.commits.error')}</Banner>
              </div>
            ) : null}

            {data?.commits?.length === 0 ? (
              <p className="px-2.5 py-2 text-xs text-ink-faint">{t('changes.commits.empty')}</p>
            ) : null}

            {list.map((commit, index) => (
              <Commit
                key={commit.hash}
                commit={commit}
                row={graph.rows[index]!}
                graphWidth={graph.width}
                selected={selected?.hash === commit.hash}
                muted={!matches(commit)}
                onSelect={() => select((value) => (value === commit.hash ? null : commit.hash))}
                isHead={commit.hash === repo.head?.hash}
                busy={busy}
                actions={actionsOf(commit)}
              />
            ))}

            {more ? (
              <button
                type="button"
                onClick={more}
                disabled={isFetching}
                className="w-full px-2.5 py-2 text-[0.6875rem] text-ink-faint underline hover:text-ink disabled:opacity-45"
              >
                {isFetching ? t('changes.commits.loading') : t('changes.commits.more')}
              </button>
            ) : null}
          </div>
        </div>
        {capped ? (
          <p className="p-2 text-xs text-ink-faint">{t('git.graph.limit')}</p>
        ) : null}
        {selected ? (
          <div className="git-inspector" data-git-inspector data-cover>
            <CommitPage commit={selected} scope={scope} onBack={() => select(null)} onCopy={actionsOf(selected).onCopy}
              menu={<CommitMenuItems actions={actionsOf(selected)} isHead={selected.hash === repo.head?.hash} />}
              refs={selected.refs.map((ref) => <Ref key={ref} name={ref} color={graphColor(graph.rows[list.indexOf(selected)]!.color)} />)} />
          </div>
        ) : null}
      </div>
      {dialog}

      <BranchDialog
        commit={branching}
        busy={create.isPending}
        onClose={() => setBranching(null)}
        onConfirm={(name, checkout) =>
          branching &&
          create.mutate(
            { name, from: branching.hash, checkout },
            {
              onSuccess: () => {
                notify(null)
                setBranching(null)
              },
              onError: (err) => {
                notify(failureNotice(err, t('git.action.failed')))
                setBranching(null)
              },
            },
          )
        }
      />
    </section>
  )
}

function Commit({
  commit,
  row,
  graphWidth,
  selected,
  muted,
  onSelect,
  isHead,
  busy,
  actions,
}: {
  commit: CommitDto
  row: GraphRow
  graphWidth: number
  selected: boolean
  muted: boolean
  onSelect: () => void
  isHead: boolean
  busy: boolean
  actions: CommitActions
}) {
  const t = useTranslate()
  return (
    <div
      className={cx(
        'git-commit-row group/commit flex items-center pr-1',
        selected && 'git-commit-selected',
        muted && 'opacity-30',
      )}
      data-git-commit={commit.hash}
      style={{ borderLeftColor: selected ? graphColor(row.color) : undefined }}
    >
      <GraphRail row={row} width={graphWidth} head={isHead} />
      <button
        type="button"
        onClick={onSelect}
        data-git-select
        onKeyDown={(event) => {
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
          const buttons = Array.from(
            event.currentTarget
              .closest('[data-git-scroll]')!
              .querySelectorAll<HTMLButtonElement>('[data-git-select]'),
          )
          const index = buttons.indexOf(event.currentTarget)
          const next =
            event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? buttons.length - 1
                : index + (event.key === 'ArrowDown' ? 1 : -1)
          const target = buttons[next]
          if (!target) return
          event.preventDefault()
          target.focus()
          if (target.getAttribute('aria-pressed') !== 'true') target.click()
        }}
        aria-pressed={selected}
        className="git-commit-content flex h-full min-w-0 flex-1 flex-col justify-center gap-1 pr-2 text-left focus-visible:outline-2 focus-visible:outline-accent"
        title={commit.subject}
      >
        <span className="git-commit-subject flex w-full min-w-0 items-center gap-1.5">
          {isHead ? (
            <span className="shrink-0 rounded-sm bg-accent-wash px-1 text-3xs font-semibold text-accent">
              HEAD
            </span>
          ) : null}
          {commit.parents.length > 1 ? <GitMerge size={13} className="shrink-0 text-ink-faint" /> : null}
          <span className="truncate text-[0.8125rem] text-ink phone:type-15">{commit.subject}</span>
        </span>
        <span className="git-commit-meta flex w-full min-w-0 items-center gap-2 overflow-hidden text-ink-faint">
          {commit.refs.map((ref) => (
            <Ref key={ref} name={ref} color={graphColor(row.color)} />
          ))}
          <span className="git-commit-hash shrink-0 font-mono">{commit.shortHash}</span>
          <span className="git-commit-author truncate">{commit.author}</span>
          <span className="ml-auto hidden shrink-0 @min-[30rem]:inline">{relativeDate(commit.ts)}</span>
        </span>
      </button>
      <div className="flex shrink-0 items-center opacity-0 transition-opacity group-hover/commit:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100 pointer-coarse:opacity-100">
        <Menu
          trigger={
            <IconButton
              label={t('git.commits.actions', { hash: commit.shortHash })}
              size="sm"
              disabled={busy}
            >
              <Ellipsis size={15} />
            </IconButton>
          }
        >
          <CommitMenuItems actions={actions} isHead={isHead} />
        </Menu>
      </div>
    </div>
  )
}

/** Commit reference: local branch, remote branch, or tag. */
function Ref({ name, color }: { name: string; color: string }) {
  const isTag = name.startsWith('tag: ')
  const label = isTag ? name.slice('tag: '.length) : name
  return (
    <span
      className={cx(
        'git-ref inline-flex max-w-40 shrink-0 items-center gap-1 truncate rounded border px-1.5',
        isTag ? 'border-caution/40 text-caution' : 'border-line text-ink-faint',
      )}
      title={label}
      style={{
        color,
        borderColor: `color-mix(in srgb, ${color} 32%, transparent)`,
        backgroundColor: `color-mix(in srgb, ${color} 10%, transparent)`,
      }}
    >
      {isTag ? <Tag size={10} className="shrink-0" /> : <GitBranch size={10} className="shrink-0" />}
      {label}
    </span>
  )
}

/** Branch from this commit, optionally checking it out immediately. */
function BranchDialog({
  commit,
  busy,
  onClose,
  onConfirm,
}: {
  commit: CommitDto | null
  busy: boolean
  onClose: () => void
  onConfirm: (name: string, checkout: boolean) => void
}) {
  const t = useTranslate()
  const [name, setName] = useState('')
  const [checkout, setCheckout] = useState(true)
  // The dialog stays mounted between openings: each one starts from an empty name, since the
  // previous name was either created or abandoned.
  const [openedFor, setOpenedFor] = useState(commit)
  if (commit !== openedFor) {
    setOpenedFor(commit)
    if (commit) setName('')
  }

  return (
    <ConfirmDialog
      open={commit !== null}
      onOpenChange={(value) => {
        if (!value) onClose()
      }}
      title={t('git.commits.branchHere.title', { hash: commit?.shortHash ?? '' })}
      confirmLabel={t('git.branches.create.submit')}
      // An empty name only disables Create: busy would also lock Cancel and Escape.
      busy={busy}
      confirmDisabled={name.trim().length === 0}
      onConfirm={() => onConfirm(name.trim(), checkout)}
    >
      <p className="truncate font-mono text-xs text-ink-faint">{commit?.subject}</p>
      <input
        {...fieldAttributes('code')}
        autoFocus
        value={name}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && name.trim() && !busy) {
            event.preventDefault()
            onConfirm(name.trim(), checkout)
          }
        }}
        placeholder={t('worktree.branch.placeholder')}
        aria-label={t('git.branches.create.name')}
        className="h-9 w-full rounded-md border border-line bg-sunken px-2.5 text-sm text-ink outline-none placeholder:text-ink-faint focus:border-accent"
      />
      <label className="flex items-center gap-1.5 text-xs text-ink-soft">
        <input
          type="checkbox"
          checked={checkout}
          onChange={(event) => setCheckout(event.target.checked)}
          className="accent-[var(--sg-accent)]"
        />
        {t('git.branches.create.checkout')}
      </label>
    </ConfirmDialog>
  )
}
