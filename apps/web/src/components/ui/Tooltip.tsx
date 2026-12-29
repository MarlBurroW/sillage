import * as RadixTooltip from '@radix-ui/react-tooltip'
import { cloneElement, createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentPropsWithRef, type FocusEvent, type PointerEvent, type ReactElement, type ReactNode } from 'react'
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

/** When the details of a line last closed: from one line to the next, they show at once. */
let lineClosedAt = -Infinity
const AT_ONCE_MS = 300

/**
 * A key whose menu is open. The mouse opens a menu as it goes down, before the delay of the tooltip has
 * run: it would come over the menu, and use up the Escape that closes it.
 */
const OPENED = '[aria-haspopup][aria-expanded="true"]'

interface TooltipProps {
  label: ReactNode
  children: ReactElement
  side?: 'top' | 'bottom' | 'left' | 'right'
  sideOffset?: number
  /** Against the first edge of the control rather than its middle, for a panel taller than it. */
  align?: 'start' | 'center'
  alignOffset?: number
  className?: string
  disabled?: boolean
}

/** Portals prevent clipping within panels and scrolling lists. */
export function Tooltip({ label, children, className, disabled, ...place }: TooltipProps) {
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
    if (disabled || !node || (value && held) || !(value || carried)) return
    waiting.current = whenStill(node, () => { if ((value || node.matches(':hover')) && !node.matches(OPENED)) setOpen(true) })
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
  /** Radix closes the one it knows to be open: not the one this very move of the pointer has just asked for. */
  const press = () => {
    go()
    setOpen(false)
  }
  return (
    <RadixTooltip.Root open={!disabled && open} onOpenChange={change}>
      <RadixTooltip.Trigger ref={trigger} asChild onFocus={onFocus} onBlur={go} onClick={go} onPointerDown={press} onPointerLeave={go}>{children}</RadixTooltip.Trigger>
      <Tip {...place} className={className}>{label}</Tip>
    </RadixTooltip.Root>
  )
}

function Tip({ side = 'top', sideOffset = 6, align, alignOffset, className, children }: Omit<TooltipProps, 'label' | 'children' | 'disabled'> & { children: ReactNode }) {
  return (
    <RadixTooltip.Portal>
      <RadixTooltip.Content side={side} sideOffset={sideOffset} align={align} alignOffset={alignOffset} collisionPadding={8} className={cx(tipClass, className)}>
        {children}
      </RadixTooltip.Content>
    </RadixTooltip.Portal>
  )
}

/** A key of a line, less the one that shows its details: it has a tooltip of its own. */
const onOwnKey = (target: EventTarget) => target instanceof Element && target.closest('.desk-side-actions') !== null && !target.closest('[data-details]')

/**
 * Where the pointer last went by itself. A menu that closes or a list that scrolls puts it over a line
 * nobody pointed at: the browser says it came there, from the very place it already was.
 */
const last = { x: -1, y: -1 }
/** Whether a button of the mouse is down: what is carried over a line, or a selection drawn through it, asks nothing of it. */
let held = false
if (typeof window !== 'undefined') {
  const options = { capture: true, passive: true }
  window.addEventListener('pointermove', ({ clientX, clientY, buttons }) => { last.x = clientX; last.y = clientY; held = buttons !== 0 }, options)
  for (const over of ['pointerup', 'pointercancel']) window.addEventListener(over, () => { held = false }, options)
}

/**
 * The details of a whole line, read at one's own pace: once the pointer has rested on it for `delay`, or
 * the focus on its name, then at once from one line to the next. The key marked `data-details` shows them
 * after the usual delay. A line just pressed stays quiet until the pointer has left it.
 */
export function LineTooltip({ label, delay, away, children, disabled, ...place }: Omit<TooltipProps, 'sideOffset'> & {
  delay: number
  /** How far from the line it opens, read as it does: a line may end well before the list it stands in. */
  away: (line: Element) => number
}) {
  const enabled = useContext(TooltipEnabled)
  const [open, setOpen] = useState(false)
  const [distance, setDistance] = useState(0)
  const line = useRef<HTMLButtonElement>(null)
  /** Gives up what is about to open. */
  const waiting = useRef<() => void>(undefined)
  const pressed = useRef(false)
  /** Under a pointer that has not moved: its next move counts as its arrival. */
  const brought = useRef(false)
  /** Its menu or its kept details had the focus: given back by them, that one is not there to read. */
  const lent = useRef(false)
  useEffect(() => { if (disabled) lent.current = true }, [disabled])
  const go = () => waiting.current?.()
  useEffect(() => go, [])
  if (!enabled) return children
  const show = () => {
    go()
    if (pressed.current || held || !line.current) return
    waiting.current = whenStill(line.current, () => {
      // One at a time, whoever opened the other.
      document.dispatchEvent(new CustomEvent('tooltip.open'))
      setDistance(Math.round(away(line.current!)))
      setOpen(true)
    })
  }
  const showIn = (ms: number) => {
    go()
    const timer = setTimeout(show, ms)
    waiting.current = () => clearTimeout(timer)
  }
  const hide = () => {
    go()
    if (open) lineClosedAt = performance.now()
    setOpen(false)
  }
  const waitOn = (target: EventTarget) => showIn((target as Element).closest('[data-details]') ? DELAY_MS : delay)
  return (
    // Radix says when to close: not while the pointer is on its way to the panel.
    <RadixTooltip.Root open={!disabled && open} onOpenChange={(value) => { if (!value) hide() }}>
      <RadixTooltip.Trigger ref={line} asChild
        onPointerOver={({ target, pointerType, clientX, clientY }: PointerEvent<HTMLElement>) => {
          if (pointerType !== 'mouse') return
          brought.current = clientX === last.x && clientY === last.y
          if (brought.current) return
          if (onOwnKey(target)) hide()
          else if (!open) waitOn(target)
        }}
        // Its own ways in know neither the keys of a line nor its delay: prevented, they are skipped.
        onPointerMove={(event) => {
          event.preventDefault()
          const arrived = brought.current && (event.movementX !== 0 || event.movementY !== 0)
          if (arrived) brought.current = false
          if (arrived && !onOwnKey(event.target)) waitOn(event.target)
          if (!open && event.pointerType === 'mouse' && !onOwnKey(event.target) && performance.now() - lineClosedAt < AT_ONCE_MS) show()
        }}
        onPointerLeave={() => {
          go()
          pressed.current = false
        }}
        onPointerDown={() => {
          go()
          setOpen(false)
          pressed.current = true
        }}
        onFocus={(event) => {
          event.preventDefault()
          const back = lent.current
          lent.current = false
          if (back || onOwnKey(event.target) || !event.target.matches(':focus-visible')) return
          pressed.current = false
          waitOn(event.target)
        }}
        onBlur={hide}>
        {children}
      </RadixTooltip.Trigger>
      <Tip {...place} sideOffset={distance}>{label}</Tip>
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
export function TooltipButton({ title, tooltipDisabled, ...props }: Omit<ComponentPropsWithRef<'button'>, 'title'> & { title?: ReactNode; tooltipDisabled?: boolean }) {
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
