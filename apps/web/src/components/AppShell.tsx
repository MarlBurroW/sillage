import { useEffect, useLayoutEffect, useRef, useState, Suspense } from 'react'
import { Outlet, useLocation, useMatch } from 'react-router-dom'
import { ErrorBoundary, PageCrash } from './ErrorBoundary'
import { useAppearanceSync } from '../lib/appearance-sync'
import { useConcentration } from '../lib/concentration'
import { useRevalidateLists } from '../lib/conversation-status'
import { useDecisionsLive } from '../lib/decisions'
import { useNotificationsLive } from '../lib/notifications'
import { useChimes } from '../lib/sounds'
import { useFileDropGuard } from '../lib/file-drop'
import { useTranslate } from '../lib/i18n'
import { useCapability } from '../lib/instance'
import { useRememberContext } from '../lib/last-context'
import { setPanelOverlay } from '../lib/panel'
import { useGlobalShortcuts } from '../lib/shortcuts'
import { restoreSidebarWidth } from '../lib/sidebar'
import { useMediaQuery, useVisualViewport } from '../lib/viewport'
import { lazyWithReload } from '../lib/lazy-reload'
import '../styles/concentration.css'
import '../styles/sidebar.css'
import { RestartResumeDialog } from './RestartResumeDialog'
import { DecisionDialog } from './decisions/DecisionDialog'
import { DesktopTitleSearch } from './DesktopTitleBar'
import { Logo } from './Logo'
import { MobileNavigationButton, MobileNavigationContext } from './MobileNavigation'
import { Navigation } from './nav/Navigation'
import { RadioPlayer } from './RadioPlayer'
import { ShortcutsDialog } from './ShortcutsDialog'
import { Toaster } from './Toaster'
import { ActionRunNotices } from './actions/ActionRunNotices'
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
 * Desktop keeps the navigation beside the page: a rail that is always there, and a column that
 * folds. Mobile presents the same component as a full-screen drawer.
 */
