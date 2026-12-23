import * as Dialog from '@radix-ui/react-dialog'
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { restrictToParentElement, restrictToVerticalAxis } from '@dnd-kit/modifiers'
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical, X } from 'lucide-react'
import type { ReactNode } from 'react'
import type { StatusBarFormat, StatusBarWindows } from '@sillage/protocol'
import { Button, IconButton, Segmented, Switch, cx } from '../ui'
import { useTranslate } from '../../lib/i18n'
import { useMediaQuery } from '../../lib/viewport'
import type { LineItem, LineItemSpec } from '../../lib/status-bar'
import { keyboardCoordinates } from '../chat/status-bar/StatusBarSettings'

/** What the dialog needs of a line: its catalog, the account's items and their words. */
interface WallLineSettingsProps<K extends string> {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  catalog: readonly LineItemSpec<K>[]
  items: LineItem<K>[]
  save: (items: LineItem<K>[] | null) => void
  name: (key: K) => string
  description?: (key: K) => string
  /** The line as it will show, from real figures rather than samples. */
  preview: ReactNode
}

/**
 * The settings of what the wall shows, its band of indicators or its cards, like the status line's:
 * one sortable list, applied at once, under a preview.
 */
export function WallLineSettings<K extends string>({ open, onOpenChange, title, catalog, items, save, name: nameOf, description, preview }: WallLineSettingsProps<K>) {
  const t = useTranslate()
  const narrow = useMediaQuery('(max-width: 639px)')
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: keyboardCoordinates }),
  )
  const name = (key: unknown) => nameOf(key as K)
  const position = (key: unknown) => items.findIndex((item) => item.key === key) + 1
  const update = (key: K, patch: Partial<LineItem<K>>) => save(items.map((item) => (item.key === key ? { ...item, ...patch } : item)))
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    save(arrayMove(items, position(active.id) - 1, position(over.id) - 1))
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Content aria-describedby={undefined}
          className={cx(
            'surface fixed z-50 flex flex-col overflow-hidden border-line shadow-pop',
            'inset-0 border-0',
            'sm:inset-auto sm:top-1/2 sm:left-1/2 sm:max-h-[88dvh] sm:w-[min(40rem,94vw)]',
            'sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-lg sm:border',
          )}>
          <header className="flex shrink-0 items-start gap-2 border-b border-line py-1.5 pr-1 pl-4 pt-[max(0.375rem,var(--sg-safe-top))]">
            <div className="min-w-0 flex-1 py-1">
              <Dialog.Title className="text-sm font-semibold">{title}</Dialog.Title>
              <p className="text-xs text-ink-soft">{t('wall.indicators.settings.scope')}</p>
            </div>
            <Dialog.Close asChild><IconButton label={t('common.close')}><X size={18} /></IconButton></Dialog.Close>
          </header>

          <section aria-label={t('wall.indicators.settings.preview')} className="shrink-0 border-b border-line bg-sunken px-4 py-3">
            {preview}
          </section>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2">
            <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis, restrictToParentElement]} onDragEnd={onDragEnd}
              accessibility={{
                screenReaderInstructions: { draggable: t('statusBar.settings.reorderInstructions') },
                announcements: {
                  onDragStart: ({ active }) => t('composer.settings.reorder.picked', { setting: name(active.id) }),
                  onDragOver: ({ active, over }) => over ? t('composer.settings.reorder.moved', { setting: name(active.id), position: String(position(over.id)) }) : undefined,
                  onDragEnd: ({ active, over }) => over ? t('composer.settings.reorder.dropped', { setting: name(active.id), position: String(position(over.id)) }) : undefined,
                  onDragCancel: ({ active }) => t('composer.settings.reorder.cancelled', { setting: name(active.id) }),
                },
              }}>
              <SortableContext items={items.map((item) => item.key)} strategy={verticalListSortingStrategy}>
                <ul className="flex flex-col">
                  {items.map((item) => <LineRow key={item.key} item={item} name={nameOf(item.key)} description={description?.(item.key)} formats={catalog.find((spec) => spec.key === item.key)?.formats} narrow={narrow} onChange={(patch) => update(item.key, patch)} />)}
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

function LineRow<K extends string>({ item, name, description, formats, narrow, onChange }: {
  item: LineItem<K>
  name: string
  description?: string
  formats?: StatusBarFormat[]
  narrow: boolean
  onChange: (patch: Partial<LineItem<K>>) => void
}) {
  const t = useTranslate()
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: item.key })

  const controls = item.on && formats ? (
    <div className="flex flex-wrap items-center gap-1.5">
      <Segmented<StatusBarFormat> label={t('statusBar.settings.format', { item: name })} value={item.format ?? formats[0]!} onChange={(format) => onChange({ format })}
        options={formats.map((format) => ({ value: format, label: t(`statusBar.format.${format}`), text: t(`statusBar.format.${format}`) }))} />
      {item.key === 'quota' ? (
        <Segmented<StatusBarWindows> label={t('statusBar.windows.label')} value={item.windows} onChange={(windows) => onChange({ windows })}
          options={[
            { value: 'busiest', label: t('statusBar.windows.busiest'), text: t('statusBar.windows.busiest') },
            { value: 'all', label: t('statusBar.windows.all'), text: t('statusBar.windows.all') },
          ]} />
      ) : null}
    </div>
  ) : null

  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} data-wall-line-row={item.key}
      className={cx('relative flex items-start gap-1 rounded-md py-1.5 pr-1.5', isDragging ? 'z-10 bg-surface shadow-pop' : 'hover:bg-surface-high/50')}>
      {/* Only the handle starts a drag: touch scrolling stays possible over the rest of the row. */}
      <button ref={setActivatorNodeRef} type="button" {...attributes} {...listeners} aria-label={t('statusBar.settings.move', { item: name })}
        className="flex h-11 w-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-ink-faint hover:bg-surface-high hover:text-ink focus-visible:outline-2 focus-visible:outline-accent active:cursor-grabbing">
        <GripVertical size={16} />
      </button>
      <div className="flex h-11 shrink-0 items-center pr-1.5">
        <Switch checked={item.on} onCheckedChange={(on) => onChange({ on })} label={t('statusBar.settings.show', { item: name })} />
      </div>
      <div className={cx('flex min-h-11 min-w-0 flex-1 gap-x-3 gap-y-1.5 py-1.5', narrow ? cx('flex-col', !description && 'justify-center') : 'flex-wrap items-center justify-between')}>
        <div className="min-w-0">
          <span className={cx('text-sm', item.on ? 'text-ink' : 'text-ink-soft')}>{name}</span>
          {description ? <p className="text-xs text-ink-faint">{description}</p> : null}
        </div>
        {controls}
      </div>
    </li>
  )
}
