import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronRight } from 'lucide-react'
import { createContext, useCallback, useContext, useRef, useState, type ComponentPropsWithRef, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { onlyCloses } from '../../lib/long-press'
import { ClosesOnBack } from '../../lib/overlay-history'
import { screenPadding } from '../../lib/screen-padding'
import { useMediaQuery } from '../../lib/viewport'
import { cx } from './cx'
import { Caps } from './Tooltip'

interface MenuProps {
  trigger: ReactNode
  children: ReactNode
  align?: 'start' | 'end'
  /** Beside its button rather than under it, in a rail. */
  side?: 'bottom' | 'right'
  onOpenChange?: (open: boolean) => void
  /** Lists that can grow (saved presets, recent items) scroll within the space left on screen. */
  scrollable?: boolean
}

export function Menu({ trigger, children, align = 'end', side = 'bottom', onOpenChange, scrollable = false }: MenuProps) {
  // Rows are taller under a finger: there, any menu may outgrow the screen.
  const scrolls = useMediaQuery('(pointer: coarse)') || scrollable
  return (
    <MenuRoot trigger={trigger} onOpenChange={onOpenChange}>
      <DropdownMenu.Portal>
        <MenuContent align={align} side={side} collisionPadding={scrolls ? screenPadding() : undefined} onPointerDownOutside={onlyCloses}
          className={cx('min-w-44', scrolls ? menuScrollClass : 'overflow-hidden')}>
          {children}
        </MenuContent>
      </DropdownMenu.Portal>
    </MenuRoot>
  )
}

/** The box of a dropdown, which says where the focus goes once it is closed. */
export function MenuContent({ className, ...props }: ComponentPropsWithRef<typeof DropdownMenu.Content>) {
  const after = useContext(AfterMenu)
  return (
    <DropdownMenu.Content sideOffset={props.side === 'right' ? 8 : 4} {...props} className={cx(menuClass, className)} onCloseAutoFocus={(event) => { leaveMenu(event, after) }} />
  )
}

/** Closes the menu an entry belongs to. */
const CloseMenu = createContext(() => {})
/** What an entry left to do once its menu is gone. */
export const AfterMenu = createContext<{ current: (() => void) | null }>({ current: null })

/** As a menu gives the focus back: not over what one of its entries opened. True when nothing was. */
export function leaveMenu(event: Event, after: { current: (() => void) | null }): boolean {
  const run = after.current
  after.current = null
  const free = !run && !focusMovedOn()
  if (!free) event.preventDefault()
  run?.()
  return free
}

/**
 * For an entry that opens a panel beside the button of its menu: what it is given runs once the menu
 * has closed, and the focus does not go back to that button, which the panel would take for a click
 * outside.
 */
export function useAfterMenu(): (run: () => void) => void {
  const after = useContext(AfterMenu)
  return useCallback((run) => { after.current = run }, [after])
}

/** What a menu opened from, by a right click or a held finger: it has no key of its own to come back to. */
const openedFrom = new WeakMap<Element, Element>()

/** For the content of such a menu: `from` is read as it opens. */
export const opensFrom = (from: () => Element | null) => (menu: HTMLElement | null) => {
  const item = menu && from()
  if (item) openedFrom.set(menu, item)
}

/** What a window opened by an entry comes back to: the key of its menu, or the line it was opened on. */
export function menuKey(entry: Element): Element | null {
  let key: Element | null = entry
  for (let menu = key.closest('[role=menu]'); menu; menu = key?.closest('[role=menu]') ?? null) {
    key = openedFrom.get(menu) ?? document.getElementById(menu.getAttribute('aria-labelledby') ?? '')
  }
  return key
}

/** What had the focus last. A button turned off by the window it opens loses it before the window is drawn. */
let left: { node: Element; menu: Element | null } | null = null
// Its menu is read while it is still in it: an entry that changes the list it stands in goes alone, before the menu.
if (typeof document !== 'undefined') document.addEventListener?.('focusout', ({ target }) => { left = { node: target as Element, menu: (target as Element).closest?.('[role=menu]') ?? null } })

/** For a window or a panel, asked as it opens: the control it was opened with, a menu entry giving way to the key of its menu. */
export function whatOpens(): HTMLElement | null {
  // Drawn as text by a test, there is nothing to come back to.
  if (typeof HTMLElement === 'undefined') return null
  // Opened once its menu was gone (`useAfterMenu`), it finds the focus nowhere: it was in that menu.
  const active = document.activeElement === document.body && (left?.menu || left?.node.matches(':disabled')) ? left.menu ?? left.node : document.activeElement
  const key = active && menuKey(active)
  return key instanceof HTMLElement && key !== document.body ? key : null
}

/** An entry may have opened a field or a window, which has the focus by the time its menu is gone. */
export function focusMovedOn(): boolean {
  const { activeElement } = document
  return activeElement !== null && activeElement !== document.body && !activeElement.closest('[role=menu]')
}

/**
 * The root and trigger of every dropdown. Radix opens on pointer down whatever the pointer: a finger
 * that started a scroll on a « … » opened the menu instead, and VoiceOver, which sends a click
 * without any pointer event, opened nothing. The mouse keeps that; anything else opens on the click,
 * which the browser cancels by itself when the finger scrolls.
 */
export function MenuRoot({ trigger, onOpenChange, children }: { trigger: ReactNode; onOpenChange?: (open: boolean) => void; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const pressedWith = useRef('')
  const after = useRef<(() => void) | null>(null)
  const change = (next: boolean) => {
    setOpen(next)
    onOpenChange?.(next)
  }
  return (
    <DropdownMenu.Root open={open} onOpenChange={change}>
      <DropdownMenu.Trigger
        asChild
        onPointerDown={(event) => {
          pressedWith.current = event.pointerType
          if (event.pointerType !== 'mouse') event.preventDefault()
        }}
        onClick={(event) => {
          // The mouse button already answered; a click made by script or assistive tech has no detail.
          const answered = pressedWith.current === 'mouse' && event.detail > 0
          pressedWith.current = ''
          if (!answered) change(!open)
        }}
      >
        {trigger}
      </DropdownMenu.Trigger>
      {open ? <ClosesOnBack onClose={() => change(false)} /> : null}
      <AfterMenu value={after}><CloseMenu value={() => change(false)}>{children}</CloseMenu></AfterMenu>
    </DropdownMenu.Root>
  )
}

interface MenuItemProps {
  icon?: ReactNode
  onSelect: (event: Event) => void
  tone?: 'neutral' | 'critical'
  /**
   * Keep temporarily unavailable actions visible but disabled, conveying that they exist and will
   * return rather than implying absence.
   */
  disabled?: boolean
  /** A word or two at the end of the row. */
  hint?: string
  /** The keys that do the same, as `shortcutKeys` gives them. */
  shortcut?: string
  /**
   * The entry opens a field. An open menu keeps the focus to itself: this one closes before the field
   * shows, within the same tap, without which iOS raises no keyboard.
   */
  opensField?: boolean
  children: ReactNode
}

/** The keys of a row, as they are printed. Hidden on touch, without a usable keyboard. */
export function MenuKeys({ keys }: { keys: string }) {
  return <Caps keys={keys} className="ml-auto pl-4 pointer-coarse:hidden" />
}

/** A word at the end of a row. Hidden on touch, where it would take the room of the row's own. */
export function MenuHint({ children }: { children: ReactNode }) {
  return (
    <span className="ml-auto pl-4 text-xs text-ink-faint pointer-coarse:hidden">{children}</span>
  )
}

export function MenuItem({
  icon,
  onSelect,
  tone = 'neutral',
  disabled = false,
  hint,
  shortcut,
  opensField = false,
  children,
}: MenuItemProps) {
  const close = useContext(CloseMenu)
  return (
    <DropdownMenu.Item
      onSelect={opensField ? (event) => { flushSync(close); onSelect(event) } : onSelect}
      disabled={disabled}
      className={itemClass(tone)}
    >
      {icon ? <span className="sg-menu-icon shrink-0">{icon}</span> : null}
      {children}
      {shortcut ? <MenuKeys keys={shortcut} /> : hint ? <MenuHint>{hint}</MenuHint> : null}
    </DropdownMenu.Item>
  )
}

/**
 * Checkbox menu item stays open on selection unlike MenuItem, avoiding reopening three times to
 * enable three servers.
 */
export function MenuCheckboxItem({
  checked,
  onCheckedChange,
  disabled = false,
  children,
}: {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  disabled?: boolean
  children: ReactNode
}) {
  return (
    <DropdownMenu.CheckboxItem
      checked={checked}
      onCheckedChange={onCheckedChange}
      onSelect={(event) => event.preventDefault()}
      disabled={disabled}
      className={cx(
        itemClass('neutral'), 'sg-menu-check relative pl-7 pointer-coarse:pl-8',
      )}
    >
      <DropdownMenu.ItemIndicator className="sg-menu-icon absolute left-2 flex items-center">
        <Check size={13} className="roomy:size-4" />
      </DropdownMenu.ItemIndicator>
      {children}
    </DropdownMenu.CheckboxItem>
  )
}

/** One choice among a few, the current one ticked: choosing closes the menu. Each may say what it means under its name. */
export function MenuChoices<T extends string>({ label, value, onChange, options }: {
  label: string
  value: T | null
  onChange: (value: T) => void
  options: { value: T; label: ReactNode; hint?: string }[]
}) {
  return (
    <DropdownMenu.RadioGroup aria-label={label} value={value ?? ''} onValueChange={(chosen) => onChange(chosen as T)}>
      {options.map((option) => (
        <DropdownMenu.RadioItem key={option.value} value={option.value} className={cx(itemClass('neutral'), 'sg-menu-check relative pl-7 pointer-coarse:pl-8')}>
          <DropdownMenu.ItemIndicator className="sg-menu-icon absolute left-2 flex items-center">
            <Check size={13} className="roomy:size-4" />
          </DropdownMenu.ItemIndicator>
          <span className="min-w-0">
            <span className="block">{option.label}</span>
            {option.hint ? <span className="block max-w-72 text-xs text-ink-faint">{option.hint}</span> : null}
          </span>
        </DropdownMenu.RadioItem>
      ))}
    </DropdownMenu.RadioGroup>
  )
}

export function MenuSeparator() {
  return <DropdownMenu.Separator className={separatorClass} />
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <p className="sg-menu-label px-2.5 pt-1.5 pb-1 text-[0.6875rem] font-semibold tracking-wide text-ink-faint uppercase roomy:text-11 roomy:tracking-normal">
      {children}
    </p>
  )
}

/**
 * Color swatch uses DropdownMenu.Item asChild so Radix closes and manages focus while retaining a
 * round button.
 */
export function MenuSwatch({
  color,
  selected,
  label,
  onSelect,
}: {
  /** null means theme accent color. */
  color: string | null
  selected: boolean
  label: string
  onSelect: () => void
}) {
  return (
    <DropdownMenu.Item asChild onSelect={onSelect}>
      <button
        type="button"
        role="menuitemradio"
        aria-checked={selected}
        aria-label={label}
        title={label}
        className={swatchClass(selected)}
        style={{ background: color ?? 'var(--sg-accent)' }}
      />
    </DropdownMenu.Item>
  )
}

export function MenuSwatchRow({ children }: { children: ReactNode }) {
  return <div role="group" className="flex flex-wrap items-center gap-1.5 px-2.5 pt-1 pb-2 pointer-coarse:gap-5 pointer-coarse:px-4 pointer-coarse:py-3">{children}</div>
}

/**
 * A nested list, for choosing among a project's own items (moving a session to a topic). Radix
 * opens it on hover, arrow key or tap, so touch reaches it like any row.
 */
export function MenuSub({ icon, label, children }: { icon?: ReactNode; label: ReactNode; children: ReactNode }) {
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger className={subTriggerClass}>
        {icon ? <span className="sg-menu-icon shrink-0">{icon}</span> : null}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <ChevronRight size={13} className="shrink-0 text-ink-faint roomy:size-3.5" />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent sideOffset={4} collisionPadding={screenPadding()} className={subContentClass}>
          {children}
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  )
}

