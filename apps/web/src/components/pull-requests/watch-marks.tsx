import { CircleCheck, CircleDashed, CirclePause, CircleX, Clock, GitMerge, GitPullRequest, GitPullRequestClosed } from 'lucide-react'
import type { PullRequestWatchDto as Watch } from '@sillage/protocol'
import { translate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { cx } from '../ui'

/* A follow-up in one word and one glyph, on every screen that shows one. */

const CHECK_MARKS = { failure: CircleX, success: CircleCheck, pending: Clock, none: CircleDashed, unknown: CircleDashed }

export function watchStatus(watch: Watch) {
  return watch.merge ? translate(`pr.merge.${watch.merge}`) : translate(`pr.state.${watch.state}`)
}

export function checkStatus(watch: Watch) {
  return watch.checks === 'none' || watch.checks === 'unknown'
    ? translate(`pr.checks.${watch.checks}`) : translate(`worktrees.pr.checks.${watch.checks}`)
}

export function WatchIcon({ watch, size = 15 }: { watch?: Watch; size?: number }) {
  const Icon = !watch ? GitPullRequest : watch.state === 'paused' ? CirclePause : watch.state === 'merged' ? GitMerge
    : watch.state === 'closed' || watch.state === 'stopped' ? GitPullRequestClosed : GitPullRequest
  return <Icon size={size} className={cx('shrink-0', watch?.issue || watch?.state === 'paused' ? 'text-caution'
    : watch?.state === 'active' ? 'text-accent' : 'text-ink-faint')} />
}

export function WatchChecks({ watch, compact }: { watch: Watch; compact?: boolean }) {
  const phone = usePhoneLayout()
  const Icon = CHECK_MARKS[watch.checks]
  const label = checkStatus(watch)
  return <span className="inline-flex items-center gap-1 text-xs text-ink-soft" title={label}>
    <Icon size={phone ? 13 : 12} className={cx('shrink-0', watch.checks === 'failure' && 'text-critical', watch.checks === 'success' && 'text-positive')} />
    <span className={compact ? 'sr-only' : undefined}>{label}</span>
  </span>
}

/** The state of its checks, as a glyph beside its words. */
export function WatchMark({ watch }: { watch: Watch }) {
  const Icon = CHECK_MARKS[watch.checks]
  return <Icon size={14} aria-hidden className={cx('shrink-0', watch.checks === 'failure' ? 'text-critical' : watch.checks === 'success' ? 'text-positive' : 'text-ink-faint')} />
}
