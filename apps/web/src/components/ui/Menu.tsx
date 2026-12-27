import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronRight } from 'lucide-react'
import { createContext, useContext, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { onlyCloses } from '../../lib/long-press'
import { ClosesOnBack } from '../../lib/overlay-history'
import { screenPadding } from '../../lib/screen-padding'
import { useMediaQuery } from '../../lib/viewport'
import { cx } from './cx'

interface MenuProps {
  trigger: ReactNode
  children: ReactNode
  align?: 'start' | 'end'
  onOpenChange?: (open: boolean) => void
  /** Lists that can grow (saved presets, recent items) scroll within the space left on screen. */
  scrollable?: boolean
}

export function Menu({ trigger, children, align = 'end', onOpenChange, scrollable = false }: MenuProps) {
  // Rows are taller under a finger: there, any menu may outgrow the screen.
  const scrolls = useMediaQuery('(pointer: coarse)') || scrollable
  return (
    <MenuRoot trigger={trigger} onOpenChange={onOpenChange}>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          sideOffset={4}
          collisionPadding={scrolls ? screenPadding() : undefined}
          onPointerDownOutside={onlyCloses}
          onCloseAutoFocus={(event) => { if (focusMovedOn()) event.preventDefault() }}
          className={cx(menuClass, 'min-w-44', scrolls ? menuScrollClass : 'overflow-hidden')}
        >
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </MenuRoot>
  )
}

/** Closes the menu an entry belongs to. */
const CloseMenu = createContext(() => {})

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
      <CloseMenu value={() => change(false)}>{children}</CloseMenu>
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
  /** Equivalent shortcut; see MenuHint. */
  hint?: string
  /**
   * The entry opens a field. An open menu keeps the focus to itself: this one closes before the field
   * shows, within the same tap, without which iOS raises no keyboard.
   */
  opensField?: boolean
  children: ReactNode
}

/** Shortcut at row end for discoverability. Hide on touch without a usable keyboard. */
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
      {icon ? <span className="shrink-0">{icon}</span> : null}
      {children}
      {hint ? <MenuHint>{hint}</MenuHint> : null}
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
        itemClass('neutral'), 'relative pl-7 pointer-coarse:pl-8',
      )}
    >
      <DropdownMenu.ItemIndicator className="absolute left-2 flex items-center">
        <Check size={13} />
      </DropdownMenu.ItemIndicator>
      {children}
    </DropdownMenu.CheckboxItem>
  )
}

export function MenuSeparator() {
  return <DropdownMenu.Separator className={separatorClass} />
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <p className="px-2.5 pt-1.5 pb-1 text-[0.6875rem] font-semibold tracking-wide text-ink-faint uppercase">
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
        aria-label={label}
        title={label}
        className={swatchClass(selected)}
        style={{ background: color ?? 'var(--sg-accent)' }}
      />
    </DropdownMenu.Item>
  )
}

export function MenuSwatchRow({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-1.5 px-2.5 pt-1 pb-2 pointer-coarse:gap-5 pointer-coarse:px-4 pointer-coarse:py-3">{children}</div>
}

/**
 * A nested list, for choosing among a project's own items (moving a session to a topic). Radix
 * opens it on hover, arrow key or tap, so touch reaches it like any row.
 */
export function MenuSub({ icon, label, hint, children }: { icon?: ReactNode; label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger className={subTriggerClass}>
        {icon ? <span className="shrink-0">{icon}</span> : null}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {hint ? <span className="max-w-28 shrink truncate text-xs text-ink-faint">{hint}</span> : null}
        <ChevronRight size={13} className="shrink-0 text-ink-faint" />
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
const rowClass = 'flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm outline-none pointer-coarse:min-h-11 pointer-coarse:px-3 pointer-coarse:text-[0.9375rem]'
const neutralClass = 'text-ink-soft data-[highlighted]:bg-accent-wash data-[highlighted]:text-ink active:bg-accent-wash active:text-ink'
export function itemClass(tone: 'neutral' | 'critical'): string {
  return cx(
    rowClass,
    'data-[disabled]:pointer-events-none data-[disabled]:opacity-45',
    tone === 'critical' ? 'text-critical data-[highlighted]:bg-critical/12 active:bg-critical/12 pointer-coarse:not-first:mt-2' : neutralClass,
  )
}
export const separatorClass = 'my-1 h-px bg-line'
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
