import { Globe, Hand, Keyboard, LoaderCircle, MonitorPlay, Power, X } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type WheelEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import type { BrowserClientMessage } from '@sillage/protocol'
import { browserProfilePath, useBrowserLive, useBrowserProfile, useBrowserProfileSites, useCloseBrowser, type BrowserTarget } from '../../lib/browsers'
import { useTranslate } from '../../lib/i18n'
import { useMediaQuery } from '../../lib/viewport'
import { BrowserBookmarks, BrowserTabs, BrowserToolbar } from './BrowserChrome'
import { PhoneKeyboard, useFitViewport, useTouchGesture } from './touch-driving'
import { PanelEmptyState } from '../panel/PanelEmptyState'
import { Badge, Banner, Button, EmptyState, IconButton, cx } from '../ui'

/** CDP modifier bits: Alt 1, Ctrl 2, Meta 4, Shift 8. */
function modifiersOf(event: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): number {
  return (event.altKey ? 1 : 0) | (event.ctrlKey ? 2 : 0) | (event.metaKey ? 4 : 0) | (event.shiftKey ? 8 : 0)
}

const BUTTONS = ['left', 'middle', 'right'] as const

/** Apple keyboards: history is Cmd + [ and ], Option + arrows moving by word in a field. */
const APPLE = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/**
 * Text bound for the viewer's clipboard that arrives after the key press: the page's selection,
 * read from the browser on the server. Safari keeps the gesture only for a write started within
 * it, which a `ClipboardItem` holding the coming text allows; elsewhere a later write is accepted.
 * Nothing selected: the clipboard keeps what it had.
 */
function copyWhenReady(text: Promise<string>): void {
  const blob = text.then((value) => {
    if (!value) throw new Error('Nothing selected')
    return new Blob([value], { type: 'text/plain' })
  })
  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]).catch(() => {})
      return
    }
  } catch {
    // An older browser without promised clipboard items: the plain write below.
  }
  void text.then((value) => (value ? navigator.clipboard?.writeText(value) : undefined)).catch(() => {})
}

/**
 * A browser, live: a conversation's or a profile's. Watching is passive; taking over forwards
 * pointer, wheel and keyboard to the page, for a login or a challenge the agent cannot pass, then
 * hands back by switching off. The agent keeps its own connection throughout.
 *
 * A profile's screen is a browser of its own: always in control (it is opened to sign in), with
 * tabs people open and close, and the page laid out at the size of the view, like a window. A
 * conversation's panel stays compact: the agent's browser, watched until someone takes over. When
 * that agent works in a profile, the panel shows the profile's browser and offers what belongs to
 * it: its home page and address suggestions, and its followed sites once someone takes over.
 */
