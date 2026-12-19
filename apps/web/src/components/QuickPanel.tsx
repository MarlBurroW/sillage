import * as Dialog from '@radix-ui/react-dialog'
import { ArrowRight, X } from 'lucide-react'
import { cloneElement, useState, type ReactElement, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslate } from '../lib/i18n'
import { IconButton, Popover } from './ui'

/**
 * Part of a settings page within reach of what it changes, and a way to the rest of it. Controls
 * only: what is behind shows their effect, and what needs explaining or a preview of its own stays
 * on the page.
 *
 * Beside its trigger where there is room. On a phone it would cover everything, so it opens as a
 * sheet over the lower half, what it changes still visible above.
 */
export function QuickPanel({ trigger, title, wide, side, align = 'end', className, onOpen, more, open: shown, onOpenChange, children }: {
  trigger: ReactElement<{ onClick?: () => void }>
  title: string
  wide: boolean
  side: 'right' | 'bottom'
  align?: 'start' | 'end'
  /** Width beside the trigger. */
  className: string
  /** Before the sheet of a phone opens. */
  onOpen?: () => void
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
  const t = useTranslate()
  const navigate = useNavigate()
  const [ownOpen, setOwnOpen] = useState(false)
  const open = shown ?? ownOpen
  const setOpen = onOpenChange ?? setOwnOpen

  const panel = (
    <>
      {children}
      <footer className="shrink-0 border-t border-line p-1.5 pb-[max(0.375rem,var(--sg-safe-bottom))]">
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
      {cloneElement(trigger, { onClick: () => { onOpen?.(); setOpen(true) } })}
      {/* Not modal: what is behind stays live, and scrolling it must not close the sheet. */}
      <Dialog.Root open={open} onOpenChange={setOpen} modal={false}>
        <Dialog.Portal>
          <Dialog.Content aria-describedby={undefined} onInteractOutside={(event) => event.preventDefault()}
            className="surface fixed inset-x-0 bottom-0 z-50 flex max-h-[60dvh] flex-col rounded-t-xl border-t border-line shadow-pop">
            <header className="flex shrink-0 items-center gap-2 border-b border-line py-1 pr-1 pl-4">
              <Dialog.Title className="flex-1 text-sm font-semibold">{title}</Dialog.Title>
              <Dialog.Close asChild><IconButton label={t('common.close')}><X size={18} /></IconButton></Dialog.Close>
            </header>
            {panel}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  )
}
