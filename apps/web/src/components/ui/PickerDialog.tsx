import * as Dialog from '@radix-ui/react-dialog'
import { foldForMatch } from '@sillage/protocol'
import { Check, ChevronDown, Search, X } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { useTranslate } from '../../lib/i18n'
import { useScrolledPart } from '../../lib/scrolled-part'
import { IconButton } from './Button'
import { cx } from './cx'
import { useFinePointer } from './InfoHint'

export interface PickerChoice {
  value: string
  label: string
  /** A few words under the label. */
  detail?: string
  /** At the end of the row: what tells two close choices apart. */
  aside?: string
  /** Found by these words too. */
  keywords?: string
}

export interface PickerGroup {
  /** None for what leads the list. */
  title?: string
  choices: PickerChoice[]
}

/**
 * One choice among too many for a menu, thousands at times: a window with a search field, where a
 * click chooses and closes. Select and Segmented show a few choices without one.
 */
export function PickerDialog({ open, onOpenChange, title, search, groups, action, value, onPick }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  /** What to type: « City or region ». */
  search: string
  groups: PickerGroup[]
  /** A control of its own beside a row, such as hearing a voice. */
  action?: (choice: PickerChoice) => ReactNode
  value: string
  onPick: (value: string) => void
}) {
  const t = useTranslate()
  const fine = useFinePointer()
  const field = useRef<HTMLInputElement>(null)
  const opener = useRef<Element | null>(null)
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        {/* Over the panel it may open from, which sits higher than a page. */}
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Content
          aria-describedby={undefined}
          // Ready to search, except on touch: the keyboard would cover the list before anything was asked.
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            opener.current = document.activeElement
            const ready = fine ? field.current : event.currentTarget as HTMLElement
            ready?.focus()
          }}
          // Radix only gives the keyboard back to a trigger of its own.
          onCloseAutoFocus={(event) => { event.preventDefault(); if (opener.current instanceof HTMLElement) opener.current.focus() }}
          // A steady height: the field being typed in must not move as the list shrinks.
          className="surface fixed top-[max(1rem,var(--sg-viewport-top,0px))] left-1/2 z-50 flex h-[min(34rem,calc(var(--sg-app-height,100dvh)-2rem))] w-[min(30rem,calc(100vw-1.5rem))] -translate-x-1/2 flex-col rounded-xl border border-line shadow-pop outline-none sm:top-24 sm:h-[min(34rem,calc(100dvh-8rem))]"
        >
          <header className="flex shrink-0 items-center gap-2 py-1.5 pr-1.5 pl-4">
            <Dialog.Title className="flex-1 text-sm font-semibold">{title}</Dialog.Title>
            <Dialog.Close asChild><IconButton label={t('common.close')}><X size={18} /></IconButton></Dialog.Close>
          </header>
          <Choices field={field} search={search} groups={groups} action={action} value={value} onPick={(picked) => { onOpenChange(false); onPick(picked) }} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/** In rem, the height of a title, of a row and of a row with a detail: `useScrolledPart` draws only those in view. */
const TITLE = 2
const ROW = 2.75
const DETAILED_ROW = 3

/** Each group and choice with its place in the list. */
function place(groups: PickerGroup[]) {
  let end = 0
  let count = 0
  const add = (height: number) => {
    const top = end
    end += height
    return { top, height, bottom: end }
  }
  const placed = groups.map(({ title, choices }) => ({
    title,
    top: add(title ? TITLE : 0).top,
    rows: choices.map((choice) => ({ choice, index: count++, ...add(choice.detail ? DETAILED_ROW : ROW) })),
  }))
  return { placed, rows: placed.flatMap((group) => group.rows), height: end }
}

