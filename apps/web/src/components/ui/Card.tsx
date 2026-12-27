import type { ReactNode } from 'react'
import { usePhoneLayout } from '../../lib/viewport'
import { cx } from './cx'
import { InfoHint } from './InfoHint'

interface CardProps {
  children: ReactNode
  className?: string
}

/**
 * A block of the page. On a phone its header stands above it, as over any list (styles/phone-pages.css);
 * with `list` it is that list's block itself, its heading being the caller's.
 */
export function Card({ children, className, list = false }: CardProps & { list?: boolean }) {
  const phone = usePhoneLayout()
  return (
    <div className={cx(phone ? list ? 'list-group' : 'card' : 'surface rounded-lg border border-line shadow-card', className)}>
      {children}
    </div>
  )
}

interface CardHeaderProps {
  title: string
  description?: string
  icon?: ReactNode
  actions?: ReactNode
  /** Shown beside the title, typically an `InfoHint` standing in for a description. */
  hint?: ReactNode
}

export function CardHeader({ title, description, icon, actions, hint }: CardHeaderProps) {
  if (usePhoneLayout()) return (
    <div className="card-head list-heading">
      <h2 className="min-w-0 truncate">{title}</h2>
      {description ? <InfoHint label={title}>{description}</InfoHint> : null}
      {hint}
      {actions ? <div className="ml-auto shrink-0">{actions}</div> : null}
    </div>
  )
  return (
    <div className="flex items-start gap-3 border-b border-line px-5 py-4">
      {icon ? (
        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-accent-wash text-accent">
          {icon}
        </span>
      ) : null}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1">
          <h2 className="text-[0.9375rem] leading-tight font-semibold text-ink">{title}</h2>
          {hint}
        </div>
        {description ? <p className="mt-1 text-sm text-ink-faint">{description}</p> : null}
      </div>
      {actions ? <div className="shrink-0">{actions}</div> : null}
    </div>
  )
}

export function CardBody({ children, className }: CardProps) {
  const phone = usePhoneLayout()
  return <div className={cx(phone ? 'card-body' : 'px-5 py-4', className)}>{children}</div>
}
