import { RefreshCw, Search, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { fieldAttributes } from '../../lib/field-kind'
import { useTranslate } from '../../lib/i18n'
import { useRefreshPullRequests } from '../../lib/pull-request-inbox'
import { IconButton, cx } from '../ui'

/** The list's filter and its two buttons, for whichever header carries them. */
export function usePullSearch() {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const refresh = useRefreshPullRequests()
  const toggle = () => {
    setOpen((value) => !value)
    setQuery('')
    if (!open) requestAnimationFrame(() => input.current?.focus())
  }
  return {
    query,
    buttons: <>
      <IconButton label={t('pulls.search')} size="sm" aria-expanded={open} onClick={toggle}><Search size={14} /></IconButton>
      <IconButton label={t('pulls.refresh')} size="sm" disabled={refresh.isPending} onClick={() => refresh.mutate()}>
        <RefreshCw size={14} className={cx(refresh.isPending && 'motion-safe:animate-spin')} />
      </IconButton>
    </>,
    field: open ? (
      <div className="sidebar-session-filter mt-1">
        <Search size={14} />
        <input {...fieldAttributes('search')} ref={input} type="search" value={query} onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); toggle() } }}
          aria-label={t('pulls.search')} placeholder={t('pulls.search')} />
        <IconButton label={t('shell.sessions.clear')} size="sm" onClick={() => { setQuery(''); input.current?.focus() }}><X size={13} /></IconButton>
      </div>
    ) : null,
  }
}
