import { useState, type ReactNode } from 'react'
import { Tooltip } from './Tooltip'
import { cx } from './cx'

/** Text on one line, cut where room runs out: only then does a tooltip give it whole. */
export function CutText({ text, children = text, className }: {
  text: string
  /** What draws the text, when it is more than the text alone. */
  children?: ReactNode
  className?: string
}) {
  const [cut, setCut] = useState(false)
  return (
    <Tooltip label={text} disabled={!cut}>
      <span className={cx('truncate', className)} onPointerEnter={({ currentTarget }) => setCut(currentTarget.scrollWidth > currentTarget.clientWidth)}>{children}</span>
    </Tooltip>
  )
}
