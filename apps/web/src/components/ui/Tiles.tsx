import type { ReactNode } from 'react'
import { Pressable, type PressableProps } from './Pressable'
import { cx } from './cx'
import { CountDot } from './feedback'

/** Tools at a glance, four to a line on a phone: the top of the « Session » sheet. */
export function TileGrid({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx('tile-grid', className)}>{children}</div>
}

/** One tool: its icon over its name, in a word or two. */
export function Tile({ icon, label, count = 0, mark, active = false, className, ...props }: PressableProps & {
  icon: ReactNode
  label: string
  /** What waits there. */
  count?: number
  /** A state of its own in place of the count: a dot, a figure. */
  mark?: ReactNode
  /** A mode that is on. */
  active?: boolean
}) {
  return (
    <Pressable {...props} data-active={active ? '' : undefined} aria-pressed={props.onClick && active ? true : undefined} className={cx('tile', className)}>
      {icon}
      {label}
      {count > 0 ? <CountDot count={count} className="top-1.5 left-[calc(50%+6px)]" /> : null}
      {mark ? <span aria-hidden className="absolute top-2 left-[calc(50%+10px)]">{mark}</span> : null}
    </Pressable>
  )
}
