import { ShowOnDiskButton } from '../../NativeFiles'
import { Check, ChevronRight, Loader, Minus, Plus, Undo2, FileCode } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { GitArea, GitChangeDto, GitRepoStatusDto } from '@sillage/protocol'
import { useTranslate } from '../../../lib/i18n'
import { fieldAttributes } from '../../../lib/field-kind'
import { DiffHunks } from '../../DiffHunks'
import { Button, IconButton, cx } from '../../ui'
import { CHANGE_KINDS, splitPath } from './change-kind'
import { CommitForm } from './CommitForm'
import { useGitPane } from './context'
import { Section, useSectionOpen } from './Section'
import { useChangeDiff, useChangePage, useChanges } from './use-changes'

/**
 * Uncommitted work in conflict, staged, and unstaged groups, followed by commit form. Expose the
 * actual index rather than checkbox abstractions: users need it to choose commit contents and
 * abstractions leak through agent git add or formatting hooks.
 */
export function ChangesSection({ repo }: { repo: GitRepoStatusDto }) {
  const t = useTranslate()
  const [open, toggle] = useSectionOpen('changes', true)
  const { busy, total, stage, unstage, setDiscarding, dialog } = useChanges(repo)

  return (
    <Section title={t('git.changes.title')} count={total} open={open} onToggle={toggle}>
      {total === 0 ? (
        <p className="px-2.5 py-2 text-xs text-ink-faint">{t('git.changes.none')}</p>
      ) : null}

      {repo.conflicted.length > 0 ? (
        <Group title={t('git.changes.conflicted')} changes={repo.conflicted} tone="text-critical">
          {(change) => (
            <ChangeRow
              key={change.path}
              change={change}
              area="unstaged"
              actions={
                <IconButton
                  label={t('git.changes.resolve')}
                  size="sm"
                  disabled={busy}
                  onClick={() => stage([change.path])}
                >
                  <Check size={14} />
                </IconButton>
              }
            />
          )}
        </Group>
      ) : null}

      {repo.staged.length > 0 ? (
        <Group
          title={t('git.changes.staged')}
          changes={repo.staged}
          actions={
            <IconButton
              label={t('git.changes.unstageAll')}
              size="sm"
              disabled={busy}
              onClick={() => unstage()}
            >
              <Minus size={14} />
            </IconButton>
          }
        >
          {(change) => (
            <ChangeRow
              key={`${change.path}\0${change.oldPath ?? ''}`}
              change={change}
              area="staged"
              actions={
                <IconButton
                  label={t('git.changes.unstage')}
                  size="sm"
                  disabled={busy}
                  onClick={() => unstage([change.path])}
                >
                  <Minus size={14} />
                </IconButton>
              }
            />
          )}
        </Group>
      ) : null}

      {repo.unstaged.length > 0 ? (
        <Group
          title={t('git.changes.unstaged')}
          changes={repo.unstaged}
          actions={
            <>
              <IconButton
                label={t('git.changes.discardAll')}
                size="sm"
                disabled={busy}
                onClick={() => setDiscarding(repo.unstaged)}
              >
                <Undo2 size={14} />
              </IconButton>
              <IconButton
                label={t('git.changes.stageAll')}
                size="sm"
                disabled={busy}
                onClick={() => stage(repo.unstaged.map((c) => c.path))}
              >
                <Plus size={14} />
              </IconButton>
            </>
          }
        >
          {(change) => (
            <ChangeRow
              key={change.path}
              change={change}
              area={change.kind === 'untracked' ? 'untracked' : 'unstaged'}
              actions={
                <>
                  <IconButton
                    label={t('git.changes.discard')}
                    size="sm"
                    disabled={busy}
                    onClick={() => setDiscarding([change])}
                  >
                    <Undo2 size={14} />
                  </IconButton>
                  <IconButton
                    label={t('git.changes.stage')}
                    size="sm"
                    disabled={busy}
                    onClick={() => stage([change.path])}
                  >
                    <Plus size={14} />
                  </IconButton>
                </>
              }
            />
          )}
        </Group>
      ) : null}

      <CommitForm repo={repo} />

      {dialog}
    </Section>
  )
}

