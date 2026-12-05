import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { openDecision } from '../../lib/decisions'
import type { NotificationTarget } from './describe'

/**
 * A notification's main control: a real link for a page, so it opens in a new tab like any link,
 * and a button for the decision dialog, which opens over the current page.
 */
export function NotificationTargetLink({ target, className, onOpen, children }: {
  target: NotificationTarget
  className?: string
  /** Runs on activation, before the target opens. */
  onOpen?: () => void
  children: ReactNode
}) {
  if ('decisionId' in target) {
    return (
      <button type="button" className={className} onClick={() => { onOpen?.(); openDecision(target.decisionId) }}>
        {children}
      </button>
    )
  }
  return <Link to={target.to} className={className} onClick={onOpen}>{children}</Link>
}
