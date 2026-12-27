import { useState } from 'react'
import type { ActivityCounts } from '../../lib/activity'
import type { translate } from '../../lib/i18n'

/** "2 awaiting · 1 running", or nothing when the entry is quiet. */
export function countsLabel(counts: ActivityCounts, t: typeof translate): string {
  return [
    counts.awaiting > 0 ? t('shell.overview.awaitingCount', { count: counts.awaiting }) : null,
    counts.running > 0 ? t('shell.overview.runningCount', { count: counts.running }) : null,
    counts.unread > 0 ? t('shell.overview.unreadCount', { count: counts.unread }) : null,
  ].filter(Boolean).join(' · ')
}

/**
 * Rename field opened by double-clicking the name. Select text on opening because users usually
 * replace a CLI-suggested name; an end-position cursor forced manual deletion.
 */
export function RenameInput({
  value,
  onCommit,
  onCancel,
  className,
}: {
  value: string
  onCommit: (next: string) => void
  onCancel: () => void
  className: string
}) {
  const [draft, setDraft] = useState(value)

  return (
    <input
      autoFocus
      onFocus={(event) => event.currentTarget.select()}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => onCommit(draft)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') onCommit(draft)
        if (event.key === 'Escape') onCancel()
      }}
      className={className}
    />
  )
}
