import * as Primitive from '@radix-ui/react-context-menu'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { ChevronRight } from 'lucide-react'
import { createContext, useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { closeWhenCarried, fromLongPress, onlyCloses } from '../../lib/long-press'
import { ClosesOnBack } from '../../lib/overlay-history'
import { screenPadding } from '../../lib/screen-padding'
import { cx } from './cx'
import { AfterMenu, MenuHint, MenuKeys, itemClass, leaveMenu, menuClass, opensFrom, menuScrollClass, separatorClass, subContentClass, subTriggerClass, swatchClass, useAfterMenu } from './Menu'

/**
 * Which Radix menu the entries belong to. Both export the same parts, each tied to its own root:
 * a right click opens the context menu at the pointer, a held finger the dropdown, which can sit
 * beside the item instead of under the finger.
 */
const Kit = createContext(Primitive)
const HELD_KIT = DropdownMenu as unknown as typeof Primitive

/**
 * Radix counts 700 ms of its own under a finger, then opens a second menu over ours. It skips its
 * handler when it reads this on React's event; the browser's own event goes on as it was, since
 * preventing it would keep a tap from focusing the fields inside.
 */
function leaveTouchToUs(event: PointerEvent) {
  if (event.pointerType !== 'mouse') event.defaultPrevented = true
}

/**
 * Menu of an item, by right click at the pointer or by holding a finger on it (lib/long-press.ts).
 * Styling matches dropdown menus, but entries belong to distinct Radix modules and cannot be shared.
 */
export function ContextMenu({
  trigger,
  disabled = false,
  children,
  title,
  itemAt,
  onOpenChange,
}: {
  trigger: ReactNode
  /** Disable the trigger without removing the menu tree, so that the item keeps its place in the page. */
  disabled?: boolean
  children: ReactNode
  /** Heads the menu a finger opens, for an item that shows no name of its own. */
  title?: string
  /** What was held inside a trigger that stands for several items; the trigger itself by default. */
  itemAt?: (target: Element) => Element | null
  onOpenChange?: (open: boolean) => void
}) {
  /** The held item and its box, kept once closed: the menu leaves from there. */
  const [held, setHeld] = useState<{ item: Element; box: DOMRect } | null>(null)
  const [heldOpen, setHeldOpen] = useState(false)
  const after = useRef<(() => void) | null>(null)
  // Pressed or walked to, the line has the focus by then: the menu has not taken it yet.
  const from = useMemo(() => opensFrom(() => document.activeElement), [])
  // The item stays lit while its menu is open: the finger that hid it has left.
  useEffect(() => {
    if (!held || !heldOpen) return
    held.item.setAttribute('data-held', '')
    return () => held.item.removeAttribute('data-held')
  }, [held, heldOpen])
  const openHeld = (open: boolean) => {
    setHeldOpen(open)
    onOpenChange?.(open)
  }
  const onContextMenu = (event: MouseEvent<HTMLElement>) => {
    if (disabled || !fromLongPress(event.nativeEvent)) return
    // Radix skips its own menu when the default is prevented.
    event.preventDefault()
    const item = (event.target instanceof Element ? itemAt?.(event.target) : null) ?? event.currentTarget
    setHeld({ item, box: item.getBoundingClientRect() })
    openHeld(true)
  }

  return (
    <>
      <Primitive.Root onOpenChange={onOpenChange}>
        <Primitive.Trigger asChild disabled={disabled} data-long-press={disabled ? undefined : ''} onPointerDown={leaveTouchToUs} onContextMenu={onContextMenu}>
          {trigger}
        </Primitive.Trigger>
        <Primitive.Portal>
          <Primitive.Content ref={from} collisionPadding={screenPadding(0)} onCloseAutoFocus={(event) => { leaveMenu(event, after) }} className={cx(menuClass, menuScrollClass, 'min-w-48')}>
            <AfterMenu value={after}>{children}</AfterMenu>
          </Primitive.Content>
        </Primitive.Portal>
      </Primitive.Root>
      {held ? <HeldMenu box={held.box} item={held.item} open={heldOpen} onOpenChange={openHeld} title={title}>{children}</HeldMenu> : null}
    </>
  )
}

/** What of a held item takes the focus. */
const reachOf = (item: Element | undefined): Element | null => {
  const reach = 'a[href], button, [tabindex]'
  return item?.matches(reach) ? item : item?.querySelector(reach) ?? null
}

/** The menu itself, for what opens it without being its trigger: `box` is what it stands beside. */
export function HeldMenu({ box, item, open, onOpenChange, title, children }: {
  box: DOMRect
  /** What was held, given the focus back once the menu is gone: the anchor over it cannot take it. */
  item?: Element
  open: boolean
  onOpenChange: (open: boolean) => void
  title?: string
  children: ReactNode
}) {
  const after = useRef<(() => void) | null>(null)
  const from = useMemo(() => opensFrom(() => reachOf(item)), [item])
  const giveBack = (event: Event) => {
    const free = leaveMenu(event, after)
    event.preventDefault()
    const target = free ? reachOf(item) : null
    if (target instanceof HTMLElement) target.focus({ preventScroll: true })
  }
  // Moving on from the hold carries the item away: the menu leaves it to the finger.
  useEffect(() => (open ? closeWhenCarried(() => onOpenChange(false)) : undefined))
  return (
    <DropdownMenu.Root open={open} onOpenChange={onOpenChange}>
      {open ? <ClosesOnBack onClose={() => onOpenChange(false)} /> : null}
      {/* Rows can be transformed: the anchor over the item lives outside their containing block. */}
      {createPortal(
        <DropdownMenu.Trigger asChild>
          <span aria-hidden className="pointer-events-none fixed" style={{ left: box.left, top: box.top, width: box.width, height: box.height }} />
        </DropdownMenu.Trigger>,
        document.body,
      )}
      <DropdownMenu.Portal>
        <DropdownMenu.Content ref={from} align="start" sideOffset={6} collisionPadding={screenPadding()} onPointerDownOutside={onlyCloses} onCloseAutoFocus={giveBack}
          className={cx(menuClass, menuScrollClass, 'min-w-56')}>
          {/* As written: a file or a path in capitals would be another one. */}
          {title ? <p className="truncate px-2.5 pt-1.5 pb-1 text-xs font-medium text-ink-faint">{title}</p> : null}
          <Kit.Provider value={HELD_KIT}><AfterMenu value={after}>{children}</AfterMenu></Kit.Provider>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

export function ContextMenuItem({
  icon,
  onSelect,
  tone = 'neutral',
  disabled = false,
  hint,
  shortcut,
  opensField = false,
  children,
}: {
  icon?: ReactNode
  onSelect: (event: Event) => void
  tone?: 'neutral' | 'critical'
  /** Disable rather than remove, like MenuItem. */
  disabled?: boolean
  /** A word or two at the end of the row. */
  hint?: string
  /** The keys that do the same, as `shortcutKeys` gives them. */
  shortcut?: string
  /** The entry opens a field: only once the menu is gone, which would take the focus back from it. */
  opensField?: boolean
  children: ReactNode
}) {
  const { Item } = useContext(Kit)
  const afterMenu = useAfterMenu()
  return (
    <Item onSelect={opensField ? (event) => afterMenu(() => onSelect(event)) : onSelect} disabled={disabled} className={itemClass(tone)}>
      {icon ? <span className="sg-menu-icon shrink-0">{icon}</span> : null}
      {children}
      {shortcut ? <MenuKeys keys={shortcut} /> : hint ? <MenuHint>{hint}</MenuHint> : null}
    </Item>
  )
}

export function ContextMenuSeparator() {
  const { Separator } = useContext(Kit)
  return <Separator className={separatorClass} />
}

/** Context-menu equivalent of MenuSwatch. */
export function ContextMenuSwatch({
  color,
  selected,
  label,
  onSelect,
}: {
  color: string | null
  selected: boolean
  label: string
  onSelect: () => void
}) {
  const { Item } = useContext(Kit)
  return (
    <Item asChild onSelect={onSelect}>
      <button type="button" role="menuitemradio" aria-checked={selected} aria-label={label} title={label} className={swatchClass(selected)} style={{ background: color ?? 'var(--sg-accent)' }} />
    </Item>
  )
}

/** Context-menu equivalent of MenuSub. */
export function ContextMenuSub({ icon, label, hint, children }: { icon?: ReactNode; label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  const { Portal, Sub, SubContent, SubTrigger } = useContext(Kit)
  return (
    <Sub>
      <SubTrigger className={subTriggerClass}>
        {icon ? <span className="sg-menu-icon shrink-0">{icon}</span> : null}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {hint ? <span className="max-w-28 shrink truncate text-xs text-ink-faint">{hint}</span> : null}
        <ChevronRight size={13} className="shrink-0 text-ink-faint roomy:size-3.5" />
      </SubTrigger>
      <Portal>
        <SubContent sideOffset={4} collisionPadding={screenPadding()} className={subContentClass}>
          {children}
        </SubContent>
      </Portal>
    </Sub>
  )
}
