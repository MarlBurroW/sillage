import { ArrowLeft, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { opensHere } from '../lib/activity'
import { isBehind } from '../lib/trail'
import { cx } from './ui'
import { Tooltip } from './ui/Tooltip'

/**
 * The way back to the page this one belongs to. It goes back where that page is right behind,
 * finding it as it was left; opened from elsewhere, it takes this page's place. Either way the
 * system's own Back never leads into the page one has just left.
 */
export function BackLink({ to, label, className, icon: Icon = ArrowLeft, children }: {
  to: string
  label: string
  className?: string
  icon?: LucideIcon
  /** Beside the arrow, for a link in the page rather than in its bar. */
  children?: ReactNode
}) {
  const navigate = useNavigate()
  const link = (
    <Link
      to={to}
      replace
      onClick={(event) => {
        if (!opensHere(event) || !isBehind(to)) return
        event.preventDefault()
        void navigate(-1)
      }}
      aria-label={children ? undefined : label}
      className={cx(children
        ? 'hit flex items-center gap-1 self-start text-sm text-ink-faint hover:text-ink'
        : 'hit grid size-9 shrink-0 place-items-center rounded-md text-ink-faint transition-colors hover:bg-surface-high hover:text-ink', className)}
    >
      <Icon size={children ? 14 : 18} />
      {children}
    </Link>
  )
  return children ? link : <Tooltip label={label} side="bottom">{link}</Tooltip>
}
