import * as RadixPopover from '@radix-ui/react-popover'
import { useRef, type ReactElement, type ReactNode, type RefObject } from 'react'
import { useExit } from '../../lib/overlay-exit'
import { useOverlayHistory } from '../../lib/overlay-history'
import { screenPadding } from '../../lib/screen-padding'
import { cx } from './cx'
import { emptiesSearch } from './PageStrip'

interface PopoverProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Left out with `place`, when what opens it stands elsewhere. */
  trigger?: ReactNode
  children: ReactNode
  /** Panel name when no persistent heading is visible. */
  label: string
  side?: 'top' | 'bottom' | 'left' | 'right'
  align?: 'start' | 'end'
  /**
   * Place the panel against a wider element holding the trigger, when the trigger itself may move:
   * given the wired trigger, returns that element.
   */
  frame?: (trigger: ReactElement) => ReactElement
  /** Or against a place read as it opens, where no element of the page has its box. */
  place?: RefObject<{ getBoundingClientRect: () => DOMRect }>
  onEscapeKeyDown?: (event: KeyboardEvent) => void
  /** Intercept Radix opening focus: a field focused on touch would raise the keyboard unasked. */
  onOpenAutoFocus?: (event: Event) => void
  /** Intercept Radix focus return to send it somewhere besides the trigger. */
  onCloseAutoFocus?: (event: Event) => void
  className?: string
}

/**
 * Free-content anchored panel, distinct from Menu whose menuitem-only roving tabindex excludes
 * ordinary buttons and treats Tab as closure. Navigable panels require a shell without menu
 * semantics.
 */
export function Popover({
  open,
  onOpenChange,
  trigger,
  children,
  label,
  side = 'top',
  align = 'start',
  frame,
  place,
  onEscapeKeyDown,
  onOpenAutoFocus,
  onCloseAutoFocus,
  className,
}: PopoverProps) {
  const wired = trigger ? <RadixPopover.Trigger asChild>{trigger}</RadixPopover.Trigger> : null
  useOverlayHistory(open, () => onOpenChange(false), { mark: false })
  return (
    <RadixPopover.Root open={open} onOpenChange={onOpenChange}>
      {place ? <RadixPopover.Anchor virtualRef={place} /> : null}
      {frame && wired ? <RadixPopover.Anchor asChild>{frame(wired)}</RadixPopover.Anchor> : wired}
      <RadixPopover.Portal>
        <RadixPopover.Content
          side={side}
          align={align}
          sideOffset={8}
          collisionPadding={screenPadding(12)}
          aria-label={label}
          onEscapeKeyDown={(event) => {
            onEscapeKeyDown?.(event)
            if (emptiesSearch(event)) event.preventDefault()
          }}
          onOpenAutoFocus={onOpenAutoFocus ?? toField}
          onCloseAutoFocus={onCloseAutoFocus}
          data-pictured=""
          className={cx(
            'sg-pop z-50 flex flex-col overflow-hidden outline-none',
            'surface rounded-xl border border-line shadow-pop roomy:rounded-lg roomy:border-line-strong roomy:shadow-(--sg-shadow-lg)',
            className,
          )}
          // Bound height by actual above-trigger space measured by Radix; constants overflow short windows.
          style={{ maxHeight: 'var(--radix-popover-content-available-height)' }}
        >
          <Exit />
          {children}
        </RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  )
}

/** A panel one types in is ready for it, whatever keys stand before the field; not on touch, where the keyboard would cover it. */
function toField(event: Event) {
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return
  const field = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('input:not([type=checkbox], [type=radio], [type=range], [type=file], [type=color], [type=hidden]), textarea')]
    .find((node) => !node.matches(':disabled') && node.checkVisibility())
  if (!field) return
  event.preventDefault()
  field.focus({ preventScroll: true })
}

/** The head of a panel beside its key: its name with an `InfoHint` when it needs one, 44 px high, and its own keys. */
export function PopoverHead({ title, hint, children }: { title: string; hint?: ReactNode; children?: ReactNode }) {
  return <header className="desk-pop-head"><h2>{title}</h2>{hint}{children ? <span className="ml-auto flex items-center gap-1">{children}</span> : null}</header>
}

/**
 * Fades the panel out as it goes. A picture of it does (lib/overlay-exit.ts), box and all: Radix
 * would otherwise keep the panel, and focus with it, until the end of the animation.
 */
function Exit() {
  const mark = useRef<HTMLSpanElement>(null)
  useExit(() => [mark.current?.closest<HTMLElement>('[data-radix-popper-content-wrapper]') ?? null])
  return <span ref={mark} hidden />
}
