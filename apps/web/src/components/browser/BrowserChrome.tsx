import { ArrowLeft, ArrowRight, Bot, House, ListChecks, LoaderCircle, Lock, LockOpen, Plus, RotateCw, Search, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { DEFAULT_SEARCH_ENGINE, engineSearchUrl, looksLikeAddress, type BrowserProfileSiteDto, type BrowserSuggestionDto, type BrowserTabDto, type SearchEngine } from '@sillage/protocol'
import { hostOf, useBrowserSuggestions } from '../../lib/browsers'
import { useTranslate } from '../../lib/i18n'
import { useUserSettings } from '../../lib/user-settings'
import { IconButton, cx } from '../ui'
import { Tooltip } from '../ui/Tooltip'
import { SITE_STATUS, siteHost, siteNeedsPerson } from './BrowserProfileSites'
import { SiteIcon } from './SiteIcon'

/**
 * The browser's own controls around a live page, laid out as desktop browsers do: tabs on a darker
 * strip, the active one joined to the toolbar below it; history, home and the address, which
 * suggests followed sites and pages opened before; and for a profile, its followed sites as a
 * bookmarks bar. Layout only; `BrowserPane` holds the connection and decides what each place offers.
 */

/** What a tab shows: its title, else its host, else that it is new. */
export function tabLabel(tab: BrowserTabDto, blank: string): string {
  if (tab.title && tab.title !== tab.url) return tab.title
  try {
    const url = new URL(tab.url)
    return url.protocol === 'about:' ? blank : url.host || tab.url
  } catch {
    return tab.url || blank
  }
}

/**
 * Tabs side by side, shrinking as they multiply, then scrolling. `onClose` and `onNew` are
 * offered where people manage tabs. The watched tab shows its page loading in place of its icon.
 * The tab the agent works in carries its mark, and on a profile's screen a conversation's tab
 * says whose it is: two tabs of one title could not be told apart (audit of card #234, n°19).
 */
export function BrowserTabs({ tabs, watching, loading, agentTab = null, onWatch, onClose, onNew }: {
  tabs: BrowserTabDto[]
  watching: string | null
  loading: boolean
  /** The tab the agent acts in, while one is connected. */
  agentTab?: string | null
  onWatch: (targetId: string) => void
  onClose?: (targetId: string) => void
  onNew?: () => void
}) {
  const t = useTranslate()
  const blank = t('browser.newTab.title')
  return (
    // The line under the strip is an inset shadow, which the active tab covers: a border would be
    // clipped out of its reach by the strip's scrolling.
    <div role="tablist" aria-label={t('browser.tabs')} data-browser-tabs
      className="flex shrink-0 items-end gap-0.5 overflow-x-auto bg-sunken px-2 pt-1.5 shadow-[inset_0_-1px_0_var(--color-line)] [scrollbar-width:none]">
      {tabs.map((tab) => {
        const active = tab.targetId === watching
        return (
          <div key={tab.targetId} className={cx(
            'group relative flex h-8 w-56 min-w-20 shrink items-center rounded-t-lg text-xs transition-colors',
            active ? 'z-10 border border-b-0 border-line bg-surface text-ink' : 'text-ink-soft hover:bg-surface/55 hover:text-ink',
          )}>
            <button type="button" role="tab" aria-selected={active}
              title={[tab.url, tab.targetId === agentTab ? t('browser.tab.agent') : null, tab.conversationTitle ? t('browser.tab.conversation', { title: tab.conversationTitle }) : null].filter(Boolean).join('\n')}
              onClick={() => onWatch(tab.targetId)} className="flex h-full min-w-0 flex-1 items-center gap-2 pr-2 pl-2.5 text-left" data-browser-tab>
              {active && loading
                ? <LoaderCircle size={14} aria-hidden className="shrink-0 text-accent motion-safe:animate-spin" />
                : <SiteIcon host={hostOf(tab.url)} size={14} />}
              <span className="min-w-0 flex-1 truncate">{tabLabel(tab, blank)}</span>
              {tab.targetId === agentTab ? <Bot size={12} aria-label={t('browser.tab.agent')} className="shrink-0 text-accent" data-browser-agent-tab /> : null}
              {tab.conversationTitle ? <span className="max-w-[42%] truncate rounded-sm bg-accent/10 px-1 text-3xs text-accent" title={t('browser.tab.conversation', { title: tab.conversationTitle })}>{tab.conversationTitle}</span> : null}
            </button>
            {/* The last tab stays: there would be nothing left to show or type an address into. */}
            {onClose && tabs.length > 1 ? (
              <button type="button" aria-label={t('browser.closeTab')} onClick={() => onClose(tab.targetId)}
                className={cx('mr-1 shrink-0 rounded-full p-1 text-ink-faint hover:bg-sunken hover:text-ink', !active && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100')}
                data-browser-close-tab>
                <X size={12} />
              </button>
            ) : null}
          </div>
        )
      })}
      {onNew ? <IconButton label={t('browser.newTab')} size="sm" className="mb-0.5 shrink-0" onClick={onNew} data-browser-new-tab><Plus size={14} /></IconButton> : null}
    </div>
  )
}

/** An address as a browser shows it: secure ones without their scheme, a blank page as nothing. */
function shownAddress(url: string | undefined): string {
  if (!url || url === 'about:blank') return ''
  return url.replace(/^https:\/\//, '')
}

/**
 * Typed text to a page: an address as is (the daemon adds its scheme, `http://` for a local host),
 * anything else a search with the account's engine.
 */
function destination(text: string, engine: SearchEngine): string {
  const value = text.trim()
  return looksLikeAddress(value) ? value : engineSearchUrl(engine, value)
}

/** A suggestion's address as shown: without scheme nor `www.`. */
function bare(url: string): string {
  return url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^www\./, '').replace(/\/$/, '')
}

/**
 * History, home, the address and the screen's own buttons on one line where the view is wide; on
 * a narrow one (a conversation panel, a phone) the address takes the line below, a URL needing the
 * width to be read. A thin bar under it moves while the page loads.
 */
export function BrowserToolbar({ url, loading, onHistory, onNavigate, actions, inline = false, onHome, profileId, addressRef }: {
  url: string | undefined
  loading: boolean
  onHistory: (action: 'back' | 'forward' | 'reload' | 'stop') => void
  onNavigate: (url: string) => void
  /** The screen's own buttons, at the end of the line. */
  actions: ReactNode
  /** One line whatever the width: the buttons are elsewhere, in the bar of a phone. */
  inline?: boolean
  /** Opens a profile's home page. */
  onHome?: () => void
  /** The profile whose followed sites and history the address suggests; none, no suggestions. */
  profileId?: string | null
  /** The address field, for the shortcut that focuses it (Ctrl or Cmd + L). */
  addressRef?: RefObject<HTMLInputElement | null>
}) {
  const t = useTranslate()
  return (
    <div className="relative shrink-0 border-b border-line bg-surface">
      <div className="flex flex-wrap items-center gap-0.5 px-2 py-1.5">
        <IconButton label={t('browser.back')} size="sm" onClick={() => onHistory('back')}><ArrowLeft size={15} /></IconButton>
        <IconButton label={t('browser.forward')} size="sm" onClick={() => onHistory('forward')}><ArrowRight size={15} /></IconButton>
        {loading
          ? <IconButton label={t('browser.stop')} size="sm" onClick={() => onHistory('stop')}><X size={15} /></IconButton>
          : <IconButton label={t('browser.reload')} size="sm" onClick={() => onHistory('reload')}><RotateCw size={14} /></IconButton>}
        {onHome ? <IconButton label={t('browser.home')} size="sm" onClick={onHome} data-browser-home><House size={15} /></IconButton> : null}
        <div className={inline ? 'min-w-0 flex-1 px-1' : 'order-last basis-full pt-1 @2xl:order-none @2xl:min-w-0 @2xl:flex-1 @2xl:basis-auto @2xl:px-1 @2xl:pt-0'}>
          <AddressField url={url} profileId={profileId ?? null} onNavigate={onNavigate} inputRef={addressRef} />
        </div>
        {inline ? null : <span className="flex-1 @2xl:hidden" />}
        {actions}
      </div>
      {loading ? <div className="absolute inset-x-0 bottom-0 h-0.5 bg-accent motion-safe:animate-pulse" data-browser-loading /> : null}
    </div>
  )
}

/** Completion offered inline for typed text: the rest of a suggested host, selected so typing replaces it. */
interface Completion {
  typed: string
  value: string
  url: string
}

/**
 * The address field. While someone types, it lists followed sites and pages opened before (a
 * profile's, from the daemon), arrows move through them, Enter opens the highlighted one; the first
 * host that starts with what was typed completes inline, as desktop browsers do. Focused on a
 * blank tab, it lists the followed sites and most visited pages straight away.
 */
export function AddressField({ desk = false, locked = false, url, profileId, onNavigate, onLeave, inputRef }: {
  /** Drawn as the search of a strip. */
  desk?: boolean
  /** Read only, while someone else drives. */
  locked?: boolean
  url: string | undefined
  profileId: string | null
  onNavigate: (url: string) => void
  /** The address is sent, or given up: whoever draws the page gives it the focus. */
  onLeave?: () => void
  inputRef?: RefObject<HTMLInputElement | null>
}) {
  const t = useTranslate()
  // Where typed text that is not an address goes: the account's choice, under Sillage browsers.
  const engine = useUserSettings().data?.searchEngine ?? DEFAULT_SEARCH_ENGINE
  const own = useRef<HTMLInputElement | null>(null)
  const [address, setAddress] = useState('')
  const [editing, setEditing] = useState(false)
  /** What the person typed; null while the field still shows the page's address. */
  const [typed, setTyped] = useState<string | null>(null)
  const [highlight, setHighlight] = useState(-1)
  const [completion, setCompletion] = useState<Completion | null>(null)
  const inserting = useRef(false)
  const open = editing && typed !== null
  const { data } = useBrowserSuggestions(profileId, typed ?? '', open)
  const suggestions = useMemo(() => (open ? data ?? [] : []), [open, data])

  // The address follows the page unless someone is typing in it.
  useEffect(() => {
    if (!editing) setAddress(shownAddress(url))
  }, [url, editing])

  // Inline completion, once suggestions for the typed text arrive: only while typing forward, the
  // caret at the end, and for a host (no path, no spaces).
  useEffect(() => {
    if (!open || !typed || !inserting.current || /[\s/]/.test(typed)) return
    const field = own.current
    if (!field || field.value !== typed || field.selectionStart !== typed.length) return
    const lower = typed.toLowerCase().replace(/^[a-z]+:\/\//, '')
    for (const suggestion of suggestions) {
      const host = suggestion.host.replace(/:\d+$/, '')
      const form = [host, host.replace(/^www\./, '')].find((candidate) => candidate.startsWith(lower) && candidate.length > lower.length)
      if (!form) continue
      const value = typed + form.slice(lower.length)
      setCompletion({ typed, value, url: suggestion.url })
      setAddress(value)
      return
    }
  }, [open, typed, suggestions])

  useLayoutEffect(() => {
    const field = own.current
    if (field && completion && field.value === completion.value) field.setSelectionRange(completion.typed.length, completion.value.length)
  }, [completion, address])

  const leave = () => {
    own.current?.blur()
    onLeave?.()
  }
  const go = (target: string) => {
    onNavigate(target)
    leave()
  }
  const submit = () => {
    const chosen = suggestions[highlight]
    if (chosen) go(chosen.url)
    else if (completion && address === completion.value) go(completion.url)
    else if (address.trim()) go(destination(address, engine))
  }
  const change = (event: ChangeEvent<HTMLInputElement>) => {
    const inputType = (event.nativeEvent as InputEvent).inputType ?? 'insertText'
    inserting.current = inputType.startsWith('insert')
    setCompletion(null)
    setAddress(event.target.value)
    setTyped(event.target.value)
    setHighlight(-1)
  }
  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' && suggestions.length) {
      event.preventDefault()
      setHighlight((index) => Math.min(index + 1, suggestions.length - 1))
    } else if (event.key === 'ArrowUp' && suggestions.length) {
      event.preventDefault()
      setHighlight((index) => Math.max(index - 1, -1))
    } else if (event.key === 'Escape') {
      event.preventDefault()
      // First the suggestions and completion go, then the typing: back to the page's address.
      if (open && (suggestions.length || completion)) {
        if (completion) setAddress(completion.typed)
        setCompletion(null)
        setTyped(null)
        setHighlight(-1)
      } else {
        setAddress(shownAddress(url))
        leave()
      }
    }
  }

  const secure = url?.startsWith('https://')
  const plain = url?.startsWith('http://')
  const Icon = editing || (!secure && !plain) ? Search : secure ? Lock : LockOpen

  return (
    <form className={desk ? 'browser-address' : 'relative'} onSubmit={(event) => { event.preventDefault(); if (!locked) submit() }}>
      <label className={desk ? 'desk-search' : 'relative flex items-center'}>
        <Icon size={desk ? 14 : 13} aria-label={editing ? undefined : secure ? t('browser.secure') : plain ? t('browser.notSecure') : undefined}
          className={cx(!desk && 'pointer-events-none absolute left-3', plain && !editing ? 'text-caution' : 'text-ink-faint')} />
        <input
          ref={(element) => {
            own.current = element
            if (inputRef) inputRef.current = element
          }}
          name="address"
          readOnly={locked}
          role="combobox"
          aria-expanded={suggestions.length > 0}
          aria-controls="browser-suggestions"
          aria-autocomplete="both"
          aria-activedescendant={highlight >= 0 ? `browser-suggestion-${highlight}` : undefined}
          aria-label={t('browser.address')}
          placeholder={t('browser.address.placeholder')}
          value={address}
          onFocus={(event) => {
            if (locked) return
            setEditing(true)
            // The full address to edit, selected as a browser does; a blank tab suggests at once.
            const full = url && url !== 'about:blank' ? url : ''
            setAddress(full)
            setTyped(full ? null : '')
            setHighlight(-1)
            const field = event.target
            // Selecting takes the focus back: an address sent before this frame, on a busy machine,
            // left the field on the previous page's.
            requestAnimationFrame(() => { if (document.activeElement === field) field.select() })
          }}
          onBlur={() => {
            setEditing(false)
            setTyped(null)
            setCompletion(null)
            setHighlight(-1)
          }}
          onChange={change}
          onKeyDown={keyDown}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          enterKeyHint="go"
          autoComplete="off"
          className={desk ? undefined : 'h-8 w-full min-w-0 rounded-full border border-transparent bg-sunken pr-3 pl-8 text-sm text-ink placeholder:text-ink-faint hover:border-line focus:border-accent focus:bg-surface focus:outline-none'}
          data-browser-address
        />
      </label>
      {suggestions.length > 0 ? (
        <ul id="browser-suggestions" role="listbox" aria-label={t('browser.suggestions')} data-browser-suggestions
          className={desk ? 'browser-suggestions' : 'surface absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-xl border border-line py-1 shadow-pop'}>
          {suggestions.map((suggestion, index) => (
            <SuggestionRow key={suggestion.url} id={`browser-suggestion-${index}`} suggestion={suggestion} active={index === highlight}
              onPick={(event) => { event.preventDefault(); go(suggestion.url) }} onHover={() => setHighlight(index)} />
          ))}
        </ul>
      ) : null}
    </form>
  )
}

function SuggestionRow({ id, suggestion, active, onPick, onHover }: {
  id: string
  suggestion: BrowserSuggestionDto
  active: boolean
  onPick: (event: MouseEvent) => void
  onHover: () => void
}) {
  const t = useTranslate()
  const address = bare(suggestion.url)
  return (
    // A press rather than a click: the field keeps its focus, and the list its place, until then.
    <li id={id} role="option" aria-selected={active} onMouseDown={onPick} onMouseEnter={onHover} data-browser-suggestion
      className={cx('browser-suggestion flex cursor-default items-center gap-3 px-3 py-1.5 text-sm', active && 'bg-accent-wash')}>
      <SiteIcon host={suggestion.host} />
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className="truncate text-ink">{suggestion.title || address}</span>
        {suggestion.title ? <span className="truncate text-xs text-ink-faint">{address}</span> : null}
      </span>
      {suggestion.kind === 'site' ? <span className="shrink-0 text-2xs text-ink-faint">{t('browser.bookmarks')}</span> : null}
    </li>
  )
}

/**
 * A profile's followed sites under the toolbar, as a bookmarks bar: one click opens a site in the
 * tab (with Ctrl or Cmd, in a new one), a dot marks one that needs the person, and the last button
 * leads to the sites' own view.
 */
export function BrowserBookmarks({ sites, onOpen, onManage }: {
  sites: BrowserProfileSiteDto[]
  onOpen: (url: string, newTab: boolean) => void
  onManage?: () => void
}) {
  const t = useTranslate()
  return (
    <nav aria-label={t('browser.bookmarks')} data-browser-bookmarks
      className="flex shrink-0 items-center gap-0.5 overflow-x-auto border-b border-line bg-surface px-2 py-0.5 [scrollbar-width:none]">
      {sites.map((site) => {
        const attention = siteNeedsPerson(site)
        return (
          <Tooltip key={site.id} label={`${site.domain} · ${t(SITE_STATUS[site.status].label)}`}>
            <button type="button" data-browser-bookmark={site.domain}
              onClick={(event) => onOpen(site.url, event.ctrlKey || event.metaKey)}
              onAuxClick={(event) => { if (event.button === 1) onOpen(site.url, true) }}
              className="relative flex h-7 max-w-44 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs text-ink-soft hover:bg-sunken hover:text-ink">
              <SiteIcon host={siteHost(site)} size={14} />
              <span className="truncate">{site.domain}</span>
              {attention ? <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-critical" data-browser-bookmark-attention /> : null}
            </button>
          </Tooltip>
        )
      })}
      <span className="flex-1" />
      {onManage ? <IconButton label={t('browser.bookmarks.manage')} size="sm" onClick={onManage} data-browser-bookmarks-manage><ListChecks size={14} /></IconButton> : null}
    </nav>
  )
}
