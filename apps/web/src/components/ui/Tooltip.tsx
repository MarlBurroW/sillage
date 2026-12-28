import * as RadixTooltip from '@radix-ui/react-tooltip'
import { cloneElement, createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentPropsWithRef, type FocusEvent, type ReactElement, type ReactNode } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { getHeldName, subscribeHeldName, type HeldName } from '../../lib/long-press'
import { isStepping } from '../../lib/roving-focus'
import { whenStill } from '../../lib/scroll-phase'
import { useMediaQuery } from '../../lib/viewport'
import { cx } from './cx'

const TooltipEnabled = createContext(true)

const DELAY_MS = 120

/** One delay for the whole app, then none from a control to its neighbour. */
export function TooltipProvider({ children, delayDuration = DELAY_MS }: { children: ReactNode; delayDuration?: number }) {
  // Automatic panel focus must not leave sticky touch tooltips.
  const enabled = useMediaQuery('(hover: hover) and (pointer: fine)')
  return <TooltipEnabled.Provider value={enabled}>
    <RadixTooltip.Provider delayDuration={delayDuration} skipDelayDuration={300}>{children}</RadixTooltip.Provider>
  </TooltipEnabled.Provider>
}

/**
 * Takes away the tooltip that shows, if any. Radix has it use up the Escape key: called first, what
 * is under it gets that key. The event is how Radix has one tooltip close the others.
 */
export const closeTooltips = () => flushSync(() => document.dispatchEvent(new CustomEvent('tooltip.open')))

/** The bubble, for a tooltip and for an explanation kept open by a click (`InfoHint`): one drawing. */
export const tipClass = 'desk-tip z-[100]'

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
  const trigger = useRef<HTMLButtonElement>(null)
  /** Gives up what is about to open. */
  const waiting = useRef<() => void>(undefined)
  const go = () => waiting.current?.()
  useEffect(() => go, [])
  if (!enabled) return withHeldName(children, label)
  /**
   * Radix closes it when what holds the control scrolls, and will not have it back before the pointer
   * has left. A list on its last pixels then took it away for good: it opens once they are still.
   */
  const change = (value: boolean) => {
    go()
    if (!value) setOpen(false)
    const node = trigger.current
    const carried = !value && window.event?.type === 'scroll'
    if (disabled || !node || !(value || carried)) return
    waiting.current = whenStill(node, () => { if (value || node.matches(':hover')) setOpen(true) })
  }
  /**
   * Dialogs move focus to their Close button after a click: only keyboard-visible focus opens a tooltip.
   * Through a list, it waits as it does under the pointer: a session's card drawn at each line would
   * hold the arrow back. Radix skips its own handler when ours prevents default.
   */
  const onFocus = (event: FocusEvent<HTMLElement>) => {
    if (event.currentTarget.matches(':focus-visible') && !isStepping()) return
    if (isStepping()) {
      const timer = setTimeout(() => setOpen(true), DELAY_MS)
      waiting.current = () => clearTimeout(timer)
    }
    event.preventDefault()
  }
  return (
    <RadixTooltip.Root open={!disabled && open} onOpenChange={change}>
      <RadixTooltip.Trigger ref={trigger} asChild onFocus={onFocus} onBlur={go} onClick={go} onPointerLeave={go}>{children}</RadixTooltip.Trigger>
      <RadixTooltip.Portal>
        <RadixTooltip.Content side={side} sideOffset={sideOffset} collisionPadding={8}
          className={cx(tipClass, className)}>
          {label}
        </RadixTooltip.Content>
      </RadixTooltip.Portal>
    </RadixTooltip.Root>
  )
}

/**
 * What a key's tooltip says: its name, what goes with it, and its shortcut as caps. `shortcut` is
 * what `shortcutKeys` gives, a space between keys.
 */
export function KeyTip({ label, detail, shortcut }: { label: ReactNode; detail?: ReactNode; shortcut?: string }) {
  if (!detail && !shortcut) return <>{label}</>
  return (
    <span className="flex items-center gap-2">
      <span>{label}</span>
      {detail ? <span className="text-ink-soft">{detail}</span> : null}
      {shortcut ? <Caps keys={shortcut} /> : null}
    </span>
  )
}

/** A shortcut as its keys are printed. */
export function Caps({ keys, className }: { keys: string; className?: string }) {
  return <span className={cx('desk-caps', className)}>{keys.split(' ').map((key, place) => <kbd key={place}>{key}</kbd>)}</span>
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
