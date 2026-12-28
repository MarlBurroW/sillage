import type { ReactNode } from 'react'

/** A few words on what something is, beside its name: a kind, a state. A count is a `Count`. */
export function Tag({ tone, icon, secondary = false, children }: {
  tone?: 'accent' | 'positive' | 'caution' | 'critical'
  /** Drawn at 12 px. */
  icon?: ReactNode
  /** Leaves before the name is cut, where the line gets narrow. */
  secondary?: boolean
  children: ReactNode
}) {
  return <span className="desk-tag" data-tone={tone} data-secondary={secondary ? '' : undefined}>{icon}{children}</span>
}