export function BrowserPane({ target, onSites }: {
  target: BrowserTarget
  /** Opens the profile's followed sites, from the bookmarks bar. */
  onSites?: () => void
}) {
  const t = useTranslate()
  const live = useBrowserLive(target)
  const close = useCloseBrowser()
  const navigate = useNavigate()
  const own = target.kind === 'profile'
  // The profile whose browser this is: the screen's own, or the one the conversation's agent
  // works in. One the viewer may not use (another account's) answers nothing, and stays plain.
  const profileId = target.kind === 'profile' ? target.profileId : live.browser?.profile?.id ?? null
  const { data: profile } = useBrowserProfile(profileId ?? '', profileId !== null)
  const { data: siteList } = useBrowserProfileSites(profileId ?? '', profileId !== null)
  const [control, setControl] = useState(own)
  // The person asked for the agent's browser and waits for it to start.
  const [opening, setOpening] = useState(false)
  const image = useRef<HTMLImageElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const address = useRef<HTMLInputElement | null>(null)

  const tabs = live.browser?.tabs ?? []
  const current = tabs.find((tab) => tab.targetId === live.watching) ?? null

  useEffect(() => {
    if (control) surface.current?.focus()
  }, [control])

  // When the view appears, take the panel's initial focus (its close button, whose tooltip would
  // cover this toolbar), but never focus someone is using elsewhere, such as the composer.
  const shown = live.browser !== null
  useEffect(() => {
    if (shown) setOpening(false)
  }, [shown])
  useEffect(() => {
    const active = document.activeElement
    if (shown && (active === document.body || active?.hasAttribute('data-panel-initial-focus'))) surface.current?.focus({ preventScroll: true })
  }, [shown])

  // Phones: the page fits the view while driven, a finger taps and scrolls, and the keyboard
  // opens when a tap lands in a text field (or from the toolbar, where a browser refuses that).
  const coarse = useMediaQuery('(pointer: coarse)')
  const keyboard = useRef<HTMLTextAreaElement | null>(null)
  const touch = useTouchGesture(live.send)
  // The view's padding and the frame's border count out of the page's size, where there are some.
  useFitViewport(surface, control && shown, live.send, `${live.connected}:${shown}`, { always: own, inset: own ? 0 : 18 })
  useEffect(() => {
    if (!coarse || !control || !live.editable) return
    if (live.editable.value) keyboard.current?.focus({ preventScroll: true })
    else keyboard.current?.blur()
  }, [live.editable, coarse, control])

  if (!live.browser) {
    // A profile's browser is starting (opening the view launches it), unless it could not. A
    // conversation's waits for its agent, or for the person to open it and prepare a page.
    return (
      <PanelEmptyState>
        {own
          ? live.error ? <Banner tone="critical">{live.error}</Banner> : <EmptyState icon={<LoaderCircle size={22} className="motion-safe:animate-spin" />} title={t('browser.profile.starting')} />
          : (
            <>
              {live.error ? <Banner tone="critical">{live.error}</Banner> : null}
              <EmptyState
                icon={<Globe size={22} />}
                title={t('browser.empty.title')}
                description={t('browser.empty.description')}
                action={(
                  <Button size="sm" icon={<MonitorPlay size={14} />} busy={opening && !live.error} disabled={!live.connected}
                    onClick={() => {
                      setOpening(true)
                      // Opened to be used: in control from the start, as on a profile's screen.
                      setControl(true)
                      live.send({ t: 'open' })
                    }}
                    data-browser-open>
                    {t('browser.open')}
                  </Button>
                )}
              />
            </>
          )}
      </PanelEmptyState>
    )
  }

  /** Pointer position in page CSS pixels, from the displayed (letterboxed) image, and page pixels per screen pixel. */
  const pagePoint = (event: { clientX: number; clientY: number }) => {
    const img = image.current
    if (!img || !live.frame) return null
    const box = img.getBoundingClientRect()
    const scale = Math.min(box.width / live.frame.width, box.height / live.frame.height)
    const left = box.left + (box.width - live.frame.width * scale) / 2
    const top = box.top + (box.height - live.frame.height * scale) / 2
    const x = (event.clientX - left) / scale
    const y = (event.clientY - top) / scale
    if (x < 0 || y < 0 || x > live.frame.width || y > live.frame.height) return null
    return { x, y, ratio: 1 / scale }
  }

  const pointer = (type: 'mousePressed' | 'mouseReleased' | 'mouseMoved') => (event: PointerEvent<HTMLDivElement>) => {
    if (!control) return
    if (event.pointerType === 'touch') {
      event.preventDefault()
      touch(type === 'mousePressed' ? 'down' : type === 'mouseReleased' ? 'up' : 'move', event, pagePoint)
      return
    }
    const point = pagePoint(event)
    if (!point) return
    // Moves only matter while a button is down (drags) or for hover menus; throttle the rest by
    // sending them without click counts.
    if (type === 'mouseMoved' && event.buttons === 0 && event.pointerType !== 'mouse') return
    event.preventDefault()
    // Preventing the press also prevents the focus it would give: keys typed after clicking into
    // the page (say, once an address was entered) would otherwise go nowhere.
    if (type === 'mousePressed') surface.current?.focus({ preventScroll: true })
    const button = type === 'mouseMoved' ? (event.buttons === 0 ? 'none' : 'left') : BUTTONS[event.button] ?? 'left'
    live.send({ t: 'mouse', type, x: point.x, y: point.y, button, clickCount: type === 'mouseMoved' ? 0 : 1, modifiers: modifiersOf(event) })
  }

  const wheel = (event: WheelEvent<HTMLDivElement>) => {
    if (!control) return
    const point = pagePoint(event)
    if (!point) return
    live.send({ t: 'wheel', x: point.x, y: point.y, deltaX: event.deltaX, deltaY: event.deltaY, modifiers: modifiersOf(event) })
  }

  /**
   * A desktop browser's shortcuts, kept by the view rather than sent to the page: the address,
   * reloading (rather than reloading Sillage itself), going back and forward.
   */
  const shortcut = (event: KeyboardEvent<HTMLDivElement>): (() => void) | null => {
    const command = event.metaKey || event.ctrlKey
    const letter = event.key.toLowerCase()
    if (command && !event.altKey && letter === 'l') return () => address.current?.focus()
    if (event.key === 'F5' || (command && !event.altKey && letter === 'r')) return () => live.send({ t: 'history', action: 'reload' })
    if (APPLE ? event.metaKey && event.key === '[' : event.altKey && !command && event.key === 'ArrowLeft') return () => live.send({ t: 'history', action: 'back' })
    if (APPLE ? event.metaKey && event.key === ']' : event.altKey && !command && event.key === 'ArrowRight') return () => live.send({ t: 'history', action: 'forward' })
    return null
  }

  const key = (type: 'keyDown' | 'keyUp') => (event: KeyboardEvent<HTMLDivElement>) => {
    if (!control) return
    const action = shortcut(event)
    if (action) {
      event.preventDefault()
      if (type === 'keyDown') action()
      return
    }
    // Copying takes the page's selection to this device's clipboard; the key still reaches the
    // page, whose own copy or cut handlers may matter (a cut removes the text).
    if (type === 'keyDown' && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && ['c', 'x'].includes(event.key.toLowerCase())) copyWhenReady(live.selection())
    // Leave the browser's own shortcuts alone except those that edit text. Letters in either case:
    // with Caps Lock on, Ctrl+A would otherwise select all of Sillage rather than the page.
    const named = event.key.length === 1 ? event.key.toLowerCase() : event.key
    if ((event.metaKey || event.ctrlKey) && !['a', 'c', 'x', 'z', 'Backspace'].includes(named)) return
    // Pasting goes through the paste event, as text.
    if ((event.metaKey || event.ctrlKey) && named === 'v') return
    event.preventDefault()
    const printable = event.key.length === 1 && !event.ctrlKey && !event.metaKey
    const message: BrowserClientMessage = {
      t: 'key',
      type,
      key: event.key,
      code: event.code,
      keyCode: event.keyCode || undefined,
      modifiers: modifiersOf(event),
      ...(printable && type === 'keyDown' ? { text: event.key } : event.key === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}),
    }
    live.send(message)
  }

  const actions = <>
    {coarse && control ? (
      <IconButton
        label={t('browser.keyboard')}
        size="sm"
        // Keeps the field focused through the press, so a second press closes the keyboard.
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => {
          const field = keyboard.current
          if (!field) return
          if (document.activeElement === field) field.blur()
          else field.focus({ preventScroll: true })
        }}
        data-browser-keyboard-toggle
      >
        <Keyboard size={15} />
      </IconButton>
    ) : null}
    {own ? null : (
      <IconButton
        label={control ? t('browser.release') : t('browser.takeOver')}
        size="sm"
        aria-pressed={control}
        className={cx(control && 'bg-accent/15 text-accent')}
        onClick={() => setControl((value) => !value)}
      >
        <Hand size={15} />
      </IconButton>
    )}
    {own ? (
      <IconButton label={t('browser.closeProfile')} size="sm" disabled={close.isPending} onClick={() => close.mutate(target)} data-browser-close><Power size={14} /></IconButton>
    ) : live.browser.profile ? (
      // From a conversation, a profile's browser is shared with others: only its own screen closes it.
      <Badge tone="accent">{t('browsers.profile', { name: live.browser.profile.name })}</Badge>
    ) : (
      <IconButton label={t('browser.close')} size="sm" disabled={close.isPending} onClick={() => close.mutate(target)}><X size={15} /></IconButton>
    )}
  </>

  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      {/* Tabs where people manage them: a profile's screen, a panel someone drives, or several open. */}
      {own || control || tabs.length > 1 ? (
        <BrowserTabs
          tabs={tabs}
          watching={live.watching}
          loading={live.loading}
          onWatch={(targetId) => live.send({ t: 'watch', targetId })}
          // A sign-in popup left open after an abandoned login would otherwise stay forever.
          onClose={(targetId) => live.send({ t: 'closeTab', targetId })}
          // From a conversation's panel too: a tab the person opens there is one they prepare for the agent.
          onNew={() => {
            live.send({ t: 'newTab' })
            setControl(true)
          }}
        />
      ) : null}
      <BrowserToolbar
        url={current?.url}
        loading={live.loading}
        onHistory={(action) => live.send({ t: 'history', action })}
        onNavigate={(url) => live.send({ t: 'navigate', url })}
        actions={actions}
        home={profile?.homeUrl ?? null}
        onHome={profile ? () => live.send({ t: 'home' }) : undefined}
        profileId={profile?.id ?? null}
        addressRef={address}
      />
      {/* In a conversation's panel, the bar waits for a takeover: watching, the page is the agent's. */}
      {profile && siteList?.sites.length && (own || control) ? (
        <BrowserBookmarks
          sites={siteList.sites}
          onOpen={(url, newTab) => live.send(newTab ? { t: 'newTab', url } : { t: 'navigate', url })}
          onManage={onSites ?? (() => navigate(`${browserProfilePath(profile.id)}?tab=sites`))}
        />
      ) : null}

      {/* A profile's view is in control from the start and has no agent to hand back to. */}
      {control && target.kind === 'conversation' ? <Banner tone="caution">{t('browser.control.banner')}</Banner> : null}
      {live.error ? <Banner tone="critical">{live.error}</Banner> : null}

      <div
        ref={surface}
        tabIndex={0}
        role="application"
        aria-label={t('browser.view', { title: current?.title || current?.url || '' })}
        data-browser-view
        className={cx('relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-sunken outline-none', !own && 'p-2', control && 'touch-none', control && !own && 'ring-1 ring-inset ring-accent/60')}
        onPointerDown={pointer('mousePressed')}
        onPointerUp={pointer('mouseReleased')}
        onPointerMove={pointer('mouseMoved')}
        onPointerCancel={(event) => touch('cancel', event, pagePoint)}
        onWheel={wheel}
        onKeyDown={key('keyDown')}
        onKeyUp={key('keyUp')}
        onPaste={(event) => {
          if (!control) return
          event.preventDefault()
          const text = event.clipboardData.getData('text/plain')
          if (text) live.send({ t: 'text', text })
        }}
        onContextMenu={(event) => { if (control) event.preventDefault() }}
      >
        {coarse && control ? <PhoneKeyboard ref={keyboard} send={live.send} label={t('browser.keyboard.field')} /> : null}
        {live.frame ? (
          <img
            ref={image}
            src={live.frame.url}
            alt={current?.title ?? ''}
            draggable={false}
            // A profile's page fills its view like a window; the agent's sits framed in the panel.
            className={cx('max-h-full max-w-full select-none object-contain', !own && 'rounded-sm border border-line shadow-sm')}
          />
        ) : (
          <p className="text-xs text-ink-faint">{t('browser.waitingFrame')}</p>
        )}
      </div>
      {own ? null : (
        <p className="shrink-0 border-t border-line px-3 py-1.5 text-[11px] text-ink-faint">
          {live.browser.agentConnected ? t('browser.agentConnected') : t('browser.agentIdle')}
        </p>
      )}
    </div>
  )
}
