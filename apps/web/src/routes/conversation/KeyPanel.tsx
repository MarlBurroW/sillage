import { Check, Search } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { SettingsHeading } from '../../components/chat/SettingsPanel'
import { Popover } from '../../components/ui'
import { whatOpens } from '../../components/ui/Menu'
import type { ConversationToolKey } from '../../lib/toolbars'
import { focusComposer } from '../../lib/composer-focus'
import { fieldAttributes } from '../../lib/field-kind'
import { giveFocus } from '../../lib/focus-ring'
import { useRovingIn } from '../../lib/roving-focus'
import { hasWords, typedWords } from '../../lib/typed-words'

export interface KeyPanelLine {
  value: string
  /** What the search looks in, and what the line is called. */
  words: string
  icon: ReactNode
  name: ReactNode
  detail?: ReactNode
  aside?: ReactNode
  /** There, but not to choose again. */
  off?: boolean
}

interface KeyListProps {
  title: string
  hint?: ReactNode
  search: string
  lines: KeyPanelLine[]
  /** Told when the caller sorts or filters by what is typed; else every word is looked for in `words`. */
  query?: string
  onQuery?: (query: string) => void
  current?: string | null
  /** Under the search, with no line to show; nothing while they are read. */
  empty: string | null
  onPick: (value: string) => void
  onClose: () => void
  /** Between the title and the search. */
  head?: ReactNode
  foot?: ReactNode
}

/**
 * A list to choose in, under the key that opened it: that of the bar, « More » when the tool is in
 * there, or the menu of the tool beside the thread. Never a window: what one chooses is in the
 * conversation, which stays in sight.
 */
export function KeyPanel({ tool, title, onPick, onClose, ...list }: KeyListProps & { tool: ConversationToolKey }) {
  const mark = useRef<HTMLSpanElement>(null)
  const [opener] = useState(() => whatOpens()?.closest<HTMLElement>('[data-panel="workspace"] button') ?? null)
  const key = () => {
    if (opener?.isConnected && opener.checkVisibility()) return opener
    const bar = (mark.current?.closest('[data-conversation-page]') ?? document).querySelector('.desk-bar')
    return [`[data-key="${tool}"]`, '[data-toolbar-more]'].map((selector) => bar?.querySelector<HTMLElement>(selector)).find((node) => node?.checkVisibility()) ?? null
  }
  const place = useRef({ getBoundingClientRect: () => key()?.getBoundingClientRect() ?? new DOMRect(innerWidth / 2, 48) })
  const picked = useRef(false)

  return <>
    <span ref={mark} hidden />
    <Popover open label={title} side="bottom" align="end" place={place} className="set-pop w-105"
      onOpenChange={(open) => {
        // Its key closes it by itself: closed on the way down, the click would open it again.
        const at = window.event?.target
        if (!open && !(at instanceof Node && key()?.contains(at))) onClose()
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault()
        if (picked.current) focusComposer(mark.current)
        else giveFocus(key(), { still: true })
      }}>
      <KeyList {...list} title={title} onClose={onClose} onPick={(value) => { picked.current = true; onPick(value) }} />
    </Popover>
  </>
}

function KeyList({ title, hint, search, lines, query, onQuery, current, empty, onPick, onClose, head, foot }: KeyListProps) {
  const [own, setOwn] = useState('')
  const typed = query ?? own
  const wanted = typedWords(typed)
  const shown = query === undefined ? lines.filter((line) => hasWords(wanted, line.words)) : lines
  const field = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  useRovingIn(list, { items: '.set-opt' })
  const first = () => list.current?.querySelector<HTMLElement>('.set-opt:not(:disabled)')
  useLayoutEffect(() => {
    if (current) list.current?.querySelector(`[data-value="${CSS.escape(current)}"]`)?.scrollIntoView({ block: 'center' })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Only where it opens.
  }, [])

  return <>
    <SettingsHeading title={title} hint={hint} onClose={onClose} />
    {head}
    <label className="set-find">
      <Search size={14} aria-hidden="true" />
      <input {...fieldAttributes('search')} ref={field} type="search" value={typed} aria-label={search} placeholder={search}
        onChange={(event) => { setOwn(event.target.value); onQuery?.(event.target.value) }}
        onKeyDown={(event) => {
          const line = first()
          if (event.nativeEvent.isComposing || !line || !(event.key === 'ArrowDown' || (event.key === 'Enter' && typed.trim()))) return
          event.preventDefault()
          if (event.key === 'Enter') line.click()
          else line.focus()
        }} />
    </label>
    <div ref={list} className="set-list set-list-tall" onKeyDown={(event) => { if (event.key === 'ArrowUp' && event.target === first()) field.current?.focus() }}>
      {shown.length === 0 && empty ? <p role="status" className="set-none">{empty}</p> : null}
      {shown.map((line) => (
        <button key={line.value} type="button" data-value={line.value} data-two={line.detail ? '' : undefined} aria-current={line.value === current || undefined} disabled={line.off}
          onClick={() => onPick(line.value)} className="set-opt">
          {line.icon}
          <span className="set-name">
            <span className="truncate">{line.name}</span>
            {line.detail ? <span className="set-hint truncate">{line.detail}</span> : null}
          </span>
          {line.aside}
          {line.value === current ? <Check size={16} aria-hidden="true" className="shrink-0 text-accent" /> : null}
        </button>
      ))}
    </div>
    {foot ? <footer className="set-foot">{foot}</footer> : null}
  </>
}
