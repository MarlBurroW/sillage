import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpFromLine,
  CloudDownload,
  Ellipsis,
  GitBranch,
  GitMerge,
  Loader,
  RefreshCw,
} from 'lucide-react'
import type { ReactNode } from 'react'
import type { GitActionDto, GitOperation, GitRepoStatusDto } from '@sillage/protocol'
import { useGitAction } from '../../../lib/git'
import { useTranslate, type MessageKey } from '../../../lib/i18n'
import { GitWatchButton } from '../../pull-requests/WatchButton'
import { Button, IconButton, Menu, MenuItem, MenuSeparator, cx } from '../../ui'
import { failureNotice, useGitPane } from './context'
import { useRepoActions } from './use-repo-actions'

/** Branch and remote relationship with fetch/pull/push. */
export function RepoHeader({
  repo,
  refreshing,
  onRefresh,
}: {
  repo: GitRepoStatusDto
  refreshing: boolean
  onRefresh: () => void
}) {
  const t = useTranslate()
  const { scope } = useGitPane()
  const { busy, hasRemote, hasChanges, doFetch, doPull, doPush, doStash, fetching, pulling, pushing, name } = useRepoActions(repo)

  return (
    <div className="git-repo-header flex flex-col gap-1 border-b border-line">
      <div className="git-repo-identity flex min-w-0 items-center gap-1.5">
        <GitBranch size={13} className="shrink-0 text-ink-faint" />
        <span
          className={cx('min-w-0 truncate text-[0.8125rem] font-medium', repo.branch ? 'text-ink' : 'text-ink-soft italic')}
          title={name}
        >
          {name}
        </span>
        {repo.ahead > 0 ? (
          <Chip tone="text-positive" label={t('git.header.ahead', { count: repo.ahead })}>
            <ArrowUp size={10} />
            {repo.ahead}
          </Chip>
        ) : null}
        {repo.behind > 0 ? (
          <Chip tone="text-caution" label={t('git.header.behind', { count: repo.behind })}>
            <ArrowDown size={10} />
            {repo.behind}
          </Chip>
        ) : null}
        <span className="flex-1" />
        {hasRemote ? <GitWatchButton scope={scope} /> : null}
        <IconButton label={t('git.action.refresh')} size="sm" onClick={onRefresh}>
          <RefreshCw size={13} className={cx(refreshing && 'animate-spin')} />
        </IconButton>
      </div>

      <div className="git-repo-remote flex items-center gap-0.5">
        <span className="min-w-0 flex-1 truncate pl-0.5 text-[0.6875rem] text-ink-faint">
          {repo.upstream
            ? t('git.header.upstream', { upstream: repo.upstream })
            : hasRemote
              ? t('git.header.noUpstream')
              : t('git.header.noRemote')}
        </span>
        <Action
          label={t('git.action.fetch')}
          pending={fetching}
          disabled={busy || !hasRemote}
          onClick={doFetch}
        >
          <CloudDownload size={14} />
        </Action>
        <Action
          label={t('git.action.pull')}
          pending={pulling}
          disabled={busy || !repo.upstream}
          onClick={() => doPull()}
        >
          <ArrowDownToLine size={14} />
        </Action>
        <Action
          label={repo.upstream ? t('git.action.push') : t('git.action.publish')}
          pending={pushing}
          disabled={busy || !hasRemote || repo.unborn || repo.detached}
          onClick={() => doPush()}
          badge={repo.ahead}
        >
          <ArrowUpFromLine size={14} />
        </Action>
        <Menu
          trigger={
            <IconButton label={t('git.action.more')} size="sm" disabled={busy}>
              <Ellipsis size={15} />
            </IconButton>
          }
        >
          <MenuItem icon={<GitMerge size={14} />} disabled={!repo.upstream} onSelect={() => doPull(false)}>
            {t('git.action.pullMerge')}
          </MenuItem>
          <MenuItem icon={<ArrowDownToLine size={14} />} disabled={!repo.upstream} onSelect={() => doPull(true)}>
            {t('git.action.pullRebase')}
          </MenuItem>
          <MenuItem icon={<Archive size={14} />} disabled={!hasChanges} onSelect={doStash}>
            {t('git.action.stash')}
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            icon={<ArrowUpFromLine size={14} />}
            tone="critical"
            disabled={!repo.upstream}
            onSelect={() => doPush(true)}
          >
            {t('git.action.pushForce')}
          </MenuItem>
        </Menu>
      </div>
    </div>
  )
}

function Chip({ tone, label, children }: { tone: string; label: string; children: ReactNode }) {
  return (
    <span
      className={cx('flex shrink-0 items-center gap-0.5 font-mono text-[0.625rem] tabular-nums', tone)}
      title={label}
      aria-label={label}
    >
      {children}
    </span>
  )
}

/** Remote action with icon, pending spinner, and optional count. */
function Action({
  label,
  pending,
  disabled,
  badge = 0,
  onClick,
  children,
}: {
  label: string
  pending: boolean
  disabled: boolean
  badge?: number
  onClick: () => void
  children: ReactNode
}) {
  return (
    <span className="relative">
      <IconButton label={label} size="sm" disabled={disabled} onClick={onClick}>
        {pending ? <Loader size={14} className="animate-spin" /> : children}
      </IconButton>
      {badge > 0 && !pending ? (
        <span className="pointer-events-none absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-accent px-0.5 text-[0.5625rem] font-semibold text-accent-ink">
          {badge}
        </span>
      ) : null}
    </span>
  )
}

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
  const abort = useGitAction(scope, 'abort')
  const proceed = useGitAction<void, GitActionDto>(scope, 'continue')
  const operation = repo.operation
  if (!operation) return null

  const conflicts = repo.conflicted.length
  const busy = abort.isPending || proceed.isPending
  const onError = (error: unknown) => notify(failureNotice(error, t('git.action.failed')))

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
          {conflicts === 0
            ? t('git.operation.resolved')
            : conflicts > 1
              ? t('git.operation.conflictsMany', { count: conflicts })
              : t('git.operation.conflictsOne', { count: conflicts })}
        </span>
      </span>
      <span className="flex items-center gap-1">
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => abort.mutate(undefined, { onError })}
        >
          {t('git.operation.abort')}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy || conflicts > 0}
          onClick={() =>
            proceed.mutate(undefined, {
              onSuccess: (result) =>
                notify(
                  result.conflicts
                    ? { tone: 'critical', text: t('git.notice.conflicts') }
                    : { tone: 'positive', text: result.summary ?? t('git.notice.done') },
                ),
              onError,
            })
          }
        >
          {operation === 'merge' ? t('git.operation.commitMerge') : t('git.operation.continue')}
        </Button>
      </span>
    </div>
  )
}