/** Mounted with the window: each opening starts from an empty search, at the current choice. */
function Choices({ field, search, groups, action, value, onPick }: {
  field: RefObject<HTMLInputElement | null>
  search: string
  groups: PickerGroup[]
  action?: (choice: PickerChoice) => ReactNode
  value: string
  onPick: (value: string) => void
}) {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const { placed, rows, height } = useMemo(() => {
    const terms = foldForMatch(query).trim().split(/\s+/).filter(Boolean)
    if (terms.length === 0) return place(groups.filter((group) => group.choices.length > 0))
    return place(groups
      .map((group) => ({ ...group, choices: group.choices.filter((choice) => {
        const text = foldForMatch([choice.label, choice.detail, choice.aside, choice.keywords, group.title].filter(Boolean).join(' '))
        return terms.every((term) => text.includes(term))
      }) }))
      .filter((group) => group.choices.length > 0))
  }, [groups, query])

  const list = useRef<HTMLDivElement>(null)
  /** The row the keyboard is on, or about to reach: drawn wherever the list is, or it would lose it. */
  const [held, setHeld] = useState(() => rows.findIndex(({ choice }) => choice.value === value))
  const buttonOf = (index: number) => list.current?.querySelector<HTMLButtonElement>(`[data-choice-row="${index}"] [data-choice]`)
  const rowOf = (target: EventTarget) => Number((target as HTMLElement).closest<HTMLElement>('[data-choice-row]')?.dataset['choiceRow'] ?? -1)
  // In braces: recent browsers answer a scroll with a promise, which React would take for a cleanup.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Only where it opens.
  useLayoutEffect(() => { void buttonOf(held)?.scrollIntoView({ block: 'center' }) }, [])
  const { from, to } = useScrolledPart(list)

  const reach = (index: number) => {
    flushSync(() => setHeld(index))
    buttonOf(index)?.focus()
  }
  const move = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const index = rowOf(event.target)
    if (index < 0) return
    event.preventDefault()
    reach((index + (event.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length)
  }

  return (
    <>
      <div className="mx-3 mb-2 flex shrink-0 items-center gap-2 rounded-lg border border-line bg-sunken px-3 focus-within:border-accent">
        <Search size={15} className="shrink-0 text-ink-faint" />
        <input
          ref={field}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setHeld(-1)
            // What Enter would pick comes first.
            if (list.current) list.current.scrollTop = 0
          }}
          aria-label={search}
          placeholder={search}
          className="h-10 min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-ink-faint pointer-coarse:text-base"
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key !== 'ArrowDown' && event.key !== 'Enter') return
            event.preventDefault()
            const first = rows[0]
            if (!first) return
            if (event.key === 'ArrowDown') reach(0)
            // Nothing typed, nothing chosen: Enter must not take the first of the list.
            else if (query.trim()) onPick(first.choice.value)
          }}
        />
      </div>
      <div
        ref={list}
        onKeyDown={move}
        onFocus={(event) => setHeld(rowOf(event.target))}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-[max(0.375rem,var(--sg-safe-bottom))]"
      >
        <div className="relative" style={{ height: `${height}rem` }}>
          {placed.map((group, position) => (
            <section key={group.title ?? position} aria-label={group.title}>
              {group.title ? <h3 className="absolute inset-x-0 flex items-end px-2.5 pb-1 text-[0.6875rem] font-semibold text-ink-faint" style={{ top: `${group.top}rem`, height: `${TITLE}rem` }}>{group.title}</h3> : null}
              {group.rows.filter(({ top, bottom, index }) => (bottom > from && top < to) || index === held).map(({ choice, index, top, height: own }) => (
                <div
                  key={choice.value}
                  data-choice-row={index}
                  style={{ top: `${top}rem`, height: `${own}rem` }}
                  className={cx('absolute inset-x-0 flex items-center gap-1 rounded-md pr-1 transition-colors', choice.value === value ? 'bg-accent-wash' : 'focus-within:bg-surface-high hover:bg-surface-high')}
                >
                  <button
                    type="button"
                    data-choice={choice.value}
                    aria-pressed={choice.value === value}
                    onClick={() => onPick(choice.value)}
                    className="flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-md px-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{choice.label}</span>
                      {choice.detail ? <span className="block truncate text-xs text-ink-faint">{choice.detail}</span> : null}
                    </span>
                    {choice.aside ? <span className="shrink-0 text-xs text-ink-faint tabular-nums">{choice.aside}</span> : null}
                    {choice.value === value ? <Check size={15} aria-hidden className="shrink-0 text-accent" /> : null}
                  </button>
                  {action?.(choice)}
                </div>
              ))}
            </section>
          ))}
        </div>
        {rows.length === 0 ? <p role="status" className="px-2.5 py-8 text-center text-sm text-ink-faint">{t('common.picker.empty')}</p> : null}
      </div>
    </>
  )
}

/** Opens a PickerDialog, showing the choice made: the look of Select, for longer lists. */
export function PickerButton({ label, value, className, onClick }: {
  label: string
  /** The current choice, as shown. */
  value: string
  className?: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-label={`${label}: ${value}`}
      aria-haspopup="dialog"
      onClick={onClick}
      className={cx('tap-target flex min-w-0 items-center gap-2 rounded-md border border-line bg-sunken px-3 text-left text-sm text-ink transition-colors hover:border-line-strong focus-visible:outline-2 focus-visible:outline-accent', className)}
    >
      <span className="min-w-0 flex-1 truncate">{value}</span>
      <ChevronDown size={16} aria-hidden className="shrink-0 text-ink-faint" />
    </button>
  )
}
