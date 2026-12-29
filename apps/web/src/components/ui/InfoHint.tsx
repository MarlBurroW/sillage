import * as RadixPopover from '@radix-ui/react-popover'
import { Info } from 'lucide-react'
import { useState, type ReactElement, type ReactNode } from 'react'
import { useMediaQuery } from '../../lib/viewport'
import { Popover } from './Popover'
import { Tooltip, tipClass } from './Tooltip'

/** Pointers that hover: tooltips show there, never on touch screens. */
export function useFinePointer(): boolean {
  return useMediaQuery('(hover: hover) and (pointer: fine)')
}

/**
 * Details behind any focusable trigger: a tooltip where pointers hover, a panel opened by a tap on
 * touch screens, where tooltips never show. For what a row hides to stay compact.
 */
export function Hint({ label, content, children }: { label: string; content: ReactNode; children: ReactElement }) {
  const fine = useFinePointer()
  const [open, setOpen] = useState(false)
  if (fine) return <Tooltip label={content}>{children}</Tooltip>
  return (
    <Popover open={open} onOpenChange={setOpen} label={label} trigger={children} side="bottom">
      <div className="max-w-[min(22rem,calc(100vw-2rem))] px-3 py-2 text-xs leading-relaxed text-ink roomy:leading-4">{content}</div>
    </Popover>
  )
}

/**
 * An explanation behind an info icon. The pointer shows it, a click keeps it open to be read or
 * copied, a tap opens it; a click elsewhere or `Escape` closes it. `glyph`: another mark than the
 * « i », a warning that says why.
 */
export function InfoHint({ label, children, size = 14, glyph = <Info size={size} /> }: { label: string; children: ReactNode; size?: number; glyph?: ReactNode }) {
  const fine = useFinePointer()
  const [kept, setKept] = useState(false)
  const icon = (
    <button type="button" aria-label={label} data-info="" className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-ink-faint hover:text-ink focus-visible:outline-2 focus-visible:outline-accent roomy:rounded-sm roomy:hover:bg-surface-high pointer-coarse:size-9">
      {glyph}
    </button>
  )
  if (!fine) return <Hint label={label} content={children}>{icon}</Hint>
  return (
    // The same bubble at the same place: from the one shown by the pointer to the one kept, nothing moves.
    <RadixPopover.Root open={kept} onOpenChange={setKept}>
      <Tooltip label={children} disabled={kept}><RadixPopover.Trigger asChild>{icon}</RadixPopover.Trigger></Tooltip>
      <RadixPopover.Portal>
        <RadixPopover.Content side="top" sideOffset={6} collisionPadding={8} aria-label={label} data-selectable="" className={tipClass}
          // The key keeps the focus: the text has nothing to press.
          onOpenAutoFocus={(event) => event.preventDefault()}>
          {children}
        </RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  )
}
