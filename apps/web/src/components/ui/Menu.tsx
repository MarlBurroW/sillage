import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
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
  return (
    <DropdownMenu.Root onOpenChange={onOpenChange}>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          sideOffset={4}
          collisionPadding={scrollable ? 8 : undefined}
          className={cx(
            'z-50 max-w-[var(--radix-dropdown-menu-content-available-width)] min-w-44 rounded-lg border border-line p-1',
            'surface shadow-pop',
            scrollable ? 'max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto overscroll-contain' : 'overflow-hidden',
          )}
        >
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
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
  children,
}: MenuItemProps) {
  return (
    <DropdownMenu.Item
      onSelect={onSelect}
      disabled={disabled}
      className={cx(
        'flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm outline-none',
        'data-[disabled]:pointer-events-none data-[disabled]:opacity-45',
        tone === 'critical'
          ? 'text-critical data-[highlighted]:bg-critical/12'
          : 'text-ink-soft data-[highlighted]:bg-accent-wash data-[highlighted]:text-ink',
      )}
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
        'flex cursor-pointer items-center gap-2.5 rounded-md py-2 pr-2.5 pl-7 text-sm outline-none',
        'relative text-ink-soft data-[disabled]:pointer-events-none data-[disabled]:opacity-45',
        'data-[highlighted]:bg-accent-wash data-[highlighted]:text-ink',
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
  return <DropdownMenu.Separator className="my-1 h-px bg-line" />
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
        className={cx(
          'size-5 shrink-0 cursor-pointer rounded-full outline-none transition-transform',
          'hover:scale-110 focus-visible:scale-110',
          selected ? 'ring-2 ring-ink ring-offset-2 ring-offset-[var(--sg-surface)]' : '',
        )}
        style={{ background: color ?? 'var(--sg-accent)' }}
      />
    </DropdownMenu.Item>
  )
}

export function MenuSwatchRow({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-1.5 px-2.5 pt-1 pb-2">{children}</div>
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
        <DropdownMenu.SubContent sideOffset={4} collisionPadding={8} className={subContentClass}>
          {children}
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  )
}

/** Shared with ContextMenuSub: the two primitives cannot share components, only their look. */
export const subTriggerClass = cx(
  'flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm text-ink-soft outline-none',
  'data-[highlighted]:bg-accent-wash data-[highlighted]:text-ink data-[state=open]:bg-accent-wash data-[state=open]:text-ink',
)
export const subContentClass = cx(
  'z-50 max-h-[min(24rem,var(--radix-popper-available-height))] min-w-48 overflow-y-auto rounded-lg border border-line p-1',
  'surface shadow-pop',
)
