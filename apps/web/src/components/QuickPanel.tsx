import { ArrowRight } from 'lucide-react'
import { cloneElement, useState, type ReactElement, type ReactNode, type RefObject } from 'react'
import { useNavigate } from 'react-router-dom'
import { giveFocus } from '../lib/focus-ring'
import { usePhoneLayout } from '../lib/viewport'
import { Button, Popover, PopoverHead } from './ui'
import * as Sheet from './ui/Sheet'

/**
 * Part of a settings page within reach of what it changes, and a way to the rest of it. Controls
 * only: what is behind shows their effect, and what needs explaining or a preview of its own stays
 * on the page.
 *
 * Beside its trigger where there is room. On a phone it would cover everything, so it opens as a
 * sheet over the lower half, what it changes still visible above.
 */
export function QuickPanel({ trigger, title, wide, side, className, more, open: shown, onOpenChange, opener, children }: {
  trigger: ReactElement<{ onClick?: () => void }>
  title: string
  wide: boolean
  side: 'right' | 'bottom'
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
  /** What opened it from elsewhere, and has the focus back. */
  opener?: RefObject<HTMLElement | null>
  children: ReactNode
}) {
  const navigate = useNavigate()
  const [ownOpen, setOwnOpen] = useState(false)
  const open = shown ?? ownOpen
  const setOpen = onOpenChange ?? setOwnOpen
  const phone = usePhoneLayout()
  const leave = () => { setOpen(false); navigate(more.to) }

  const panel = phone ? (
    <>
      {children}
      <footer className="sg-sheet-end shrink-0 border-t border-line p-1.5 [--sheet-end:0.375rem]">
        <button type="button" onClick={leave}
          className="flex min-h-9 w-full items-center gap-2 rounded-md px-2.5 text-sm text-ink-soft hover:bg-surface-high hover:text-ink focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:min-h-11">
          {more.label}
          {more.hint ? <span className="min-w-0 truncate text-xs text-ink-faint">{more.hint}</span> : null}
          <ArrowRight size={15} className="ml-auto shrink-0" />
        </button>
      </footer>
    </>
  ) : (
    <>
      <PopoverHead title={title} />
      {children}
      <footer className="flex shrink-0 border-t border-line px-3 py-2.5">
        <Button variant="secondary" size="sm" className="min-w-0 flex-1" onClick={leave}>
          <span className="truncate">{more.label}{more.hint ? <span className="font-normal text-ink-faint"> · {more.hint}</span> : null}</span>
          <ArrowRight size={14} className="shrink-0" />
        </Button>
      </footer>
    </>
  )

  if (wide) {
    return (
      <Popover open={open} onOpenChange={setOpen} trigger={trigger} label={title} side={side} align="end" className={className}
        onCloseAutoFocus={opener ? (event) => {
          event.preventDefault()
          if (document.activeElement === document.body) giveFocus(opener.current)
        } : undefined}>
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
