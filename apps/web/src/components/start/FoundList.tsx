import { Check } from 'lucide-react'
import type { KeyboardEvent, ReactNode, RefObject } from 'react'
import { giveFocus } from '../../lib/focus-ring'
import { useRovingFocus } from '../../lib/roving-focus'

export interface Found {
  key: string
  /** 16 px. */
  icon: ReactNode
  name: string
  /** After its name, cut when there is no room. */
  about?: string | null
  /** At its end: what it is already, a lock. */
  end?: ReactNode
  selected?: boolean
  /** A way rather than a result: « Parent folder ». */
  quiet?: boolean
  onPick: () => void
  /** Where → leads, for what holds others. */
  onInto?: () => void
}

/**
 * What the field finds as one types, in a card under it rather than over the page: nothing is hidden,
 * and nothing above it moves. ↓ goes from the field into the list, ↑ on its first line and Escape back.
 */
export function FoundList({ id, label, items, field, foot, onOut }: {
  id: string
  label: string
  items: Found[]
  field: RefObject<HTMLInputElement | null>
  /** Under the last line: that there are more. */
  foot?: ReactNode
  /** Where ← leads. */
  onOut?: () => void
}) {
  const list = useRovingFocus({ items: '[role=option]', typeahead: true })
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const options = [...event.currentTarget.querySelectorAll<HTMLElement>('[role=option]')]
    const at = options.indexOf(event.target as HTMLElement)
    if (at === -1 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const back = (event.key === 'ArrowUp' && at === 0) || event.key === 'Escape'
    const way = event.key === 'ArrowRight' ? items[at]?.onInto : event.key === 'ArrowLeft' ? onOut : undefined
    if (!back && !way) return
    event.preventDefault()
    event.stopPropagation()
    way?.()
    giveFocus(field.current, { still: true })
  }
  return (
    // Before the list's own keys, which would keep the focus in it.
    <div className="start-found" onKeyDownCapture={onKeyDown}>
      <div ref={list} id={id} role="listbox" aria-label={label} className="start-found-list">
        {items.map((item) => (
          <button key={item.key} type="button" role="option" aria-selected={item.selected ?? false} data-quiet={item.quiet ? '' : undefined}
            onClick={item.onPick} onDoubleClick={item.onInto} className="start-found-row">
            {item.icon}
            <span className="start-found-name">{item.name}</span>
            <span className="start-found-about">{item.about}</span>
            {item.end}
            {item.selected ? <Check size={16} aria-hidden="true" className="start-option-on" /> : null}
          </button>
        ))}
      </div>
      {foot ? <p className="start-found-foot">{foot}</p> : null}
    </div>
  )
}
