import { ArrowLeft, ArrowRight, Bot, ChevronDown, Hand, House, KeyRound, LoaderCircle, Plus, RefreshCw, SlidersHorizontal, X } from 'lucide-react'
import { useRef, type RefObject } from 'react'
import type { BrowserProfileSiteDto, BrowserTabDto } from '@sillage/protocol'
import { hostOf } from '../../lib/browsers'
import { giveFocus } from '../../lib/focus-ring'
import { useTranslate } from '../../lib/i18n'
import { modPressed } from '../../lib/keys'
import { useRovingFocus, useRovingIn } from '../../lib/roving-focus'
import { Button, IconButton, InfoHint, KeyTip, Tooltip } from '../ui'
import { AddressField, tabLabel } from './BrowserChrome'
import { SITE_STATUS } from './BrowserProfileSites'
import { SiteIcon } from './SiteIcon'
// The strip of its tabs is the panel's; a browser's own page has no panel to bring it.
import '../panel/panel.css'
import './browser.css'

/**
 * The browser's own controls on larger screens: lines of the panel's tools, or of the page a profile
 * has to itself (`page`), which is a browser window: tabs first, and larger. Layout only, as
 * `BrowserChrome`, which a phone keeps.
 */

export function DeskBrowserTabs({ tabs, watching, loading, agentTab, page, onWatch, onClose, onNew }: {
  tabs: BrowserTabDto[]
  watching: string | null
  loading: boolean
  /** The tab the agent acts in, while one is connected. */
  agentTab: string | null
  page: boolean
  onWatch: (targetId: string) => void
  onClose: (targetId: string) => void
  onNew: () => void
}) {
  const t = useTranslate()
  const line = useRef<HTMLDivElement>(null)
  useRovingIn(line, { rows: '[data-browser-tab]', others: true, axis: 'x', loop: true })
  // The last tab stays: there would be nothing left to show or type an address into.
  const closable = tabs.length > 1
  return (
    <div ref={line} data-browser-tabs data-page={page || undefined} className="tool-tabs browser-tabs">
      <div role="group" aria-label={t('browser.tabs')} className="contents">
        {tabs.map((tab, index) => {
          const active = tab.targetId === watching
          const agent = tab.targetId === agentTab
          const name = tabLabel(tab, t('browser.newTab.title'))
          const close = () => onClose(tab.targetId)
          return (
            <div key={tab.targetId} data-on={active || undefined} className="tool-tab" onAuxClick={(event) => { if (event.button === 1 && closable) close() }}>
              <Tooltip side="bottom" label={<KeyTip label={name} detail={[tab.url, agent ? t('browser.tab.agent') : null, tab.conversationTitle ? t('browser.tab.conversation', { title: tab.conversationTitle }) : null].filter(Boolean).join('\n')} />}>
                <button type="button" aria-current={active || undefined} onClick={() => onWatch(tab.targetId)} className="tool-tab-name" data-browser-tab
                  onKeyDown={(event) => {
                    if (event.key !== 'Delete' || !closable) return
                    event.preventDefault()
                    close()
                    const rest = line.current?.querySelectorAll<HTMLElement>('[data-browser-tab]')
                    giveFocus(rest?.[index + 1] ?? rest?.[index - 1])
                  }}>
                  {active && loading ? <LoaderCircle size={14} aria-hidden="true" className="shrink-0 text-accent motion-safe:animate-spin" />
                    : page ? <SiteIcon host={hostOf(tab.url)} size={14} /> : null}
                  {agent ? page ? <Bot size={14} aria-label={t('browser.tab.agent')} className="shrink-0 text-accent" data-browser-agent-tab /> : <span role="img" aria-label={t('browser.tab.agent')} className="tool-tab-dot bg-accent" data-browser-agent-tab /> : null}
                  <span className="truncate">{name}</span>
                  {tab.conversationTitle ? <span className="tool-tab-place">{tab.conversationTitle}</span> : null}
                </button>
              </Tooltip>
              {closable ? <button type="button" tabIndex={-1} aria-label={t('browser.closeTab')} onClick={close} className="tool-tab-close" data-browser-close-tab><X size={14} aria-hidden="true" /></button> : null}
            </div>
          )
        })}
      </div>
      <IconButton label={t('browser.newTab')} size="sm" onClick={onNew} data-browser-new-tab><Plus size={16} /></IconButton>
    </div>
  )
}

