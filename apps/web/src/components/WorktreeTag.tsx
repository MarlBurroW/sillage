import { worktreeDisplayState, type WorktreeDisplayState, type WorktreeStatusDto } from '@sillage/protocol'
import { Check, CircleHelp, CloudUpload, FileCheck, GitBranch, Pencil, SquareDashed, TriangleAlert, type LucideIcon } from 'lucide-react'
import { useTranslate } from '../lib/i18n'
import { cx } from './ui'

export type WorktreePreviewState = WorktreeDisplayState | 'unknown'

/**
 * The one source for how a state looks, so identical states read the same everywhere. Callers pass
 * `worktreeDisplayState`, never the raw `state`: an untouched tree is not merged work. Hues are
 * fixed: a state in the theme's accent would turn violet (a merge, on GitHub) or green (merged,
 * here) with the reader's theme. Pull-request glyphs are for actual pull requests.
 */
export const WORKTREE_STATE_TEXT: Record<WorktreePreviewState, string> = {
  missing: 'text-critical', dirty: 'text-caution', unmerged: 'text-branch', leftovers: 'text-positive',
  unpushed: 'text-positive', merged: 'text-positive', untouched: 'text-ink-faint', unknown: 'text-ink-faint',
}
const STATE_ICONS: Record<WorktreePreviewState, LucideIcon> = {
  missing: TriangleAlert, dirty: Pencil, unmerged: GitBranch, leftovers: FileCheck,
  unpushed: CloudUpload, merged: Check, untouched: SquareDashed, unknown: CircleHelp,
}

/** The row and its explanation share the same glyph, including unavailable Git state. */
export function WorktreeStateIcon({ state, size = 15 }: { state: WorktreePreviewState; size?: number }) {
  const Icon = STATE_ICONS[state]
  return <Icon size={size} aria-hidden className={cx('shrink-0', WORKTREE_STATE_TEXT[state])} />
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
