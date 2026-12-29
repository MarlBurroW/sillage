import { DndContext, closestCenter, type DragEndEvent } from '@dnd-kit/core'
import { restrictToParentElement, restrictToVerticalAxis } from '@dnd-kit/modifiers'
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical } from 'lucide-react'
import { useState, type KeyboardEvent, type ReactNode } from 'react'
import type { StatusBarFormat, StatusBarWindows } from '@sillage/protocol'
import { Button, InfoHint, KeyTip, Segmented, Switch, Tooltip, cx } from '../ui'
import * as Sheet from '../ui/Sheet'
import { useDragSaid } from '../../lib/drag-said'
import { DRAG_GRIP, useDragSensors } from '../../lib/drag-sensors'
import { useTranslate } from '../../lib/i18n'
import { useMediaQuery, usePhoneLayout } from '../../lib/viewport'
import type { LineItem, LineItemSpec } from '../../lib/status-bar'
import { keyboardCoordinates } from '../chat/status-bar/StatusBarSettings'
import '../../styles/line-aside.css'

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
  /** Room for the forms some lines come in, on larger screens. */
  wide?: boolean
  /** Which line it is, on larger screens: it stands clear of the one under the composer. */
  place?: 'wall' | 'status'
  /** For whom it applies; the wall's by default. */
  scope?: string
}

/**
 * The settings of what the wall shows, its band of indicators or its cards, like the status line's:
 * one sortable list, applied at once, under a preview. On larger screens it stands at the right of the
 * wall, which shows each change by itself.
 */
export function WallLineSettings<K extends string>({ open, onOpenChange, title, catalog, items, save, name: nameOf, description, preview, wide = false, place = 'wall', scope }: WallLineSettingsProps<K>) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const narrow = useMediaQuery('(max-width: 639px)')
  const sensors = useDragSensors({ keyboard: keyboardCoordinates })
  const name = (key: unknown) => nameOf(key as K)
  const position = (key: unknown) => items.findIndex((item) => item.key === key) + 1
  const said = useDragSaid({ name, position, instructions: t('statusBar.settings.reorderInstructions') })
  const update = (key: K, patch: Partial<LineItem<K>>) => save(items.map((item) => (item.key === key ? { ...item, ...patch } : item)))
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    save(arrayMove(items, position(active.id) - 1, position(over.id) - 1))
  }

  // By the arrows on a grip, without the pick up and the drop that a drag by the keyboard asks for.
  const [moved, setMoved] = useState('')
  const step = (key: K, by: 1 | -1) => {
    const from = position(key) - 1
    const to = from + by
    if (to < 0 || to >= items.length) return
    save(arrayMove(items, from, to))
    setMoved(t('composer.settings.reorder.dropped', { setting: name(key), position: String(to + 1) }))
  }
  const list = (
    <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis, restrictToParentElement]} onDragEnd={onDragEnd} accessibility={said}>
      <SortableContext items={items.map((item) => item.key)} strategy={verticalListSortingStrategy}>
        <ul className="flex flex-col">
          {items.map((item) => <LineRow key={item.key} item={item} name={nameOf(item.key)} description={description?.(item.key)} formats={catalog.find((spec) => spec.key === item.key)?.formats} narrow={narrow} onChange={(patch) => update(item.key, patch)} onStep={(by) => step(item.key, by)} />)}
        </ul>
      </SortableContext>
    </DndContext>
  )

  if (!phone) return (
    <Sheet.Root open={open} onOpenChange={onOpenChange}>
      <Sheet.Content className="wall-aside" data-wide={wide ? '' : undefined} data-place={place}>
        <Sheet.Header title={title} hint={scope ?? t('wall.indicators.settings.scope')} />
        {preview ? <section aria-label={t('wall.indicators.settings.preview')} className="wall-aside-preview">{preview}</section> : null}
        <Sheet.Body>{list}</Sheet.Body>
        <span role="status" className="sr-only">{moved}</span>
        <Sheet.Footer>
          <Button variant="ghost" size="sm" className="-ml-3" onClick={() => save(null)}>{t('statusBar.settings.reset')}</Button>
          <span className="flex-1" />
          <Sheet.Close asChild><Button size="sm">{t('statusBar.settings.done')}</Button></Sheet.Close>
        </Sheet.Footer>
      </Sheet.Content>
    </Sheet.Root>
  )
  return (
    <Sheet.Root open={open} onOpenChange={onOpenChange}>
      <Sheet.Content width="40rem" size="full">
        <Sheet.Header title={title} detail={t('wall.indicators.settings.scope')} />

        <section aria-label={t('wall.indicators.settings.preview')} className="shrink-0 border-b border-line bg-sunken px-4 py-3">
          {preview}
        </section>

        <Sheet.Body className="px-2 py-2">{list}</Sheet.Body>

        <Sheet.Footer className="px-4 py-2 [--sheet-end:0.5rem]">
          <Button variant="ghost" size="sm" onClick={() => save(null)}>{t('statusBar.settings.reset')}</Button>
          <span className="flex-1" />
          <Sheet.Close asChild><Button size="sm">{t('statusBar.settings.done')}</Button></Sheet.Close>
        </Sheet.Footer>
      </Sheet.Content>
    </Sheet.Root>
  )
}

function LineRow<K extends string>({ item, name, description, formats, narrow, onChange, onStep }: {
  item: LineItem<K>
  name: string
  description?: string
  formats?: StatusBarFormat[]
  narrow: boolean
  onChange: (patch: Partial<LineItem<K>>) => void
  onStep: (by: 1 | -1) => void
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: item.key })

  if (!phone) {
    const keys = (event: KeyboardEvent<HTMLButtonElement>) => {
      if (isDragging || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return listeners?.onKeyDown?.(event)
      event.preventDefault()
      onStep(event.key === 'ArrowDown' ? 1 : -1)
    }
    return (
      <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} data-wall-line-row={item.key} data-on={item.on ? '' : undefined} data-dragging={isDragging ? '' : undefined} className="wall-line">
        <Tooltip label={<KeyTip label={t('statusBar.settings.move', { item: name })} shortcut="↑ ↓" />} disabled={isDragging}>
          <button ref={setActivatorNodeRef} type="button" {...attributes} {...listeners} {...DRAG_GRIP} onKeyDown={keys} aria-label={t('statusBar.settings.move', { item: name })} className="wall-line-grip"><GripVertical size={16} /></button>
        </Tooltip>
        <span className="wall-line-name">{name}</span>
        {description ? <InfoHint label={name}>{description}</InfoHint> : null}
        <span className="flex-1" />
        {item.on && formats ? <>
          {item.key === 'quota' ? <Segmented<StatusBarWindows> low label={t('statusBar.windows.label')} value={item.windows} onChange={(windows) => onChange({ windows })}
            options={(['busiest', 'all'] as const).map((value) => ({ value, label: t(`statusBar.windows.${value}`) }))} /> : null}
          <Segmented<StatusBarFormat> low label={t('statusBar.settings.format', { item: name })} value={item.format ?? formats[0]!} onChange={(format) => onChange({ format })}
            options={formats.map((format) => ({ value: format, label: t(`statusBar.format.${format}`) }))} />
        </> : null}
        <Switch checked={item.on} onCheckedChange={(on) => onChange({ on })} label={t('statusBar.settings.show', { item: name })} />
      </li>
    )
  }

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
      <button ref={setActivatorNodeRef} type="button" {...attributes} {...listeners} {...DRAG_GRIP} aria-label={t('statusBar.settings.move', { item: name })}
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
