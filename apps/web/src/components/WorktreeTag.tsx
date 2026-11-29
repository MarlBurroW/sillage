import { worktreeDisplayState, type WorktreeDisplayState, type WorktreeStatusDto } from '@sillage/protocol'
import { Check, CircleHelp, FileCheck, GitPullRequestArrow, Pencil, SquareDashed, TriangleAlert } from 'lucide-react'
import { useTranslate } from '../lib/i18n'
import { cx } from './ui'

/**
 * Worktree-state colors shared by sidebar and worktree overview so identical states have identical
 * hues. Callers pass `worktreeDisplayState`, never the raw `state`: an untouched tree is not merged work.
 */
export const WORKTREE_STATE_COLOR: Record<WorktreeDisplayState, string> = {
  missing: 'bg-critical',
  dirty: 'bg-caution',
  unmerged: 'bg-accent',
  leftovers: 'bg-positive',
  merged: 'bg-positive',
  untouched: 'bg-ink-faint',
}

export const WORKTREE_STATE_TONE: Record<WorktreeDisplayState, 'critical' | 'caution' | 'accent' | 'positive' | 'neutral'> = {
  missing: 'critical',
  dirty: 'caution',
  unmerged: 'accent',
  leftovers: 'positive',
  merged: 'positive',
  untouched: 'neutral',
}

export type WorktreePreviewState = WorktreeDisplayState | 'unknown'
export const WORKTREE_STATE_TEXT: Record<WorktreePreviewState, string> = {
  missing: 'text-critical', dirty: 'text-caution', unmerged: 'text-accent',
  leftovers: 'text-positive', merged: 'text-positive', untouched: 'text-ink-faint', unknown: 'text-ink-faint',
}
const STATE_ICONS = { missing: TriangleAlert, dirty: Pencil, unmerged: GitPullRequestArrow, leftovers: FileCheck, merged: Check, untouched: SquareDashed, unknown: CircleHelp }

/** The row and its explanation share the same glyph, including unavailable Git state. */
export function WorktreeStateIcon({ state, size = 15 }: { state: WorktreePreviewState; size?: number }) {
  const Icon = STATE_ICONS[state]
  return <Icon size={size} aria-hidden className={cx('shrink-0', WORKTREE_STATE_TEXT[state])} />
}

/**
 * Solid square with sharp corners distinguishes tree state from circular current-activity signals.
 * Outlines mark trees that are not plain results: leftovers keep the merged hue (delivered, yet not
 * empty), untouched trees stay grey (nothing done there yet).
 */
export function WorktreeStateMark({ state, className }: { state: WorktreeDisplayState; className?: string }) {
  const outline = state === 'leftovers' ? 'border border-positive' : state === 'untouched' ? 'border border-ink-faint' : null
  return <span aria-hidden className={cx('size-1.5 shrink-0', outline ?? WORKTREE_STATE_COLOR[state], className)} />
}

/**
 * A tree as the session preview shows it: the session list's icon and label in the state color,
 * then the branch. For places that list several trees or must stay readable without hover.
 */
export function WorktreeStateLine({ tree, className }: { tree: WorktreeStatusDto; className?: string }) {
  const t = useTranslate()
  const shown = worktreeDisplayState(tree)
  return (
    <span className={cx('flex min-w-0 items-center gap-2', className)}>
      <span className={cx('flex shrink-0 items-center gap-1.5 font-medium', WORKTREE_STATE_TEXT[shown])}>
        <WorktreeStateIcon state={shown} size={13} />
        {t(`worktrees.state.${shown}`)}
      </span>
      <code className="min-w-0 truncate font-mono text-ink-faint" title={tree.path}>{tree.branch || tree.name}</code>
    </span>
  )
}
