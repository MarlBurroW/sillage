import { useEffect, useRef, type ReactNode } from 'react'
import { cx } from '../ui'

export interface Suggestion {
  key: string
  icon: ReactNode
  /** Before the name, which gives way to it: the number of a card. */
  mark?: ReactNode
  name: ReactNode
  /** The name and the detail are paths or words to type, not prose. */
  mono?: 'name' | 'detail' | 'both'
  detail?: ReactNode
  /** What else the line offers, beside what a press on it does. */
  aside?: ReactNode
}

/** Where the message field finds the line it is on (`aria-activedescendant`). */
export const SUGGESTIONS_ID = 'composer-suggestions'
export const suggestionId = (index: number) => `composer-suggestion-${index}`

/**
 * What the sign one types under the caret may stand for: a file, a card, a session, a command. One
 * drawing for all four, over the composer and never in its flow. The field keeps the focus and moves
 * through it. Not on a phone, whose lists have a finger's lines.
 */
export function SuggestionList({ label, items, empty, active, onPick, onHover }: {
  label: string
  items: Suggestion[]
  /** What it says with no line to show; nothing while the first answer is on its way. */
  empty: string | null
  active: number
  onPick: (index: number) => void
  onHover: (index: number) => void
}) {
  const list = useRef<HTMLUListElement>(null)
  // Within the list, without moving the conversation behind it.
  useEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [active])

  return (
    <div className="suggest" data-suggestions="">
      <p aria-hidden="true" className="suggest-title">{label}</p>
      {items.length === 0 && empty ? <p role="status" className="suggest-none">{empty}</p> : null}
      <ul ref={list} role="listbox" id={SUGGESTIONS_ID} aria-label={label} hidden={items.length === 0}>
        {items.map((item, index) => (
          <li key={item.key} role="presentation" data-on={index === active || undefined} onMouseEnter={() => onHover(index)} className="suggest-line">
            {/* On the way down: a click would take the focus from the field, which closes the list before it is answered. */}
            <button type="button" role="option" id={suggestionId(index)} tabIndex={-1} aria-selected={index === active} onMouseDown={(event) => { event.preventDefault(); onPick(index) }}>
              <span className="suggest-icon">{item.icon}</span>
              {item.mark ? <span className="shrink-0 text-ink-faint tabular-nums">{item.mark}</span> : null}
              <span className={cx('suggest-name', (item.mono === 'name' || item.mono === 'both') && 'font-mono')}>{item.name}</span>
              {item.detail ? <span className={cx('suggest-detail', (item.mono === 'detail' || item.mono === 'both') && 'font-mono')}>{item.detail}</span> : null}
            </button>
            {item.aside}
          </li>
        ))}
      </ul>
    </div>
  )
}
