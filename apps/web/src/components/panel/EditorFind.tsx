import { closeSearchPanel, findNext, findPrevious, getSearchQuery, replaceAll, replaceNext, SearchQuery, setSearchQuery } from '@codemirror/search'
import type { EditorView, Panel, ViewUpdate } from '@codemirror/view'
import { CaseSensitive, ChevronDown, ChevronUp, Regex, Replace, WholeWord, X } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslate } from '../../lib/i18n'
import { Button, IconButton, StripSearch } from '../ui'

/** An editor whose search is open: what its strip reads and drives. */
export interface EditorSearch {
  view: EditorView
  /** Told of every change of the editor, until the function it gives back is called. */
  follow: (listener: (update: ViewUpdate) => void) => () => void
}

/**
 * In place of the package's own panel, whose fields and buttons are the browser's: the search is open
 * or closed as it decides, and drawn by the page with `EditorFind`. The editor itself keeps nothing
 * of it but the highlighted matches.
 */
export function searchElsewhere(show: (search: EditorSearch | null) => void): (view: EditorView) => Panel {
  return (view) => {
    const listeners = new Set<(update: ViewUpdate) => void>()
    const dom = document.createElement('div')
    dom.hidden = true
    return {
      dom,
      top: true,
      mount: () => {
        // The bar of panels it stands in has a rule of its own, over nothing.
        if (dom.parentElement) dom.parentElement.hidden = true
        show({ view, follow: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } } })
      },
      update: (update) => listeners.forEach((listener) => listener(update)),
      destroy: () => show(null),
    }
  }
}

/** Past this many, how many there are says nothing more, and counting them would hold up each key. */
const MOST = 999

/** Which match is selected, and how many there are. */
function countMatches({ state }: EditorView, query: SearchQuery): { at: number; of: number } {
  if (!query.valid || !query.search) return { at: 0, of: 0 }
  const { from, to } = state.selection.main
  const matches = query.getCursor(state)
  let at = 0, of = 0
  for (let match = matches.next(); !match.done && of <= MOST; match = matches.next()) {
    of++
    if (match.value.from === from && match.value.to === to) at = of
  }
  return { at, of }
}

/**
 * The strip that finds and replaces in a text, over it: ⏎ goes to the next match, ⇧⏎ to the previous
 * one, Escape closes it and gives the text back the keyboard.
 */
export function EditorFind({ search: { view, follow }, readOnly = false }: { search: EditorSearch; readOnly?: boolean }) {
  const t = useTranslate()
  const [query, setQuery] = useState(() => getSearchQuery(view.state))
  const [found, setFound] = useState(() => countMatches(view, query))
  const latest = useRef(query)
  latest.current = query
  const field = useRef<HTMLInputElement>(null)

  useEffect(() => {
    field.current?.focus()
    field.current?.select()
  }, [view])
  useEffect(() => {
    const stop = follow((update) => {
      const said = getSearchQuery(update.state)
      if (!said.eq(latest.current)) setQuery(said)
      if (update.docChanged || update.selectionSet || !said.eq(latest.current)) setFound(countMatches(view, said))
    })
    return () => { stop() }
  }, [view, follow])

  const { search, replace, caseSensitive, regexp, wholeWord } = query
  const change = (part: Partial<ConstructorParameters<typeof SearchQuery>[0]>) => {
    const next = new SearchQuery({ search, replace, caseSensitive, regexp, wholeWord, ...part })
    setQuery(next)
    view.dispatch({ effects: setSearchQuery.of(next) })
    // As one types, the first match from where one was; the text keeps its caret for the rest.
    if (part.search !== undefined && next.valid && next.search) {
      const match = next.getCursor(view.state, view.state.selection.main.from).next()
      const first = match.done ? next.getCursor(view.state).next() : match
      if (!first.done) view.dispatch({ selection: { anchor: first.value.from, head: first.value.to }, scrollIntoView: true })
    }
    setFound(countMatches(view, next))
  }
  const close = () => { closeSearchPanel(view); view.focus() }
  const step = (back: boolean) => { if (found.of) (back ? findPrevious : findNext)(view) }
  const keys = (event: KeyboardEvent, enter: () => void) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
    } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault()
      enter()
    }
  }
  const option = (label: string, on: boolean, icon: ReactNode, set: () => void) => (
    <IconButton size="sm" label={label} aria-pressed={on} onClick={set}>{icon}</IconButton>
  )
  return (
    <div role="search" aria-label={t('editor.search.find')} className="editor-find" onKeyDown={(event) => { if (event.key === 'Escape' && !event.defaultPrevented) keys(event, close) }}>
      <StripSearch ref={field} label={t('editor.search.find')} placeholder={t('editor.search.find')} value={search} onChange={(value) => change({ search: value })}
        onKeyDown={(event) => { const back = event.shiftKey; keys(event, () => step(back)) }} />
      <span role="status" className="editor-find-count">
        {!search ? null : found.of === 0 ? t('editor.search.none') : t(found.of > MOST ? 'editor.search.many' : 'editor.search.count', { at: found.at || '–', count: Math.min(found.of, MOST) })}
      </span>
      <IconButton size="sm" label={t('editor.search.previous')} disabled={!found.of} onClick={() => step(true)}><ChevronUp size={16} /></IconButton>
      <IconButton size="sm" label={t('editor.search.next')} disabled={!found.of} onClick={() => step(false)}><ChevronDown size={16} /></IconButton>
      {option(t('editor.search.matchCase'), caseSensitive, <CaseSensitive size={16} />, () => change({ caseSensitive: !caseSensitive }))}
      {option(t('editor.search.byWord'), wholeWord, <WholeWord size={16} />, () => change({ wholeWord: !wholeWord }))}
      {option(t('editor.search.regexp'), regexp, <Regex size={16} />, () => change({ regexp: !regexp }))}
      {readOnly ? null : <span className="editor-find-replace">
        <span className="desk-search">
          <Replace size={14} aria-hidden="true" />
          <input type="text" autoComplete="off" spellCheck={false} aria-label={t('editor.search.replace')} placeholder={t('editor.search.with')} value={replace}
            onChange={(event) => change({ replace: event.target.value })} onKeyDown={(event) => keys(event, () => replaceNext(view))} />
        </span>
        <Button size="low" variant="ghost" disabled={!found.of} onClick={() => replaceNext(view)}>{t('editor.search.replaceAction')}</Button>
        <Button size="low" variant="ghost" disabled={!found.of} aria-label={t('editor.search.replaceAll')} onClick={() => replaceAll(view)}>{t('editor.search.all')}</Button>
      </span>}
      <span className="flex-1" />
      <IconButton size="sm" label={t('editor.search.close')} onClick={close}><X size={16} /></IconButton>
    </div>
  )
}
