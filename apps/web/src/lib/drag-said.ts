import type { DndContextProps, UniqueIdentifier } from '@dnd-kit/core'
import { useTranslate } from './i18n'

type Said = NonNullable<DndContextProps['accessibility']>

/**
 * What a drag tells a screen reader, by the names on the page and in its language: left to itself,
 * dnd-kit says it in English and by identifiers. `instructions` are for a list whose lines the
 * keyboard picks up; the others offer their moves in a menu.
 */
export function useDragSaid({ name, position, instructions = '' }: {
  name: (id: UniqueIdentifier) => string
  /** From 1, among those it is moved with. */
  position: (id: UniqueIdentifier) => number
  instructions?: string
}): Said {
  const t = useTranslate()
  return {
    screenReaderInstructions: { draggable: instructions },
    announcements: {
      onDragStart: ({ active }) => t('composer.settings.reorder.picked', { setting: name(active.id) }),
      onDragOver: ({ active, over }) => over ? t('composer.settings.reorder.moved', { setting: name(active.id), position: String(position(over.id)) }) : undefined,
      onDragEnd: ({ active, over }) => over ? t('composer.settings.reorder.dropped', { setting: name(active.id), position: String(position(over.id)) }) : undefined,
      onDragCancel: ({ active }) => t('composer.settings.reorder.cancelled', { setting: name(active.id) }),
    },
  }
}

const nothing = () => undefined

/** For a list that says itself where things go. */
export const DRAG_UNSAID: Said = {
  screenReaderInstructions: { draggable: '' },
  announcements: { onDragStart: nothing, onDragOver: nothing, onDragEnd: nothing, onDragCancel: nothing },
}
