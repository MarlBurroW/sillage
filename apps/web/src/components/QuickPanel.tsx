import { ArrowRight } from 'lucide-react'
import { cloneElement, useState, type ReactElement, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Popover } from './ui'
import * as Sheet from './ui/Sheet'

/**
 * Part of a settings page within reach of what it changes, and a way to the rest of it. Controls
 * only: what is behind shows their effect, and what needs explaining or a preview of its own stays
 * on the page.
 *
 * Beside its trigger where there is room. On a phone it would cover everything, so it opens as a
 * sheet over the lower half, what it changes still visible above.
 */
export function QuickPanel({ trigger, title, wide, side, align = 'end', className, more, open: shown, onOpenChange, children }: {
  trigger: ReactElement<{ onClick?: () => void }>
  title: string
  wide: boolean
  side: 'right' | 'bottom'
  align?: 'start' | 'end'
  /** Width beside the trigger. */
  className: string
  /** The whole page. */
  more: { label: string; hint?: string; to: string }
  /**
   * Opened from elsewhere, such as the rail's « More » menu: the trigger then only marks where the
   * panel stands beside the page.
   */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  children: ReactNode
}) {
  const navigate = useNavigate()
  const [ownOpen, setOwnOpen] = useState(false)
  const open = shown ?? ownOpen
  const setOpen = onOpenChange ?? setOwnOpen

  const panel = (
    <>
      {children}
      <footer className="sg-sheet-end shrink-0 border-t border-line p-1.5 [--sheet-end:0.375rem]">
        <button type="button" onClick={() => { setOpen(false); navigate(more.to) }}
          className="flex min-h-9 w-full items-center gap-2 rounded-md px-2.5 text-sm text-ink-soft hover:bg-surface-high hover:text-ink focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:min-h-11">
          {more.label}
          {more.hint ? <span className="min-w-0 truncate text-xs text-ink-faint">{more.hint}</span> : null}
          <ArrowRight size={15} className="ml-auto shrink-0" />
        </button>
      </footer>
    </>
  )

  if (wide) {
    return (
      <Popover open={open} onOpenChange={setOpen} trigger={trigger} label={title} side={side} align={align} className={className}>
        {panel}
      </Popover>
    )
  }
  return (
    <>
      {cloneElement(trigger, { onClick: () => setOpen(true) })}
      {/* Not modal: what is behind stays live, and scrolling it must not close the sheet. */}
      <Sheet.Root open={open} onOpenChange={setOpen} modal={false}>
        <Sheet.Content style={{ maxHeight: '60dvh' }} onInteractOutside={(event) => event.preventDefault()}>
          <Sheet.Header title={title} />
          {panel}
        </Sheet.Content>
      </Sheet.Root>
    </>
  )
}