/** History, home and the address. A thin line under it moves while the page loads. */
export function DeskBrowserBar({ url, loading, locked, page, onHistory, onNavigate, onHome, profileId, addressRef, onLeave }: {
  url: string | undefined
  loading: boolean
  /** Someone else drives: the address is read, not typed. */
  locked: boolean
  page: boolean
  onHistory: (action: 'back' | 'forward' | 'reload' | 'stop') => void
  onNavigate: (url: string) => void
  onHome?: () => void
  profileId: string | null
  addressRef: RefObject<HTMLInputElement | null>
  /** The address is sent, or given up: the page takes the focus. */
  onLeave: () => void
}) {
  const t = useTranslate()
  const keys = useRovingFocus<HTMLDivElement>({ axis: 'x' })
  return (
    <div data-page={page || undefined} className="browser-bar">
      <div ref={keys} role="toolbar" aria-label={t('browser.toolbar')} className="flex shrink-0 gap-1">
        <IconButton label={t('browser.back')} size="sm" onClick={() => onHistory('back')}><ArrowLeft size={16} /></IconButton>
        <IconButton label={t('browser.forward')} size="sm" onClick={() => onHistory('forward')}><ArrowRight size={16} /></IconButton>
        <IconButton label={t(loading ? 'browser.stop' : 'browser.reload')} size="sm" onClick={() => onHistory(loading ? 'stop' : 'reload')}>{loading ? <X size={16} /> : <RefreshCw size={16} />}</IconButton>
        {onHome ? <IconButton label={t('browser.home')} size="sm" onClick={onHome} data-browser-home><House size={16} /></IconButton> : null}
      </div>
      <AddressField desk locked={locked} url={url} profileId={profileId} onNavigate={onNavigate} onLeave={onLeave} inputRef={addressRef} />
      {loading ? <span className="browser-loading" data-browser-loading /> : null}
    </div>
  )
}

/** A profile's followed sites, each with its state: a press opens one in the tab, with ⌘ or Ctrl in another. */
export function DeskBrowserSites({ sites, onOpen, onManage }: {
  sites: BrowserProfileSiteDto[]
  onOpen: (url: string, newTab: boolean) => void
  onManage: () => void
}) {
  const t = useTranslate()
  const line = useRovingFocus<HTMLDivElement>({ axis: 'x' })
  return (
    <nav ref={line} aria-label={t('browser.bookmarks')} data-browser-bookmarks className="browser-sites">
      <div className="browser-sites-list edge-fade">
        {sites.map((site) => {
          const status = SITE_STATUS[site.status]
          return (
            <Tooltip key={site.id} side="bottom" label={<KeyTip label={site.domain} detail={t(status.label)} />}>
              <button type="button" data-browser-bookmark={site.domain} className="desk-strip-button"
                onClick={(event) => onOpen(site.url, modPressed(event))}
                onAuxClick={(event) => { if (event.button === 1) onOpen(site.url, true) }}>
                <span role="img" aria-label={t(status.label)} data-tone={status.tone} className="browser-site-state" />
                <span className="truncate">{site.domain}</span>
              </button>
            </Tooltip>
          )
        })}
      </div>
      <Tooltip side="bottom" label={t('browser.bookmarks.manage')}>
        <button type="button" onClick={onManage} data-browser-bookmarks-manage aria-label={t('browser.bookmarks.manage')} className="desk-strip-button">
          <SlidersHorizontal aria-hidden="true" />{t('browser.bookmarks.manageShort')}
        </button>
      </Tooltip>
    </nav>
  )
}

/**
 * Who drives the page, always in view under it (card #234): the agent at work, with the hand to take;
 * the person who took it, with the hand to give back; someone else; nobody, with when the browser
 * closes by itself; or, on a profile's page, a conversation's tab, driven from its own panel.
 */
export function DeskHand({ hand, agentBusy, agentConnected, conversationTitle, onTake }: {
  hand: 'mine' | 'other' | null
  agentBusy: boolean
  agentConnected: boolean
  conversationTitle: string | null
  onTake: (take: boolean) => void
}) {
  const t = useTranslate()
  const [state, text] = conversationTitle !== null ? ['tab', t('browser.hand.conversationTab', { title: conversationTitle })]
    : hand === 'mine' ? ['mine', t('browser.hand.mine')]
    : hand === 'other' ? ['other', t('browser.hand.other')]
    : agentBusy ? ['agent', t('browser.hand.agent')]
    : ['idle', t(agentConnected ? 'browser.agentConnected' : 'browser.agentIdle')]
  return (
    <div className="tool-foot">
      <span role="status" className="min-w-0 flex-1" data-browser-hand={state}>
        {text}
        {state === 'idle' ? <InfoHint label={t('browser.idleClose.label')}>{t('browser.idleClose')}</InfoHint> : null}
      </span>
      {state === 'mine' ? <Button size="sm" variant="secondary" onClick={() => onTake(false)} data-browser-release>{t('browser.release')}</Button> : null}
      {state === 'agent' ? <Button size="sm" icon={<Hand size={16} />} onClick={() => onTake(true)} data-browser-take>{t('browser.takeOver')}</Button> : null}
    </div>
  )
}

/** The profile a conversation's browser works in, beside the name of the tool: it opens the list of the others. */
export function DeskProfile({ name, unsaved, ...props }: { name: string; unsaved: number }) {
  const t = useTranslate()
  return (
    <button type="button" {...props} aria-label={`${t('browser.profile.switch', { name })}${unsaved ? `, ${t(unsaved > 1 ? 'browser.keep.chip.other' : 'browser.keep.chip.one', { count: unsaved })}` : ''}`} data-browser-profile-badge className="desk-strip-button browser-profile">
      {unsaved ? <KeyRound aria-hidden="true" data-browser-keep className="text-caution" /> : null}
      <span className="truncate">{name}</span>
      <ChevronDown aria-hidden="true" className="desk-strip-arrow" />
    </button>
  )
}
