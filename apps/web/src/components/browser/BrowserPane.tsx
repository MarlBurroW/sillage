import { Check, ChevronDown, Globe, Keyboard, KeyRound, LoaderCircle, MonitorPlay, Power, Settings2, X } from 'lucide-react'
import { useEffect, useRef, useState, type ComponentProps, type KeyboardEvent, type PointerEvent, type ReactElement, type ReactNode, type WheelEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import type { BrowserClientMessage, BrowserTabDto } from '@sillage/protocol'
import { AgentAccessBanner, accessProblem } from './AgentAccess'
import { BrowserErrorBanner } from './BrowserErrorBanner'
import { KeepSigninsDialog } from './KeepSignins'
import { browserProfilePath, launchError, useBrowserAgentAccess, useBrowserLive, useConversationSignins, useBrowserProfile, useBrowserProfileSites, useCloseBrowser, useConversationBrowserProfiles, useSetConversationBrowserProfile, type BrowserTarget } from '../../lib/browsers'
import { giveFocus } from '../../lib/focus-ring'
import { useTranslate } from '../../lib/i18n'
import { modPressed } from '../../lib/keys'
import { useMediaQuery, usePhoneLayout } from '../../lib/viewport'
import { BrowserBookmarks, BrowserTabs, BrowserToolbar } from './BrowserChrome'
import { DeskBrowserBar, DeskBrowserSites, DeskBrowserTabs, DeskHand, DeskProfile } from './DeskBrowserChrome'
import { PhoneKeyboard, useFitViewport, useTouchGesture } from './touch-driving'
import { PanelEmptyState } from '../panel/PanelEmptyState'
import { PanelPage, usePhonePanel } from '../phone/PanelPage'
import { Badge, Banner, Button, ConfirmDialog, EmptyState, IconButton, InfoHint, Menu, MenuItem, MenuLabel, MenuSeparator, PageNotice, ScreenButton, Select, StateTile, cx, type BarKey } from '../ui'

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
export function BrowserPane({ target, onSites, address: asked, onAsked, onShown }: {
  target: BrowserTarget
  /** A page to open as soon as the browser shows, in a tab of its own; `onAsked` once it is on its way. */
  address?: string | null
  onAsked?: () => void
  /** Whether there is a browser to close: on larger screens, the page a profile has to itself holds that key. */
  onShown?: (shown: boolean) => void
  /** Opens the profile's followed sites, from the bookmarks bar. */
  onSites?: () => void
}) {
  const t = useTranslate()
  const live = useBrowserLive(target)
  const close = useCloseBrowser()
  const navigate = useNavigate()
  const own = target.kind === 'profile'
  const phone = usePhonePanel() !== null
  // A profile's screen on a phone is no panel: it keeps the compact form as well.
  const desk = !usePhoneLayout()
  // The profile whose browser this is: the screen's own, or the one the conversation's agent
  // works in. One the viewer may not use (another account's) answers nothing, and stays plain.
  const profileId = target.kind === 'profile' ? target.profileId : live.browser?.profile?.id ?? null
  const { data: profile } = useBrowserProfile(profileId ?? '', profileId !== null)
  const { data: siteList } = useBrowserProfileSites(profileId ?? '', profileId !== null)
  // Who has the hand, as the server says (card #234). In a conversation's panel, a person acting
  // on the page takes it, and the agent's page actions wait until they hand it back; while the
  // agent is at work, the page ignores the person until they take it. A profile's screen drives
  // its own tabs and only watches a conversation's, whose panel drives them.
  const watchedTab = live.browser?.tabs.find((tab) => tab.targetId === live.watching) ?? null
  const conversationTab = own && Boolean(watchedTab?.conversationId)
  const hand = live.browser?.control ?? null
  const agentBusy = !own && Boolean(live.browser?.agentActive) && hand === null
  const control = own ? !conversationTab : hand === 'mine'
  const canDrive = own ? !conversationTab : hand === 'mine' || (hand === null && !agentBusy)
  const take = (value: boolean) => live.send({ t: 'control', take: value })
  // The person asked for the browser and waits for it to start.
  const [opening, setOpening] = useState(false)
  // A conversation's panel chooses the profile its browser works in, the agent's included.
  const conversationId = target.kind === 'conversation' ? target.conversationId : null
  const { data: choices } = useConversationBrowserProfiles(conversationId)
  // Whether its agent can act in it: the banner says why not, the status line stays quiet then.
  const { data: access } = useBrowserAgentAccess(conversationId)
  const blocked = accessProblem(access) !== null
  const setProfile = useSetConversationBrowserProfile(conversationId)
  const [chosen, setChosen] = useState<string | null | undefined>(undefined)
  const [closingShared, setClosingShared] = useState(false)
  // Closing the conversation's own browser while its agent works there wipes its tabs and sign-ins.
  const [closingInUse, setClosingInUse] = useState(false)
  const [closingTab, setClosingTab] = useState<BrowserTabDto | null>(null)
  // Sign-ins made in the conversation's own browser, which closing it forgets unless kept (card #234).
  const ownBrowser = !own && live.browser !== null && live.browser.profile === null
  // A disabled query keeps its last answer: once in a profile, there is nothing left to keep.
  const { data: signinData } = useConversationSignins(conversationId, ownBrowser)
  const signins = ownBrowser ? signinData ?? [] : []
  const [keeping, setKeeping] = useState(false)
  const [closingUnsaved, setClosingUnsaved] = useState(false)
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
  // Opened by the person to prepare something: the hand is theirs as soon as it shows.
  useEffect(() => {
    if (!shown || !opening) return
    setOpening(false)
    if (!own) live.send({ t: 'control', take: true })
  }, [shown, opening, own, live])
  const { send } = live
  useEffect(() => {
    if (!shown || !asked) return
    send({ t: 'newTab', url: asked })
    onAsked?.()
  }, [shown, asked, send, onAsked])
  useEffect(() => { onShown?.(shown) }, [shown, onShown])
  // One that failed is over: opened later by the agent, its browser must not be taken from it.
  useEffect(() => {
    if (live.error) setOpening(false)
  }, [live.error])
  // Nor is a failed choice of profile still news once a browser opened since has closed.
  const { reset: forgetChoice } = setProfile
  useEffect(() => {
    if (shown) forgetChoice()
  }, [shown, forgetChoice])
  useEffect(() => {
    const active = document.activeElement
    if (shown && (active === document.body || active?.hasAttribute('data-panel-initial-focus'))) surface.current?.focus({ preventScroll: true })
  }, [shown])

  // Phones: the page fits the view while driven, a finger taps and scrolls, and the keyboard
  // opens when a tap lands in a text field (or from the toolbar, where a browser refuses that).
  const coarse = useMediaQuery('(pointer: coarse)')
  const keyboard = useRef<HTMLTextAreaElement | null>(null)
  const touch = useTouchGesture(live.send, live.watching)
  // The view's padding and the frame's border count out of the page's size, where there are some.
  useFitViewport(surface, control && shown, live.send, `${live.connected}:${shown}`, { always: own, inset: own ? 0 : desk ? 32 : 18 })
  useEffect(() => {
    if (!coarse || !control || !live.editable) return
    if (live.editable.value) keyboard.current?.focus({ preventScroll: true })
    else keyboard.current?.blur()
  }, [live.editable, coarse, control])

  // The profile the panel opens the browser in: the one picked, else the one it works in now.
  const selectedProfile = chosen === undefined ? choices?.current ?? null : chosen
  const openBrowser = () => {
    setOpening(true)
    live.forgetError()
    // Another profile than the current one: set it (its agent's too) and open it in one go.
    if (conversationId && selectedProfile !== (choices?.current ?? null)) {
      setProfile.mutate({ profileId: selectedProfile, open: true }, { onError: () => setOpening(false) })
      return
    }
    setProfile.reset()
    live.send({ t: 'open' })
  }

  if (!live.browser) {
    // A profile's browser starts as its screen opens; closed since, or unable to start, it waits
    // for the person. A conversation's waits for its agent, or for the person to prepare a page.
    const starts = opening || live.starting === true
    const open = (
      <Button size="sm" variant={desk ? 'secondary' : undefined} icon={desk ? starts ? undefined : <Globe size={16} /> : <MonitorPlay size={14} />} busy={starts} disabled={!live.connected} onClick={openBrowser} data-browser-open>
        {t(desk && starts ? 'browser.profile.starting' : 'browser.open')}
      </Button>
    )
    // The view told it itself, unless it was still reconnecting to the profile just chosen.
    const problem = live.error ?? launchError(setProfile.error)
    const profiles = choices?.profiles.length ? (
      <Select<string>
        className={desk ? 'min-w-0 flex-1' : undefined}
        label={desk ? undefined : t('browser.profile.label')}
        placeholder={desk ? t('browser.profile.label') : undefined}
        value={selectedProfile ?? NO_PROFILE}
        onChange={(value) => setChosen(value === NO_PROFILE ? null : value)}
        options={[
          { value: NO_PROFILE, label: t('browser.profile.none'), hint: t('browser.profile.none.short') },
          ...choices.profiles.map((profile) => ({ value: profile.id, label: profile.name, hint: t(profile.projectId ? 'browser.profile.project' : 'browser.profile.personal') })),
        ]}
      />
    ) : null
    if (desk) return (
      <PanelPage title={t('panel.tab.browser')}>
        {problem ? <BrowserErrorBanner line error={problem} /> : null}
        {setProfile.error && !problem ? <PageNotice tone="critical">{t('browser.profile.failed')}</PageNotice> : null}
        {conversationId ? <AgentAccessBanner conversationId={conversationId} /> : null}
        {own
          ? opening || live.starting !== false
            ? <StateTile icon={<LoaderCircle size={22} className="motion-safe:animate-spin" />} title={t('browser.profile.starting')} />
            : <StateTile icon={<Globe size={22} />} title={t('browser.error.closed')} action={open} />
          : <StateTile icon={<Globe size={22} />} title={t('browser.empty.title')} text={t('browser.empty.text')}
              action={<span className={cx('flex items-center gap-2', profiles && 'w-[25rem] max-w-full text-left')}>{profiles}{open}</span>} />}
      </PanelPage>
    )
    return (
      <PanelPage title={t('panel.tab.browser')}>
      <PanelEmptyState>
        {problem ? <div className="w-full max-w-xl"><BrowserErrorBanner error={problem} /></div> : null}
        {own
          ? opening || live.starting !== false
            ? <EmptyState icon={<LoaderCircle size={22} className="motion-safe:animate-spin" />} title={t('browser.profile.starting')} />
            : <EmptyState icon={<Globe size={22} />} title={t('browser.error.closed')} action={open} />
          : (
            <>
              {setProfile.error && !problem ? <Banner tone="critical">{t('browser.profile.failed')}</Banner> : null}
              {conversationId ? <AgentAccessBanner conversationId={conversationId} /> : null}
              <EmptyState
                icon={<Globe size={22} />}
                title={t('browser.empty.title')}
                description={t('browser.empty.description')}
                action={(
                  <div className="flex w-56 flex-col items-stretch gap-3 text-left">
                    {profiles}
                    {open}
                  </div>
                )}
              />
            </>
          )}
      </PanelEmptyState>
      </PanelPage>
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
    if (!canDrive) return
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
    if (!canDrive) return
    const point = pagePoint(event)
    if (!point) return
    live.send({ t: 'wheel', x: point.x, y: point.y, deltaX: event.deltaX, deltaY: event.deltaY, modifiers: modifiersOf(event) })
  }

  /**
   * A desktop browser's shortcuts, kept by the view rather than sent to the page: the address,
   * reloading (rather than reloading Sillage itself), going back and forward.
   */
  const shortcut = (event: KeyboardEvent<HTMLDivElement>): (() => void) | null => {
    const command = modPressed(event)
    const letter = event.key.toLowerCase()
    if (command && !event.altKey && letter === 'l') return () => address.current?.focus()
    if (event.key === 'F5' || (command && !event.altKey && letter === 'r')) return () => live.send({ t: 'history', action: 'reload' })
    if (APPLE ? event.metaKey && event.key === '[' : event.altKey && !command && event.key === 'ArrowLeft') return () => live.send({ t: 'history', action: 'back' })
    if (APPLE ? event.metaKey && event.key === ']' : event.altKey && !command && event.key === 'ArrowRight') return () => live.send({ t: 'history', action: 'forward' })
    return null
  }

  const key = (type: 'keyDown' | 'keyUp') => (event: KeyboardEvent<HTMLDivElement>) => {
    if (!canDrive) return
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

  // A profile's browser the viewer may use, and the other sessions working in it, cut off by a close.
  const sharedProfile = live.browser.profile && choices?.profiles.some((profile) => profile.id === live.browser?.profile?.id) ? live.browser.profile.id : null
  const otherSessions = live.browser.agentConversationIds.filter((id) => id !== conversationId).length

  // A sign-in popup left open after an abandoned login would otherwise stay forever. A
  // conversation's tab, from a profile's screen, is its agent's work: asked first.
  const closeTab = (targetId: string) => {
    const tab = tabs.find((entry) => entry.targetId === targetId)
    if (own && tab?.conversationId) setClosingTab(tab)
    else live.send({ t: 'closeTab', targetId })
  }
  // Tabs where people manage them: a profile's screen, a panel someone drives, or several open.
  const tabbed = own || control || tabs.length > 1
  const openSites = onSites ?? (() => { if (profile) navigate(`${browserProfilePath(profile.id)}?tab=sites`) })
  // In a conversation's panel, the bar waits for a takeover: watching, the page is the agent's.
  const sites = profile && siteList?.sites.length && (own || control) ? siteList.sites : null
  const agentTab = live.browser.agentConnected ? live.browser.activeTargetId : null
  const chooseProfile = (profileId: string | null) => { if (profileId !== (live.browser?.profile?.id ?? null)) setProfile.mutate({ profileId, open: true }) }
  // A profile's browser, from a conversation: closed for everyone using it, so others are warned.
  const canClose = own || !live.browser.profile || sharedProfile !== null
  const askClose = () => {
    if (own) close.mutate(target)
    else if (live.browser?.profile) {
      if (otherSessions > 0) setClosingShared(true)
      else if (sharedProfile) close.mutate({ kind: 'profile', profileId: sharedProfile })
    } else if (live.browser?.agentConnected) setClosingInUse(true)
    else if (signins.length) setClosingUnsaved(true)
    else close.mutate(target)
  }

  // In the bar of a phone, the buttons take its size, and who the browser belongs to goes under its title.
  const BarButton = phone ? ScreenButton : SmallButton
  const identity = <>
    {/* Sign-ins made here, not kept yet: one click from keeping them (card #234). */}
    {!own && signins.length ? (
      <button type="button" onClick={() => setKeeping(true)} className="rounded-full focus-visible:outline-2 focus-visible:outline-accent" data-browser-keep>
        <Badge tone="caution"><KeyRound size={11} className="roomy:size-3" aria-hidden />{t(signins.length > 1 ? 'browser.keep.chip.other' : 'browser.keep.chip.one', { count: signins.length })}</Badge>
      </button>
    ) : null}
    {own ? null : <ProfileBadge
      current={live.browser.profile}
      choices={choices?.profiles ?? []}
      onChoose={chooseProfile}
      onKeep={signins.length ? () => setKeeping(true) : undefined}
      onManage={() => navigate('/settings/navigateurs-sillage')}
    />}
  </>
  const actions = <>
    {coarse && control ? (
      <BarButton
        label={t('browser.keyboard')}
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
      </BarButton>
    ) : null}
    {phone ? null : identity}
    {canClose ? (
      <BarButton label={t(own || live.browser.profile ? 'browser.closeProfile' : 'browser.close')} disabled={close.isPending} onClick={askClose} data-browser-close>
        {own || live.browser.profile ? <Power size={14} /> : <X size={15} className="roomy:size-4" />}
      </BarButton>
    ) : null}
  </>
  const deskTabs = tabbed ? (
    <DeskBrowserTabs tabs={tabs} watching={live.watching} loading={live.loading} agentTab={agentTab} page={own}
      onWatch={(targetId) => live.send({ t: 'watch', targetId })} onClose={closeTab} onNew={() => live.send({ t: 'newTab' })} />
  ) : null
  const closeKey: BarKey[] = canClose ? [{ id: 'close-browser', icon: <Power size={18} />, label: t(live.browser.profile ? 'browser.closeProfile' : 'browser.close'), disabled: close.isPending, onSelect: askClose, data: { 'data-browser-close': '' } }] : []

  return (
    <PanelPage title={current?.title || t('panel.tab.browser')} detail={identity} actions={actions}
      desk={{
        title: t('panel.tab.browser'), keys: closeKey,
        badge: own ? null : (
          <ProfileMenu current={live.browser.profile} choices={choices?.profiles ?? []} align="start" onChoose={chooseProfile} onKeep={signins.length ? () => setKeeping(true) : undefined} kept={signins.length} onManage={() => navigate('/settings/navigateurs-sillage')}
            trigger={<DeskProfile name={live.browser.profile?.name ?? t('browser.profile.none')} unsaved={signins.length} />} />
        ),
      }}>
    <div className="@container flex min-h-0 flex-1 flex-col">
      {desk ? <>
        {own ? deskTabs : null}
        <DeskBrowserBar page={own} url={current?.url} loading={live.loading} locked={agentBusy || (!own && hand === 'other')} profileId={profile?.id ?? null} addressRef={address} onLeave={() => giveFocus(surface.current, { still: true })}
          onHistory={(action) => live.send({ t: 'history', action })} onNavigate={(url) => live.send({ t: 'navigate', url })} onHome={profile ? () => live.send({ t: 'home' }) : undefined} />
        {own ? null : deskTabs}
        {sites ? <DeskBrowserSites sites={sites} onOpen={(url, newTab) => live.send(newTab ? { t: 'newTab', url } : { t: 'navigate', url })} onManage={openSites} /> : null}
      </> : <>
      {tabbed ? (
        <BrowserTabs
          tabs={tabs}
          watching={live.watching}
          loading={live.loading}
          agentTab={agentTab}
          onWatch={(targetId) => live.send({ t: 'watch', targetId })}
          onClose={closeTab}
          // From a conversation's panel too: a tab the person opens there is one they prepare for the agent.
          // Opening a tab takes the hand: the person prepares something there.
          onNew={() => live.send({ t: 'newTab' })}
        />
      ) : null}
      <BrowserToolbar
        url={current?.url}
        loading={live.loading}
        onHistory={(action) => live.send({ t: 'history', action })}
        onNavigate={(url) => live.send({ t: 'navigate', url })}
        actions={phone ? null : actions}
        inline={phone}
        onHome={profile ? () => live.send({ t: 'home' }) : undefined}
        profileId={profile?.id ?? null}
        addressRef={address}
      />
      {sites ? (
        <BrowserBookmarks
          sites={sites}
          onOpen={(url, newTab) => live.send(newTab ? { t: 'newTab', url } : { t: 'navigate', url })}
          onManage={openSites}
        />
      ) : null}
      </>}

      {conversationId ? <AgentAccessBanner conversationId={conversationId} /> : null}
      {desk ? null : <HandStrip own={own} hand={hand} agentBusy={agentBusy} conversationTitle={conversationTab ? watchedTab?.conversationTitle ?? '' : null} onTake={take} />}
      {live.error ? <BrowserErrorBanner line error={live.error} /> : null}

      <div
        ref={surface}
        tabIndex={0}
        role="application"
        aria-label={t('browser.view', { title: current?.title || current?.url || '' })}
        data-browser-view
        className={cx(
          'relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-sunken', canDrive && 'touch-none',
          desk ? 'browser-view' : 'outline-none', !own && (desk ? 'p-4' : 'p-2'),
          // The frame says who drives: the agent at work, or the person who took the hand.
          !desk && agentBusy && 'ring-2 ring-inset ring-accent/70', !desk && control && !own && 'ring-2 ring-inset ring-caution/70',
        )}
        data-driven={agentBusy || undefined}
        onPointerDown={pointer('mousePressed')}
        onPointerUp={pointer('mouseReleased')}
        onPointerMove={pointer('mouseMoved')}
        onPointerCancel={(event) => touch('cancel', event, pagePoint)}
        onWheel={wheel}
        onKeyDown={key('keyDown')}
        onKeyUp={key('keyUp')}
        onPaste={(event) => {
          if (!canDrive) return
          event.preventDefault()
          const text = event.clipboardData.getData('text/plain')
          if (text) live.send({ t: 'text', text })
        }}
        onContextMenu={(event) => { if (canDrive) event.preventDefault() }}
      >
        {coarse && control ? <PhoneKeyboard ref={keyboard} send={live.send} label={t('browser.keyboard.field')} /> : null}
        {live.frame ? (
          <img
            key={live.watching}
            ref={image}
            src={live.frame.url}
            alt={current?.title ?? ''}
            draggable={false}
            // A profile's page fills its view like a window; the agent's sits framed in the panel.
            className={cx('max-h-full max-w-full select-none object-contain', !own && (desk ? 'rounded-md' : 'rounded-sm border border-line shadow-sm'))}
          />
        ) : (
          <p className="text-xs text-ink-faint">{t('browser.waitingFrame')}</p>
        )}
      </div>
      {desk ? (own ? conversationTab : hand !== null || agentBusy || !blocked) ? (
        <DeskHand hand={own ? null : hand} agentBusy={agentBusy} agentConnected={live.browser.agentConnected} conversationTitle={conversationTab ? watchedTab?.conversationTitle ?? '' : null} onTake={take} />
      ) : null : own || blocked ? null : (
        <p className="flex shrink-0 items-center gap-1 border-t border-line px-3 py-1 text-2xs text-ink-faint">
          <span>{live.browser.agentConnected ? t('browser.agentConnected') : t('browser.agentIdle')}</span>
          <InfoHint label={t('browser.idleClose.label')} size={12}>{t('browser.idleClose')}</InfoHint>
        </p>
      )}
      <ConfirmDialog
        open={closingShared}
        onOpenChange={setClosingShared}
        title={t('browser.closeShared.title')}
        confirmLabel={t('browser.closeShared.confirm')}
        tone="critical"
        busy={close.isPending}
        onConfirm={() => { if (sharedProfile) close.mutate({ kind: 'profile', profileId: sharedProfile }, { onSuccess: () => setClosingShared(false) }) }}
      >
        <p>{t(otherSessions > 1 ? 'browser.closeShared.body.other' : 'browser.closeShared.body.one', { count: otherSessions })}</p>
      </ConfirmDialog>
      {keeping && conversationId ? (
        <KeepSigninsDialog conversationId={conversationId} sites={signins} profiles={choices?.profiles ?? []} onClose={() => setKeeping(false)} />
      ) : null}
      <ConfirmDialog
        open={closingUnsaved}
        onOpenChange={setClosingUnsaved}
        title={t('browser.closeUnsaved.title')}
        confirmLabel={t('browser.closeUnsaved.confirm')}
        tone="critical"
        busy={close.isPending}
        onConfirm={() => close.mutate(target, { onSuccess: () => setClosingUnsaved(false) })}
      >
        <p>{t('browser.closeUnsaved.body', { sites: signins.map((site) => site.domain).join(', ') })}</p>
      </ConfirmDialog>
      <ConfirmDialog
        open={closingTab !== null}
        onOpenChange={(open) => { if (!open) setClosingTab(null) }}
        title={t('browser.closeConversationTab.title', { title: closingTab?.conversationTitle ?? '' })}
        confirmLabel={t('browser.closeConversationTab.confirm')}
        tone="critical"
        onConfirm={() => {
          if (closingTab) live.send({ t: 'closeTab', targetId: closingTab.targetId })
          setClosingTab(null)
        }}
      >
        <p>{t('browser.closeConversationTab.body')}</p>
      </ConfirmDialog>
      <ConfirmDialog
        open={closingInUse}
        onOpenChange={setClosingInUse}
        title={t('browser.closeInUse.title')}
        confirmLabel={t('browser.closeInUse.confirm')}
        tone="critical"
        busy={close.isPending}
        onConfirm={() => close.mutate(target, { onSuccess: () => setClosingInUse(false) })}
      >
        <p>{t('browser.closeInUse.body')}</p>
      </ConfirmDialog>
    </div>
    </PanelPage>
  )
}

const NO_PROFILE = '__none__'

function SmallButton(props: Omit<ComponentProps<typeof IconButton>, 'size'>) {
  return <IconButton {...props} size="sm" />
}

/**
 * Who drives the page, always in view (card #234): the agent at work, with the hand to take; the
 * person who took it, with the hand to give back; someone else; or, on a profile's screen, a
 * conversation's tab, driven from its panel. People typed into the page while the agent worked
 * there, unaware (audit n°5).
 */
function HandStrip({ own, hand, agentBusy, conversationTitle, onTake }: {
  own: boolean
  hand: 'mine' | 'other' | null
  agentBusy: boolean
  /** On a profile's screen, the conversation whose tab is shown; null otherwise. */
  conversationTitle: string | null
  onTake: (take: boolean) => void
}) {
  const t = useTranslate()
  const line = (tone: string, text: string, action?: ReactNode, pulse = false) => (
    <div className={cx('flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-3 py-1.5 text-xs', tone)} role="status" data-browser-hand={hand ?? (agentBusy ? 'agent' : 'tab')}>
      <span className="flex min-w-0 items-center gap-2">
        <span aria-hidden className={cx('size-2 shrink-0 rounded-full bg-current', pulse && 'motion-safe:animate-pulse')} />
        <span>{text}</span>
      </span>
      {action}
    </div>
  )
  if (own) return conversationTitle !== null ? line('bg-accent/5 text-accent', t('browser.hand.conversationTab', { title: conversationTitle })) : null
  if (hand === 'mine') return line('bg-caution/10 text-ink', t('browser.hand.mine'), <Button size="sm" variant="secondary" onClick={() => onTake(false)} data-browser-release>{t('browser.release')}</Button>)
  if (hand === 'other') return line('bg-surface-high text-ink-soft', t('browser.hand.other'))
  if (agentBusy) return line('bg-accent/10 text-accent', t('browser.hand.agent'), <Button size="sm" variant="secondary" onClick={() => onTake(true)} data-browser-take>{t('browser.takeOver')}</Button>, true)
  return null
}

/**
 * Which profile a conversation's browser works in, as a badge: "No profile" for its own browser,
 * signed in to nothing. With profiles to choose from, it opens a menu that switches the browser
 * (its agent's included) to another one.
 */
function ProfileBadge({ current, choices, onChoose, onKeep, onManage }: {
  current: { id: string; name: string } | null
  choices: Array<{ id: string; name: string; sites: string[] }>
  onChoose: (profileId: string | null) => void
  /** Keeps the sign-ins of the conversation's own browser in a profile; absent when there are none. */
  onKeep?: () => void
  onManage: () => void
}) {
  const t = useTranslate()
  const name = current ? t('browsers.profile', { name: current.name }) : t('browser.profile.none')
  const badge = <Badge tone={current ? 'accent' : 'neutral'}>{name}<ChevronDown size={11} className="roomy:size-3" aria-hidden /></Badge>
  return <ProfileMenu current={current} choices={choices} onChoose={onChoose} onKeep={onKeep} onManage={onManage}
    trigger={<button type="button" aria-label={t('browser.profile.switch', { name })} className="rounded-full focus-visible:outline-2 focus-visible:outline-accent" data-browser-profile-badge>{badge}</button>} />
}

function ProfileMenu({ current, choices, onChoose, onKeep, kept = 0, onManage, align, trigger }: {
  current: { id: string; name: string } | null
  choices: Array<{ id: string; name: string; sites: string[] }>
  onChoose: (profileId: string | null) => void
  onKeep?: () => void
  /** How many sign-ins are to be kept, where the trigger does not say it. */
  kept?: number
  onManage: () => void
  align?: 'start' | 'end'
  trigger: ReactElement
}) {
  const t = useTranslate()
  const mark = (on: boolean) => (on ? <Check size={13} className="roomy:size-4" /> : <span className="inline-block w-[13px] roomy:w-4" />)
  // Each profile says what choosing it brings: the sites it is signed in to (card #234).
  return (
    <Menu align={align} trigger={trigger}>
      <MenuLabel>{t('browser.profile.label')}</MenuLabel>
      <MenuItem icon={mark(!current)} hint={t('browser.profile.none.short')} onSelect={() => onChoose(null)}>{t('browser.profile.none')}</MenuItem>
      {choices.map((profile) => (
        <MenuItem key={profile.id} icon={mark(current?.id === profile.id)} hint={profile.sites.slice(0, 3).join(', ') || undefined} onSelect={() => onChoose(profile.id)}>{profile.name}</MenuItem>
      ))}
      <MenuSeparator />
      {onKeep ? <MenuItem icon={<KeyRound size={13} className="roomy:size-4" />} hint={kept ? String(kept) : undefined} onSelect={onKeep}>{t('browser.keep.menu')}</MenuItem> : null}
      <MenuItem icon={<Settings2 size={13} className="roomy:size-4" />} onSelect={onManage}>{t('browser.profile.manage')}</MenuItem>
    </Menu>
  )
}