export function AppShell() {
  useDecisionsLive()
  useNotificationsLive()
  useChimes()
  const t = useTranslate()
  const location = useLocation()
  useAppearanceSync()
  const [navOpen, setNavOpen] = useState(false)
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
  const aside = useRef<HTMLElement>(null)
  const wide = useMediaQuery('(min-width: 48rem)')
  const conversationRoute = useMatch('/p/:projectId/c/:conversationId')
  const discussionRoute = useMatch('/discussions/:conversationId')
  const boardRoute = useMatch('/p/:projectId/board')
  const servicesRoute = useMatch('/services')
  const consumptionRoute = useMatch('/consumption')
  const resourcesRoute = useMatch('/resources')
  const wallRoute = useMatch('/wall')
  // Notifications and Activity's decisions carry their own header and menu button, like the wall.
  const notificationsRoute = useMatch('/notifications/*')
  const decisionsRoute = useMatch('/decisions')
  const schedulesRoute = useMatch('/p/:projectId/schedules')
  const automationRoute = useMatch('/p/:projectId/schedules/:taskId')
  // The same pages in the Automations space, which carry the same header.
  const allSchedulesRoute = useMatch('/automations')
  const spaceAutomationRoute = useMatch('/automations/:taskId')
  const pullsRoute = useMatch('/pulls/*')
  const projectPullsRoute = useMatch('/p/:projectId/pulls/*')
  const contextualHeader = Boolean(pullsRoute || projectPullsRoute || conversationRoute || discussionRoute || boardRoute || servicesRoute || resourcesRoute || consumptionRoute || wallRoute || notificationsRoute || decisionsRoute || schedulesRoute || automationRoute || allSchedulesRoute || spaceAutomationRoute)
  const navInactive = concentration || (!wide && !navOpen)
  // Drafts match these too: the panel opens beside a new conversation as well. So does a session in
  // the foreground of the wall.
  const wallSession = Boolean(wallRoute) && new URLSearchParams(location.search).has('tile')
  useGlobalShortcuts({ wide, panelRoute: Boolean(conversationRoute || discussionRoute || wallSession) })
  useVisualViewport()
  useFileDropGuard()
  useRememberContext()
  const revalidateLists = useRevalidateLists()

  useEffect(restoreSidebarWidth, [])

  useEffect(() => {
    if (!wide && navOpen) revalidateLists()
  }, [wide, navOpen, revalidateLists])

  useEffect(() => {
    if (wide || !navOpen) return
    // Making the page inert can already have moved focus to body; restore the visible trigger then.
    const previous = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null
    aside.current?.querySelector<HTMLButtonElement>('button')?.focus()
    return () => {
      const target = previous?.isConnected && !previous.closest('[inert]')
        ? previous
        : document.querySelector<HTMLElement>('[data-navigation-trigger]')
      target?.focus()
    }
  }, [wide, navOpen])

  // Global shortcut: open the palette from any view, including while the composer has focus.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return
      event.preventDefault()
      setSearchOpen((value) => !value)
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  return (
    /**
     * Fixed app layer sized by app-layer. With the keyboard open it follows the visual viewport and
     * offsets by viewport-top, moving above the keyboard instead of hiding the composer.
     */
    <MobileNavigationContext.Provider value={() => setNavOpen(true)}>
    <div className="app-layer flex overflow-hidden text-ink">
      <aside
        ref={aside}
        inert={navInactive}
        aria-hidden={navInactive}
        role={!wide && navOpen ? 'dialog' : undefined}
        aria-modal={!wide && navOpen ? true : undefined}
        aria-label={t('shell.nav.label')}
        onKeyDown={(event) => {
          const node = aside.current
          if (wide || !navOpen || event.defaultPrevented || !node?.contains(event.target as Node)) return
          if (event.key === 'Escape') {
            event.preventDefault()
            setNavOpen(false)
          }
          if (event.key !== 'Tab') return
          const targets = Array.from(node.querySelectorAll<HTMLElement>(
            'button, a[href], input, select, textarea, [tabindex]',
          )).filter((item) => item.tabIndex >= 0 && !item.matches(':disabled') && item.getClientRects().length > 0)
          const first = targets[0]
          const last = targets.at(-1)
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault()
            last?.focus()
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault()
            first?.focus()
          }
        }}
        className={cx(
          // Absolute rather than fixed: reference the app layer above so the drawer follows the
          // visual viewport. Fill mobile width because a narrow drawer truncated titles after a few
          // words; nothing behind the overlay needs to remain visible.
          'absolute inset-y-0 left-0 z-30 w-full shrink-0',
          'surface border-r border-line pt-safe',
          // Transition translate rather than transform: Tailwind v4 uses the separate CSS translate
          // property, so transform transitions did nothing and mobile drawers jumped.
          'transition-[translate] duration-200 ease-out',
          // Desktop takes the width of what it shows: the rail alone, or the rail and its column.
          'md:relative md:h-full md:w-auto md:translate-x-0',
          navOpen && !concentration ? 'translate-x-0' : '-translate-x-full',
          // Concentration removes navigation entirely; its own control brings it back.
          concentration && 'md:hidden',
        )}
      >
        <Navigation
          wide={wide}
          onNavigate={() => setNavOpen(false)}
          onClose={() => setNavOpen(false)}
          onSearch={() => {
            setNavOpen(false)
            setSearchOpen(true)
          }}
        />
      </aside>

      {/* Mounted from its first opening on, so closing still returns focus and resets the search. */}
      {paletteWanted ? (
        <Suspense fallback={null}>
          <CommandPalette open={searchOpen} onOpenChange={setSearchOpen} />
        </Suspense>
      ) : null}
      {/* Sillage Desktop: the title bar's field opens the same palette. */}
      <DesktopTitleSearch onOpen={() => setSearchOpen(true)} />
      {/* Mounting the prompt registers the service worker: without PWA, mount neither. */}
      {pwa ? <UpdatePrompt /> : null}

      <div
        inert={!wide && navOpen && !concentration}
        className={cx('app-main flex min-w-0 flex-1 flex-col', contextualHeader && 'pt-safe md:pt-0')}
      >
        {!contextualHeader ? (
        <header
          className={cx(
            'header-bar flex shrink-0 items-center gap-1 px-2',
            'border-b border-line bg-canvas/85 backdrop-blur-md md:hidden',
          )}
        >
          <MobileNavigationButton drawerOnly />
          <Logo size={18} className="text-accent" />
          <span className="font-medium">Sillage</span>
        </header>
        ) : null}

        {/* The root layer never scrolls: views own scrolling. Supply it here for settings pages without their own. */}
        <main className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          {/* A broken page keeps the shell: navigation stays, and leaving the page clears the error. */}
          <ErrorBoundary label="page" resetKeys={[location.pathname]} fallback={(error, reset) => <PageCrash error={error} reset={reset} />}>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
      {/* Outside the main column so decisions and toasts overlay every view including sidebar. */}
      <DecisionDialog />
      <RestartResumeDialog />
      <RadioPlayer />
      <WelcomeLive />
      <WhatsNew />
      <Toaster />
      <ShortcutsDialog />
      <ActionRunNotices />
    </div>
    </MobileNavigationContext.Provider>
  )
}
