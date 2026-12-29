import type { ReactNode } from 'react'
import type { CountValue } from '../../lib/awaited-count'
import { usePhoneLayout } from '../../lib/viewport'
import { Count } from './Count'
import { CutText } from './CutText'
import { TooltipButton } from './Tooltip'
import { cx } from './cx'

interface Segment<T extends string> {
  value: T
  /** Accessible name, shown as a tooltip when the segment is an icon. */
  label: string
  icon?: ReactNode
  /** Visible text, the name when there is no icon; an icon alone is enough when the choices are a familiar set. */
  text?: string
  /** After the text: how many it holds. */
  count?: CountValue
}

/**
 * One choice among a few, all visible: a view mode, a size. A radio group, so arrows move the
 * choice like any other. Prefer Select past five options.
 */
export function Segmented<T extends string>({ label, value, onChange, options, fill = false, wrap = false, tabs = false, low = false, className }: {
  label: string
  value: T
  onChange: (value: T) => void
  options: Segment<T>[]
  /** Take the full width, segments sharing it equally: for a narrow panel rather than a toolbar. */
  fill?: boolean
  /** Go to another line where room runs out, a name too long for one cut: for the agents, whose number and names an administrator decides. */
  wrap?: boolean
  /** The segments show parts of the panel under them rather than set something: tabs, to a screen reader. */
  tabs?: boolean
  /** 28 px high on larger screens, for a strip, a panel or the head of a group; 36 in forms. */
  low?: boolean
  className?: string
}) {
  const phone = usePhoneLayout()
  // A value none of them has still leaves one for the Tab key.
  const reached = options.some((option) => option.value === value) ? value : options[0]?.value
  return (
    <div
      role={tabs ? 'tablist' : 'radiogroup'}
      aria-label={label}
      data-low={low ? '' : undefined}
      className={!phone ? cx('desk-seg', fill && 'flex! w-full', wrap && 'h-auto! max-w-full flex-wrap', className) : cx(fill ? 'flex w-full' : 'inline-flex shrink-0', wrap && 'max-w-full flex-wrap', 'items-center gap-0.5 rounded-md border border-line bg-sunken p-0.5', className)}
      onKeyDown={(event) => {
        const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
        if (!step) return
        event.preventDefault()
        // From the one that has the focus: the choice may take a moment to come back, and the key repeats.
        const on = (event.target as HTMLElement).closest<HTMLElement>('[data-segment]')?.dataset.segment ?? value
        const index = options.findIndex((option) => option.value === on)
        const next = options[(index + step + options.length) % options.length]
        if (!next) return
        onChange(next.value)
        ;(event.currentTarget.querySelector(`[data-segment="${next.value}"]`) as HTMLElement | null)?.focus()
      }}
    >
      {options.map((option) => {
        const text = option.text ?? (option.icon ? undefined : option.label)
        return <TooltipButton
          key={option.value}
          type="button"
          role={tabs ? 'tab' : 'radio'}
          data-segment={option.value}
          aria-checked={tabs ? undefined : value === option.value}
          aria-selected={tabs ? value === option.value : undefined}
          aria-label={option.label}
          // The visible text already says it: a tooltip would repeat the button.
          tooltipDisabled={text ? true : undefined}
          tabIndex={option.value === reached ? 0 : -1}
          onClick={() => onChange(option.value)}
          className={!phone ? cx('desk-seg-item', fill && 'flex-1', wrap && 'max-w-full') : cx(
            'inline-flex h-10 min-w-10 items-center justify-center gap-1.5 rounded px-2 text-xs font-medium transition-colors md:h-7 md:min-w-7 pointer-coarse:h-10 pointer-coarse:min-w-10',
            fill && 'flex-1',
            wrap && 'max-w-full',
            value === option.value ? 'surface text-ink shadow-card' : 'text-ink-faint hover:text-ink',
          )}
        >
          {option.icon}
          {text ? wrap ? <CutText text={text} /> : <span>{text}</span> : null}
          {option.count === undefined ? null : <Count>{option.count}</Count>}
        </TooltipButton>
      })}
    </div>
  )
}
