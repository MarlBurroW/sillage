import { useCallback, useEffect, useLayoutEffect, useState, Suspense } from 'react'
import { Outlet, useLocation, useMatch } from 'react-router-dom'
import { ErrorBoundary, PageCrash } from './ErrorBoundary'
import { useAgentAvailability } from '../lib/agents'
import { useAppearanceSync } from '../lib/appearance-sync'
import { useColumnShown } from '../lib/column-slide'
import { toggleConcentration, useConcentration } from '../lib/concentration'
import { isRoot } from '../lib/back-target'
import { useDecisionsLive } from '../lib/decisions'
import { onOpenPalette } from '../lib/open-palette'
import { hasColumn, useShownSpace } from '../lib/nav-space'
import { useNotificationsLive } from '../lib/notifications'
import { useChimes } from '../lib/sounds'
import { useFileDropGuard } from '../lib/file-drop'
import { useFrameFocus } from '../lib/frame-focus'
import { useTranslate } from '../lib/i18n'
import { useCapability } from '../lib/instance'
import { useRememberContext } from '../lib/last-context'
import { useOpenFromOutside } from '../lib/open-outside'
import { useBackClosesLayers, useOverlayHistory } from '../lib/overlay-history'
import { setPanelOverlay } from '../lib/panel'
import { useBarTapToTop } from '../lib/scroll-to-top'
import { restoreSidebarWidth, useNavColumnFolded } from '../lib/sidebar'
import { useTrail } from '../lib/trail'
import { usePhoneLayout, useVisualViewport } from '../lib/viewport'
import { lazyWithReload } from '../lib/lazy-reload'
import '../styles/concentration.css'
import '../styles/sidebar.css'
import '../styles/desk-keys.css'
import '../styles/phone-nav.css'
import { RestartResumeDialog } from './RestartResumeDialog'
import { CutTextTip } from './CutTextTip'
import { DecisionDialog } from './decisions/DecisionDialog'
import { DesktopTitleSearch } from './DesktopTitleBar'
import { OfflineNotice } from './OfflineNotice'
import { Navigation } from './nav/Navigation'
import { NavModelProvider } from './nav/nav-model'
import { BottomBar } from './phone/BottomBar'
import { RadioPlayer } from './RadioPlayer'
import { ShortcutsDialog } from './ShortcutsDialog'
import { ShortcutsHost } from './ShortcutsHost'
import { SkipLink } from './SkipLink'
import { Toaster } from './Toaster'
import { ActionRunNotices } from './actions/ActionRunNotices'
import { AskedQuestion } from './AskedQuestion'
import { UpdatePrompt } from './UpdatePrompt'
import { cx } from './ui'
import { WelcomeLive } from './welcome/WelcomeLive'
import { WhatsNew } from './whats-new/WhatsNew'

/**
 * The palette reaches every kind of thing, so it imports from every corner of the app. Loaded apart,
 * it keeps that weight out of the first bundle, which the offline cache caps.
 */
const loadPalette = () => import('./CommandPalette').then((module) => ({ default: module.CommandPalette }))
const CommandPalette = lazyWithReload(loadPalette)

/**
 * Beside the page, the navigation: a rail that is always there, and a column that folds. On a phone
 * a page takes the whole screen, with the bottom bar under the root of each space
 * (components/phone/BottomBar.tsx).
 */
export function AppShell() {
  return <NavModelProvider><Shell /></NavModelProvider>
}

/**
 * Every page names agents, and those an administrator added are named by a list few pages ask for
 * (lib/agent-identities.ts): asked here, on a phone too, where the bar that asks is not under every page.
 */
function AgentNames() {
  useAgentAvailability()
  return null
}

