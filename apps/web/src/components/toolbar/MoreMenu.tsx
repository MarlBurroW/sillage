import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Pin, SlidersHorizontal } from 'lucide-react'
import { useRef, type ReactElement, type ReactNode } from 'react'
import { useTranslate } from '../../lib/i18n'
import { screenPadding } from '../../lib/screen-padding'
import { ContextMenu, ContextMenuItem, cx, useFinePointer } from '../ui'
import { MenuRoot, menuClass, menuScrollClass, separatorClass } from '../ui/Menu'

/** A button of a customizable bar, as its bar names it now: labels may follow state, unlike the settings' names. */
export interface ToolbarEntry<K extends string = string> {
  key: K
  label: string
  icon: ReactNode
  run: () => void
  /** A switch that is on: focus mode, the card shown, the side question open. */
  pressed?: boolean
  disabled?: boolean
  /**
   * A state worth a look (actions to review, the radio playing). Shown at the end of its menu row,
   * and carried by the « More » button while the entry waits inside.
   */
  indicator?: ReactNode
  /** Names that state for the « More » button's label. */
  indicatorLabel?: string
  /**
   * Opens a panel beside the « More » button: runs once the menu has closed, and keeps the focus
   * from going back to that button, which the panel would take for a click outside and close.
   */
  afterClose?: boolean
}

/**
 * The « More » menu of a bar: the buttons the account keeps one click away, each with a pin to
 * bring it back into view, then the way to customize the whole bar. The pin is a pointer shortcut;
 * the customize window does the same from the keyboard.
 */
export function MoreMenu<K extends string>({ trigger, entries, nameOf, onPin, onCustomize, side = 'bottom', align = 'end' }: {
  trigger: ReactElement
  entries: ToolbarEntry<K>[]
  /** The button's name in the pin's label, the one the customize window uses. */
  nameOf: (key: K) => string
  onPin: (key: K) => void
  onCustomize: () => void
  side?: 'bottom' | 'right'
  align?: 'start' | 'end'
}) {
  const t = useTranslate()
  const deferred = useRef<(() => void) | null>(null)
  return (
    <MenuRoot trigger={trigger}>
      <DropdownMenu.Portal>
        <DropdownMenu.Content side={side} align={align} sideOffset={4} collisionPadding={screenPadding()} data-more-menu
          onCloseAutoFocus={(event) => {
            const run = deferred.current
            if (!run) return
            deferred.current = null
            event.preventDefault()
            run()
          }}
          className={cx(menuClass, menuScrollClass, 'min-w-60')}>
          {entries.map((entry) => (
            <DropdownMenu.Item key={entry.key} disabled={entry.disabled} data-more-entry={entry.key}
              onSelect={() => { if (entry.afterClose) deferred.current = entry.run; else entry.run() }}
              className={cx(
                'group flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md py-1 pr-1 pl-2.5 text-sm outline-none pointer-coarse:min-h-12',
                'text-ink-soft data-[highlighted]:bg-accent-wash data-[highlighted]:text-ink active:bg-accent-wash active:text-ink',
                'data-[disabled]:cursor-default data-[disabled]:opacity-45',
              )}>
              <span className={cx('flex shrink-0 [&>svg]:size-4', entry.pressed && 'text-accent')}>{entry.icon}</span>
              <span className="min-w-0 flex-1 truncate">{entry.label}</span>
              {entry.indicator ? <span className="flex shrink-0 items-center">{entry.indicator}</span> : null}
              {/*
               * A pointer shortcut, hidden from assistive tech: as a menu item of its own it would be
               * a second stop on every row, and inside the row it would double the row's name. The
               * customize window does the same from the keyboard. A click here stops before the
               * row's, so the menu stays open and the button leaves it.
               */}
              <span aria-hidden="true" title={t('toolbar.pin', { item: nameOf(entry.key) })} data-more-pin={entry.key}
                onClick={(event) => { event.stopPropagation(); event.preventDefault(); onPin(entry.key) }}
                className={cx(
                  'flex size-8 shrink-0 items-center justify-center rounded text-ink-faint hover:bg-surface-high hover:text-ink',
                  // Shown on the row under the pointer; always on touch, which has no hover.
                  'opacity-0 group-data-[highlighted]:opacity-70 group-data-[highlighted]:hover:opacity-100 pointer-coarse:size-10 pointer-coarse:opacity-70',
                )}>
                <Pin size={14} />
              </span>
            </DropdownMenu.Item>
          ))}
          {entries.length > 0 ? <DropdownMenu.Separator className={separatorClass} /> : null}
          <DropdownMenu.Item onSelect={onCustomize} data-more-customize
            className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-sm text-ink-soft outline-none data-[highlighted]:bg-accent-wash data-[highlighted]:text-ink active:bg-accent-wash active:text-ink pointer-coarse:min-h-12">
            <SlidersHorizontal size={16} className="shrink-0" />
            {t('toolbar.customize')}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </MenuRoot>
  )
}

/**
 * A pinned button, with a right-click menu to put it away or customize the bar. Holding a finger on
 * it says its name instead, which nothing else tells there; the « More » menu offers both actions.
 */
export function PinnedButton({ children, onUnpin, onCustomize }: {
  children: ReactElement
  onUnpin: () => void
  onCustomize: () => void
}) {
  const t = useTranslate()
  const enabled = useFinePointer()
  if (!enabled) return children
  return (
    // A box of its own rather than the button: some buttons are components with their own
    // trigger (the actions launcher), which would not take the context menu's props.
    <ContextMenu trigger={<span className="contents">{children}</span>}>
      <ContextMenuItem icon={<Pin size={14} className="rotate-45" />} onSelect={onUnpin}>{t('toolbar.unpin')}</ContextMenuItem>
      <ContextMenuItem icon={<SlidersHorizontal size={14} />} onSelect={onCustomize}>{t('toolbar.customize')}</ContextMenuItem>
    </ContextMenu>
  )
}
