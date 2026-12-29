import { DndContext, closestCenter, type DragEndEvent } from '@dnd-kit/core'
import { restrictToParentElement, restrictToVerticalAxis } from '@dnd-kit/modifiers'
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical } from 'lucide-react'
import { useState, type KeyboardEvent, type ReactNode } from 'react'
import { useDragSaid } from '../../lib/drag-said'
import { DRAG_GRIP, useDragSensors } from '../../lib/drag-sensors'
import { useTranslate } from '../../lib/i18n'
import type { ToolbarItem } from '../../lib/toolbars'
import { usePhoneLayout } from '../../lib/viewport'
import { keyboardCoordinates } from '../chat/status-bar/StatusBarSettings'
import { Button, KeyTip, Switch, Tooltip, cx } from '../ui'
import * as Sheet from '../ui/Sheet'
import '../../styles/line-aside.css'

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
  const sensors = useDragSensors({ keyboard: keyboardCoordinates })
  const name = (key: unknown) => describe(key as K).name
  const position = (key: unknown) => items.findIndex((item) => item.key === key) + 1
  const said = useDragSaid({ name, position, instructions: t('toolbar.settings.reorderInstructions') })
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    save(arrayMove(items, position(active.id) - 1, position(over.id) - 1))
  }

  // By the arrows on a grip, without the pick up and the drop that a drag by the keyboard asks for.
  const phone = usePhoneLayout()
  const [moved, setMoved] = useState('')
  const step = (key: K, by: 1 | -1) => {
    const from = position(key) - 1
    const to = from + by
    if (to < 0 || to >= items.length) return
    save(arrayMove(items, from, to))
    setMoved(t('composer.settings.reorder.dropped', { setting: name(key), position: String(to + 1) }))
  }

  return (
    <Sheet.Root open={open} onOpenChange={onOpenChange}>
      <Sheet.Content width="form" size="full" data-toolbar-settings>
        {phone ? <Sheet.Header title={title} detail={t('toolbar.settings.scope')} hint={fixed} />
          : <Sheet.Header title={title} hint={<><span className="mb-2 block">{t('toolbar.settings.scope')}</span>{fixed}</>} />}

        <Sheet.Body className={phone ? 'px-2 py-2' : 'py-2 pr-4 pl-3'}>
          <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis, restrictToParentElement]} onDragEnd={onDragEnd} accessibility={said}>
            <SortableContext items={items.map((item) => item.key)} strategy={verticalListSortingStrategy}>
              <ul className="flex flex-col">
                {items.map((item) => (
                  <ItemRow key={item.key} item={item} {...describe(item.key)} onStep={phone ? undefined : (by) => step(item.key, by)}
                    onPin={(on) => save(items.map((entry) => (entry.key === item.key ? { ...entry, on } : entry)))} />
                ))}
              </ul>
            </SortableContext>
          </DndContext>
          {phone ? null : <span role="status" className="sr-only">{moved}</span>}
        </Sheet.Body>

        <Sheet.Footer className={phone ? 'px-4 py-2 [--sheet-end:0.5rem]' : undefined}>
          <Button variant="ghost" size="sm" className={phone ? undefined : '-ml-3'} onClick={() => save(null)}>{t('statusBar.settings.reset')}</Button>
          <span className="flex-1" />
          <Sheet.Close asChild><Button size="sm">{t('statusBar.settings.done')}</Button></Sheet.Close>
        </Sheet.Footer>
      </Sheet.Content>
    </Sheet.Root>
  )
}

function ItemRow<K extends string>({ item, name, icon, onPin, onStep }: {
  item: ToolbarItem<K>
  name: string
  icon: ReactNode
  onPin: (on: boolean) => void
  /** On larger screens: ↑ and ↓ on the grip move it by one. */
  onStep?: (by: 1 | -1) => void
}) {
  const t = useTranslate()
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: item.key })
  if (onStep) {
    const keys = (event: KeyboardEvent<HTMLButtonElement>) => {
      if (isDragging || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return listeners?.onKeyDown?.(event)
      event.preventDefault()
      onStep(event.key === 'ArrowDown' ? 1 : -1)
    }
    return (
      <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} data-toolbar-item={item.key} data-pinned={item.on || undefined} data-on={item.on ? '' : undefined} data-dragging={isDragging ? '' : undefined} className="wall-line">
        <Tooltip label={<KeyTip label={t('toolbar.settings.move', { item: name })} shortcut="↑ ↓" />} disabled={isDragging}>
          <button ref={setActivatorNodeRef} type="button" {...attributes} {...listeners} {...DRAG_GRIP} onKeyDown={keys} aria-label={t('toolbar.settings.move', { item: name })} className="wall-line-grip"><GripVertical size={16} /></button>
        </Tooltip>
        <span aria-hidden="true" className={cx('flex shrink-0 [&>svg]:size-4', item.on ? 'text-ink-soft' : 'text-ink-faint')}>{icon}</span>
        <span className="wall-line-name">{name}</span>
        <span className="flex-1" />
        {item.on ? null : <span className="shrink-0 text-xs text-ink-faint">{t('toolbar.settings.inMore')}</span>}
        <Switch checked={item.on} onCheckedChange={onPin} label={t('toolbar.pin', { item: name })} />
      </li>
    )
  }
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} data-toolbar-item={item.key} data-pinned={item.on || undefined}
      className={cx('relative flex items-center gap-1 rounded-md pr-1.5', isDragging ? 'z-10 bg-surface shadow-pop' : 'hover:bg-surface-high/50')}>
      {/* Only the handle starts a drag: touch scrolling stays possible over the rest of the row. */}
      <button ref={setActivatorNodeRef} type="button" {...attributes} {...listeners} {...DRAG_GRIP} aria-label={t('toolbar.settings.move', { item: name })}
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