function Shell() {
  useDecisionsLive()
  useNotificationsLive()
  useChimes()
  const t = useTranslate()
  const location = useLocation()
  useAppearanceSync()
  const [searchOpen, setSearchOpen] = useState(false)
  const [paletteWanted, setPaletteWanted] = useState(false)
  if (searchOpen && !paletteWanted) setPaletteWanted(true)
  // Fetched once the shell is idle: the shortcut then opens the palette without waiting for it.
  useEffect(() => {
    // A failed fetch is retried by the first opening, which also knows how to recover.
    const timer = setTimeout(() => void loadPalette().catch(() => {}), 1500)
    return () => clearTimeout(timer)
  }, [])
  const pwa = useCapability('pwa')
  const concentration = useConcentration()
  useLayoutEffect(() => {
    setPanelOverlay('concentration', concentration)
    return () => setPanelOverlay('concentration', false)
  }, [concentration])
  const wide = !usePhoneLayout()
  const conversationRoute = useMatch('/p/:projectId/c/:conversationId')
  const discussionRoute = useMatch('/discussions/:conversationId')
  // Drafts match these too: the panel opens beside a new conversation as well. So does a session in
  // the foreground of the wall.
  const wallSession = location.pathname === '/wall' && new URLSearchParams(location.search).has('tile')
  const bottomBar = !wide && !concentration && !wallSession && isRoot(location.pathname)
  useFrameFocus(wide, location.pathname)
  const folded = useNavColumnFolded()
  useColumnShown(folded)
  const space = useShownSpace()
  const listed = wide && space !== null && hasColumn(space)
  useVisualViewport()
  useFileDropGuard()
  useBarTapToTop()
  useRememberContext()
  useOpenFromOutside()
  useTrail()
  useEffect(restoreSidebarWidth, [])

  const touch = useBackClosesLayers()
  const search = useCallback(() => setSearchOpen(true), [])
  useEffect(() => onOpenPalette(search), [search])
  // Full screen on touch: Back brings the header and the navigation back before it leaves the page.
  useOverlayHistory(concentration && touch, toggleConcentration)

  return (
    /**
     * Fixed app layer sized by app-layer. With the keyboard open it follows the visual viewport and
     * offsets by viewport-top, moving above the keyboard instead of hiding the composer.
     */
    <div className="app-layer flex overflow-hidden text-ink" data-bottom-bar={bottomBar || undefined}>
      <ShortcutsHost column={listed} panel={Boolean(conversationRoute || discussionRoute || wallSession)} searchOpen={searchOpen} onSearch={setSearchOpen} />
      {wide ? <SkipLink /> : null}
      {wide ? (
        <aside
          inert={concentration}
          aria-hidden={concentration}
          aria-label={t('shell.nav.label')}
          className={cx(
            // Takes the width of what it shows: the rail alone, or the rail and its column.
            'surface relative z-30 h-full shrink-0 border-line pt-safe',
            // The column's own edge: the rail alone already has one, inside its 52 px.
            listed && !folded && 'border-r',
            // Concentration removes navigation entirely; its own control brings it back.
            concentration && 'hidden',
          )}
        >
          <Navigation onSearch={search} />
        </aside>
      ) : null}

      {/* Mounted from its first opening on, so closing still returns focus and resets the search. */}
      {paletteWanted ? (
        <Suspense fallback={null}>
          <CommandPalette open={searchOpen} onOpenChange={setSearchOpen} />
        </Suspense>
      ) : null}
      {/* Sillage Desktop: the title bar's field opens the same palette. */}
      <DesktopTitleSearch onOpen={() => setSearchOpen(true)} />
      {/* A screen of the phone carries its bar up under the system's; beside it, a tablet's page starts below. */}
      <div className={cx('app-main flex min-w-0 flex-1 flex-col', wide && 'pt-safe')}>
        {/* The root layer never scrolls: views own scrolling. Supply it here for settings pages without their own. */}
        <main id="main" className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          {/* A broken page keeps the shell: navigation stays, and leaving the page clears the error. */}
          <ErrorBoundary label="page" resetKeys={[location.pathname]} fallback={(error, reset) => <PageCrash error={error} reset={reset} />}>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
      {bottomBar ? <BottomBar /> : null}
      {/* Outside the main column so decisions overlay every view including sidebar. */}
      <DecisionDialog />
      <RestartResumeDialog />
      <RadioPlayer />
      <WelcomeLive />
      <AgentNames />
      <WhatsNew />
      <OfflineNotice quiet={Boolean(conversationRoute || discussionRoute)} />
      {/* Mounting the prompt registers the service worker: without PWA, mount neither. */}
      <Toaster>{pwa ? <UpdatePrompt /> : null}</Toaster>
      <ShortcutsDialog />
      {wide ? <CutTextTip /> : null}
      <ActionRunNotices />
      <AskedQuestion />
    </div>
  )
}