function Group({
  title,
  changes,
  tone,
  actions,
  children,
}: {
  title: string
  changes: GitChangeDto[]
  tone?: string
  actions?: ReactNode
  children: (change: GitChangeDto) => ReactNode
}) {
  const t = useTranslate()
  const { query, setQuery, searchable, filtered, shown, start, pageSize, currentPage, lastPage, setPage } = useChangePage(changes)
  return (
    <div data-git-change-group>
      <div className="flex items-center gap-1 border-b border-line/60 bg-sunken/40 py-0.5 pr-1 pl-2.5">
        <span className={cx('text-[0.6875rem] font-medium', tone ?? 'text-ink-soft')}>{title}</span>
        <span className="text-[0.625rem] tabular-nums text-ink-faint">{changes.length}</span>
        <span className="flex-1" />
        {actions}
      </div>
      {searchable ? (
        <input
          {...fieldAttributes('search')}
          type="search"
          aria-label={t('git.changes.search')}
          placeholder={t('git.changes.search')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="m-2 w-[calc(100%-1rem)] rounded border border-line bg-sunken px-2 py-1 text-xs text-ink"
        />
      ) : null}
      {shown.map(children)}
      {filtered.length === 0 ? (
        <p className="px-2.5 py-2 text-xs text-ink-faint">{t('git.changes.noResults')}</p>
      ) : null}
      {filtered.length > pageSize ? (
        <div className="flex flex-wrap items-center justify-between gap-1 p-2">
          <span className="text-xs text-ink-faint" aria-live="polite">
            {t('git.changes.range', { start: start + 1, end: Math.min(start + pageSize, filtered.length), total: filtered.length })}
          </span>
          <div className="flex gap-1">
            <Button size="sm" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>
              {t('git.changes.previous')}
            </Button>
            <Button size="sm" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}>
              {t('git.changes.next')}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

/**
 * Changed file expandable to diff, with right-side actions visible on desktop hover/focus and
 * always on touch.
 */
function ChangeRow({
  change,
  area,
  actions,
}: {
  change: GitChangeDto
  area: GitArea
  actions: ReactNode
}) {
  const t = useTranslate()
  const { openFile, scope } = useGitPane()
  const [open, setOpen] = useState(false)
  const kind = CHANGE_KINDS[change.kind]
  const { dir, name } = splitPath(change.path)

  return (
    <div className="border-b border-line/60">
      <div
        className="group/change flex items-center gap-0.5 pr-1 hover:bg-surface-high"
        data-path={change.path}
      >
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="flex min-h-8 min-w-0 flex-1 items-center gap-1.5 py-1 pl-2 text-left"
        >
          <ChevronRight
            size={12}
            className={cx('shrink-0 text-ink-faint transition-transform', open && 'rotate-90')}
          />
          <span
            className={cx('w-3 shrink-0 text-center font-mono text-[0.625rem] font-semibold', kind.tone)}
            title={t(kind.label)}
            aria-label={t(kind.label)}
          >
            {kind.letter}
          </span>
          <span className="min-w-0 flex-1 text-[0.8125rem]" title={change.path}>
            <span className="block truncate text-ink-soft">{name}</span>
            {dir ? <span className="block truncate text-[0.625rem] text-ink-faint">{dir}</span> : null}
            {change.oldPath ? (
              <span className="text-ink-faint"> · {t('git.changes.renamedFrom', { path: change.oldPath })}</span>
            ) : null}
          </span>
          {change.added ? (
            <span className="shrink-0 font-mono text-[0.625rem] text-positive">+{change.added}</span>
          ) : null}
          {change.removed ? (
            <span className="shrink-0 font-mono text-[0.625rem] text-critical">-{change.removed}</span>
          ) : null}
        </button>
        <div className="flex shrink-0 items-center opacity-0 transition-opacity group-hover/change:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
          {change.kind !== 'deleted' ? <ShowOnDiskButton path={change.path} scope={scope} /> : null}
          {openFile && change.kind !== 'deleted' ? (
            <IconButton label={t('git.changes.open')} size="sm" onClick={() => openFile(change.path)}>
              <FileCode size={14} />
            </IconButton>
          ) : null}
          {actions}
        </div>
      </div>

      {open ? <FileDiffBody path={change.path} area={area} /> : null}
    </div>
  )
}

/** Load file diffs only on expansion. */
function FileDiffBody({ path, area }: { path: string; area: GitArea }) {
  const t = useTranslate()
  const { data, error, isPending, file } = useChangeDiff(path, area)

  return (
    <div className="border-t border-line/60 bg-sunken/40">
      {isPending ? (
        <p className="flex items-center gap-1.5 px-2.5 py-1.5 text-[0.6875rem] text-ink-faint">
          <Loader size={11} className="animate-spin" />
          {t('git.changes.diffLoading')}
        </p>
      ) : null}

      {error ? (
        <p className="px-2.5 py-1.5 text-[0.6875rem] sg-notice sg-notice-critical sg-notice-message">
          {error instanceof Error ? error.message : t('changes.diff.error')}
        </p>
      ) : null}

      {data && (!file || file.hunks.length === 0) ? (
        <p className="px-2.5 py-1.5 text-[0.6875rem] text-ink-faint">
          {file?.status === 'binary' ? t('changes.file.binary') : t('git.changes.diffEmpty')}
        </p>
      ) : null}

      {file && file.hunks.length > 0 ? <DiffHunks hunks={file.hunks} path={path} citable /> : null}

      {data?.truncated ? (
        <p className="px-2.5 py-1.5 text-[0.6875rem] sg-notice sg-notice-caution sg-notice-message">{t('changes.diff.truncated')}</p>
      ) : null}
    </div>
  )
}
