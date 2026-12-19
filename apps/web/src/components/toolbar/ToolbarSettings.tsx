import * as Dialog from '@radix-ui/react-dialog'
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { restrictToParentElement, restrictToVerticalAxis } from '@dnd-kit/modifiers'
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslate } from '../../lib/i18n'
import type { ToolbarItem } from '../../lib/toolbars'
import { keyboardCoordinates } from '../chat/status-bar/StatusBarSettings'
import { Button, IconButton, InfoHint, Switch, cx } from '../ui'

/**
 * A bar's buttons in one sortable list, as the status line's settings: the switch keeps a button in
 * view, the order is the bar's and its menu's. Changes apply at once, so the bar behind the window
 * shows the result.
 */
export function ToolbarSettings<K extends string>({ open, onOpenChange, title, fixed, items, describe, save }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  /** What never moves, behind an information icon. */
  fixed: string
  items: ToolbarItem<K>[]
  describe: (key: K) => { name: string; icon: ReactNode }
  save: (items: ToolbarItem<K>[] | null) => void
}) {
  const t = useTranslate()
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: keyboardCoordinates }),
  )
  const name = (key: unknown) => describe(key as K).name
  const position = (key: unknown) => items.findIndex((item) => item.key === key) + 1
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    save(arrayMove(items, position(active.id) - 1, position(over.id) - 1))
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Content aria-describedby={undefined} data-toolbar-settings
          className={cx(
            'surface fixed z-50 flex flex-col overflow-hidden border-line shadow-pop',
            'inset-0 border-0',
            'sm:inset-auto sm:top-1/2 sm:left-1/2 sm:max-h-[88dvh] sm:w-[min(28rem,94vw)]',
            'sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-lg sm:border',
          )}>
          <header className="flex shrink-0 items-start gap-2 border-b border-line py-1.5 pr-1 pl-4 pt-[max(0.375rem,var(--sg-safe-top))]">
            <div className="min-w-0 flex-1 py-1">
              <div className="flex items-center gap-1">
                <Dialog.Title className="text-sm font-semibold">{title}</Dialog.Title>
                <InfoHint label={t('common.about', { name: title })}>{fixed}</InfoHint>
              </div>
              <p className="text-xs text-ink-soft">{t('toolbar.settings.scope')}</p>
            </div>
            <Dialog.Close asChild><IconButton label={t('common.close')}><X size={18} /></IconButton></Dialog.Close>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2">
            <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis, restrictToParentElement]} onDragEnd={onDragEnd}
              accessibility={{
                screenReaderInstructions: { draggable: t('toolbar.settings.reorderInstructions') },
                announcements: {
                  onDragStart: ({ active }) => t('composer.settings.reorder.picked', { setting: name(active.id) }),
                  onDragOver: ({ active, over }) => over ? t('composer.settings.reorder.moved', { setting: name(active.id), position: String(position(over.id)) }) : undefined,
                  onDragEnd: ({ active, over }) => over ? t('composer.settings.reorder.dropped', { setting: name(active.id), position: String(position(over.id)) }) : undefined,
                  onDragCancel: ({ active }) => t('composer.settings.reorder.cancelled', { setting: name(active.id) }),
                },
              }}>
              <SortableContext items={items.map((item) => item.key)} strategy={verticalListSortingStrategy}>
                <ul className="flex flex-col">
                  {items.map((item) => (
                    <ItemRow key={item.key} item={item} {...describe(item.key)}
                      onPin={(on) => save(items.map((entry) => (entry.key === item.key ? { ...entry, on } : entry)))} />
                  ))}
                </ul>
              </SortableContext>
            </DndContext>
          </div>

          <footer className="flex shrink-0 items-center gap-2 border-t border-line px-4 py-2 pb-[max(0.5rem,var(--sg-safe-bottom))]">
            <Button variant="ghost" size="sm" onClick={() => save(null)}>{t('statusBar.settings.reset')}</Button>
            <span className="flex-1" />
            <Dialog.Close asChild><Button size="sm">{t('statusBar.settings.done')}</Button></Dialog.Close>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function ItemRow<K extends string>({ item, name, icon, onPin }: {
  item: ToolbarItem<K>
  name: string
  icon: ReactNode
  onPin: (on: boolean) => void
}) {
  const t = useTranslate()
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: item.key })
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} data-toolbar-item={item.key} data-pinned={item.on || undefined}
      className={cx('relative flex items-center gap-1 rounded-md pr-1.5', isDragging ? 'z-10 bg-surface shadow-pop' : 'hover:bg-surface-high/50')}>
      {/* Only the handle starts a drag: touch scrolling stays possible over the rest of the row. */}
      <button ref={setActivatorNodeRef} type="button" {...attributes} {...listeners} aria-label={t('toolbar.settings.move', { item: name })}
        className="flex h-11 w-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-ink-faint hover:bg-surface-high hover:text-ink focus-visible:outline-2 focus-visible:outline-accent active:cursor-grabbing">
        <GripVertical size={16} />
      </button>
      <span className={cx('flex shrink-0 px-1 [&>svg]:size-4', item.on ? 'text-ink-soft' : 'text-ink-faint')}>{icon}</span>
      <span className={cx('min-w-0 flex-1 truncate text-sm', item.on ? 'text-ink' : 'text-ink-soft')}>{name}</span>
      {item.on ? null : <span className="shrink-0 text-xs text-ink-faint">{t('toolbar.settings.inMore')}</span>}
      <div className="flex h-11 shrink-0 items-center pl-1.5">
        <Switch checked={item.on} onCheckedChange={onPin} label={t('toolbar.pin', { item: name })} />
      </div>
    </li>
  )
}