/*
 * The look the dropdown and the context menu share: the two primitives cannot share components.
 * Under a finger, rows take 44 px, answer while pressed (Radix only highlights under a mouse) and
 * keep a destructive one apart from its neighbour.
 */
const rowClass = 'sg-menu-row flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm outline-none pointer-coarse:min-h-11 pointer-coarse:px-3 pointer-coarse:text-[0.9375rem]'
const neutralClass = 'text-ink-soft data-[highlighted]:bg-accent-wash data-[highlighted]:text-ink active:bg-accent-wash active:text-ink'
export function itemClass(tone: 'neutral' | 'critical'): string {
  return cx(
    rowClass,
    'data-[disabled]:pointer-events-none data-[disabled]:opacity-45',
    tone === 'critical' ? 'text-critical data-[highlighted]:bg-critical/12 active:bg-critical/12 pointer-coarse:not-first:mt-2' : neutralClass,
  )
}
export const separatorClass = 'sg-menu-line my-1 h-px bg-line'
/** `sg-menu` grows it from its trigger on touch (styles/touch.css). */
export const menuClass = 'sg-menu z-50 max-w-[min(calc(100vw-1rem),var(--radix-popper-available-width))] rounded-lg border border-line p-1 surface shadow-pop'
export const menuScrollClass = 'max-h-[var(--radix-popper-available-height)] overflow-x-hidden overflow-y-auto overscroll-contain'
export const subTriggerClass = cx(rowClass, neutralClass, 'data-[state=open]:bg-accent-wash data-[state=open]:text-ink')
export const subContentClass = cx(menuClass, 'max-h-[min(24rem,var(--radix-popper-available-height))] min-w-48 overflow-y-auto')
/** The drawing stays small; the touch area is a finger's. */
export const swatchClass = (selected: boolean) => cx(
  'hit size-5 shrink-0 cursor-pointer rounded-full outline-none transition-transform',
  'hover:scale-110 focus-visible:scale-110',
  selected ? 'ring-2 ring-ink ring-offset-2 ring-offset-[var(--sg-surface)]' : '',
)
