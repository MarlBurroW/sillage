import { Info } from 'lucide-react'
import { useState, type ReactElement, type ReactNode } from 'react'
import { useMediaQuery } from '../../lib/viewport'
import { Popover } from './Popover'
import { Tooltip } from './Tooltip'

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
      <div className="max-w-[min(22rem,calc(100vw-2rem))] px-3 py-2 text-xs leading-relaxed text-ink">{content}</div>
    </Popover>
  )
}

/** An explanation behind an info icon. */
export function InfoHint({ label, children, size = 14 }: { label: string; children: ReactNode; size?: number }) {
  return (
    <Hint label={label} content={children}>
      <button type="button" aria-label={label} data-info="" className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-ink-faint hover:text-ink focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:size-9">
        <Info size={size} />
      </button>
    </Hint>
  )
}
