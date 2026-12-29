import { useEffect, useRef, useState } from 'react'
import type { ActivityCounts } from '../../lib/activity'
import type { translate } from '../../lib/i18n'
import { layoutChanging } from '../../lib/viewport'

/** "2 awaiting · 1 running", or nothing when the entry is quiet. `phone`: in the words its sheet has, which do not know the singular. */
export function countsLabel(counts: ActivityCounts, t: typeof translate, phone = false): string {
  return [
    counts.awaiting > 0 ? t('shell.overview.awaitingCount', { count: counts.awaiting }) : null,
    counts.running > 0 ? t('shell.overview.runningCount', { count: counts.running }) : null,
    counts.unread > 0 ? t(counts.unread === 1 && !phone ? 'shell.overview.unreadCount.one' : 'shell.overview.unreadCount', { count: counts.unread }) : null,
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
  label,
  placeholder,
  className,
}: {
  value: string
  onCommit: (next: string) => void
  onCancel: () => void
  /** What is being named, where nothing beside the field says so. */
  label?: string
  placeholder?: string
  className: string
}) {
  const [draft, setDraft] = useState(value)
  // The list goes as the window crosses a phone's width, and the field with it: what was typed is kept, as when one clicks elsewhere.
  const leave = useRef(() => {})
  leave.current = () => onCommit(draft)
  useEffect(() => {
    // Asked first: that call is what starts to watch the layout.
    layoutChanging()
    return () => { if (layoutChanging()) leave.current() }
  }, [])

  return (
    <input
      autoFocus
      aria-label={label}
      placeholder={placeholder}
      onFocus={(event) => event.currentTarget.select()}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => onCommit(draft)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') onCommit(draft)
        else if (event.key === 'Escape') onCancel()
        else return
        // The key is the field's: a session open over the wall stays open, and the line that takes the focus back is not pressed.
        event.preventDefault()
      }}
      className={className}
    />
  )
}
