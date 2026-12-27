import * as RadixTooltip from '@radix-ui/react-tooltip'
import { cloneElement, createContext, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentPropsWithRef, type FocusEvent, type ReactElement, type ReactNode } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { getHeldName, subscribeHeldName, type HeldName } from '../../lib/long-press'
import { useMediaQuery } from '../../lib/viewport'
import { cx } from './cx'

const TooltipEnabled = createContext(true)

export function TooltipProvider({ children, delayDuration = 400 }: { children: ReactNode; delayDuration?: number }) {
  // Automatic panel focus must not leave sticky touch tooltips.
  const enabled = useMediaQuery('(hover: hover) and (pointer: fine)')
  return <TooltipEnabled.Provider value={enabled}>
    <RadixTooltip.Provider delayDuration={delayDuration} skipDelayDuration={150}>{children}</RadixTooltip.Provider>
  </TooltipEnabled.Provider>
}

/** Dialogs move focus to their Close button after a click; only keyboard-visible focus should open a tooltip.
 *  Radix skips its own focus handler when ours prevents default. */
function skipUnlessFocusVisible(event: FocusEvent<HTMLElement>) {
  if (!event.currentTarget.matches(':focus-visible')) event.preventDefault()
}

/**
 * Takes away the tooltip that shows, if any. Radix has it use up the Escape key: called first, what
 * is under it gets that key. The event is how Radix has one tooltip close the others.
 */
export const closeTooltips = () => flushSync(() => document.dispatchEvent(new CustomEvent('tooltip.open')))

/** Portals prevent clipping within panels and scrolling lists. */
export function Tooltip({ label, children, side = 'top', sideOffset = 6, className, disabled }: {
  label: ReactNode
  children: ReactElement
  side?: 'top' | 'bottom' | 'left' | 'right'
  sideOffset?: number
  className?: string
  disabled?: boolean
}) {
  const enabled = useContext(TooltipEnabled)
  const [open, setOpen] = useState(false)
  if (!enabled) return withHeldName(children, label)
  return (
    <RadixTooltip.Root {...(disabled === undefined ? {} : { open: !disabled && open, onOpenChange: (value: boolean) => setOpen(!disabled && value) })}>
      <RadixTooltip.Trigger asChild onFocus={skipUnlessFocusVisible}>{children}</RadixTooltip.Trigger>
      <RadixTooltip.Portal>
        <RadixTooltip.Content side={side} sideOffset={sideOffset} collisionPadding={8}
          className={cx('surface z-[100] max-w-[min(22rem,calc(100vw-1rem))] rounded-md border border-line px-2.5 py-1.5 text-xs leading-relaxed text-ink shadow-pop', className)}>
          {label}
        </RadixTooltip.Content>
      </RadixTooltip.Portal>
    </RadixTooltip.Root>
  )
}

/** Preserve button styles and refs, especially Radix menu triggers. */
export function TooltipButton({ title, tooltipDisabled, ...props }: ComponentPropsWithRef<'button'> & { tooltipDisabled?: boolean }) {
  const label = title ?? props['aria-label']
  const button = <button {...props} />
  return label ? <Tooltip label={label} disabled={tooltipDisabled}>{button}</Tooltip> : button
}

/**
 * Where nothing hovers, holding a finger on an icon says its name (lib/long-press.ts). Only the name
 * travels, as an attribute: a tooltip mounted per control would be paid by every row of every list.
 */
function withHeldName(control: ReactElement, label: ReactNode): ReactElement {
  const props = control.props as { 'aria-label'?: string }
  const name = typeof label === 'string' ? label : props['aria-label']
  return name ? cloneElement(control as ReactElement<{ 'data-hold-name'?: string }>, { 'data-hold-name': name }) : control
}

/** The one bubble that names the held control: above it, or under it below the top bar's buttons. */
export function HeldNameBubble() {
  const held = useSyncExternalStore(subscribeHeldName, getHeldName)
  // The last name stays while the bubble fades out.
  const [shown, setShown] = useState<HeldName | null>(null)
  if (held && held !== shown) setShown(held)
  const bubble = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = bubble.current
    if (!node || !shown) return
    const { left, top, bottom, width } = shown.box
    const above = top - node.offsetHeight - 10
    // Below, clear of the fingertip that hides the control.
    const below = above < SAFE_TOP_PX
    const x = Math.min(Math.max(8, left + width / 2 - node.offsetWidth / 2), window.innerWidth - node.offsetWidth - 8)
    node.style.translate = `${Math.round(x)}px ${Math.round(below ? bottom + 26 : above)}px`
    node.style.transformOrigin = `${left + width / 2 - x}px ${below ? '-26px' : 'calc(100% + 10px)'}`
  }, [shown])
  if (!shown) return null
  return createPortal(
    <div ref={bubble} aria-hidden data-open={held ? '' : undefined} className="sg-held-name surface shadow-pop">{shown.label}</div>,
    document.body,
  )
}
/** Room kept for the status bar and the Dynamic Island. */
const SAFE_TOP_PX = 60
