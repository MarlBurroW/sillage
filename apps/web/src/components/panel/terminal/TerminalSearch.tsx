import type { SearchAddon } from '@xterm/addon-search'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslate } from '../../../lib/i18n'
import { searchDecorations } from '../../../lib/terminal-theme'
import { fieldAttributes } from '../../../lib/field-kind'
import { IconButton, StripSearch } from '../../ui'

/**
 * Search in the history: in the strip of the panel, or on a phone over the terminal's top right
 * corner. Enter goes to the next match, Shift+Enter to the previous, Escape closes.
 */
export function TerminalSearch({ search, strip = false, onClose }: { search: SearchAddon; strip?: boolean; onClose: () => void }) {
  const t = useTranslate()
  const input = useRef<HTMLInputElement>(null)
  const [term, setTerm] = useState('')
  const [results, setResults] = useState<{ index: number; count: number } | null>(null)

  useEffect(() => {
    input.current?.focus()
    input.current?.select()
    const subscription = search.onDidChangeResults(({ resultIndex, resultCount }) => setResults({ index: resultIndex, count: resultCount }))
    return () => {
      subscription.dispose()
      search.clearDecorations()
    }
  }, [search])

  const options = (incremental: boolean) => ({ incremental, decorations: searchDecorations() })
  const next = () => term && search.findNext(term, options(false))
  const previous = () => term && search.findPrevious(term, options(false))
  const look = (value: string) => {
    setTerm(value)
    if (value) search.findNext(value, options(true))
    else {
      search.clearDecorations()
      setResults(null)
    }
  }
  const found = term && results ? (results.count === 0 ? t('terminal.search.none') : `${results.index + 1}/${results.count}`) : null
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      if (event.shiftKey) previous()
      else next()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
  }

  if (strip) {
    return (
      <>
        <StripSearch ref={input} value={term} onChange={look} label={t('terminal.search.label')} placeholder={t('terminal.search.placeholder')} onKeyDown={onKeyDown} />
        {found ? <span role="status" className="terms-found">{found}</span> : null}
        <IconButton label={t('terminal.search.previous')} size="sm" onClick={previous} disabled={!term}><ChevronUp size={16} /></IconButton>
        <IconButton label={t('terminal.search.next')} size="sm" onClick={next} disabled={!term}><ChevronDown size={16} /></IconButton>
      </>
    )
  }

  return (
    <div className="absolute top-1.5 right-3 z-10 flex items-center gap-0.5 rounded-md border border-line bg-surface py-0.5 pr-0.5 pl-2 shadow-md">
      <input
        {...fieldAttributes('search')}
        ref={input}
        value={term}
        onChange={(event) => look(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder={t('terminal.search.placeholder')}
        aria-label={t('terminal.search.label')}
        className="w-36 bg-transparent text-xs text-ink outline-none placeholder:text-ink-faint"
      />
      <span className="min-w-10 text-right text-[0.625rem] text-ink-faint tabular-nums">
        {found}
      </span>
      <IconButton label={t('terminal.search.previous')} size="sm" onClick={previous} disabled={!term}>
        <ChevronUp size={14} />
      </IconButton>
      <IconButton label={t('terminal.search.next')} size="sm" onClick={next} disabled={!term}>
        <ChevronDown size={14} />
      </IconButton>
      <IconButton label={t('terminal.search.close')} size="sm" onClick={onClose}>
        <X size={14} />
      </IconButton>
    </div>
  )
}
