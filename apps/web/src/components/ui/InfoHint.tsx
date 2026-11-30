import { Info } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useMediaQuery } from '../../lib/viewport'
import { Popover } from './Popover'
import { Tooltip } from './Tooltip'

/** Pointers that hover: tooltips show there, never on touch screens. */
export function useFinePointer(): boolean {
  return useMediaQuery('(hover: hover) and (pointer: fine)')
}

/**
 * An explanation behind an info icon: a tooltip where pointers hover, a panel opened by a tap on
 * touch screens, where tooltips never show.
 */
export function InfoHint({ label, children, size = 14 }: { label: string; children: ReactNode; size?: number }) {
  const fine = useFinePointer()
  const [open, setOpen] = useState(false)
  const trigger = (
    <button type="button" aria-label={label} className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-ink-faint hover:text-ink focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:size-9">
      <Info size={size} />
    </button>
  )
  if (fine) return <Tooltip label={children}>{trigger}</Tooltip>
  return (
    <Popover open={open} onOpenChange={setOpen} label={label} trigger={trigger} side="bottom">
      <div className="max-w-[min(22rem,calc(100vw-2rem))] px-3 py-2 text-xs leading-relaxed text-ink">{children}</div>
    </Popover>
  )
}
