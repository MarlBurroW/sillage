import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { HeldNameBubble, TooltipProvider } from './components/ui/Tooltip'
import { DesktopTitleBar } from './components/DesktopTitleBar'
import { App } from './App'
import { AppCrash, ErrorBoundary } from './components/ErrorBoundary'
import { ApiRequestError, onSessionEnded } from './lib/api'
import { declareLaunchPicture } from './lib/boot-mark'
import { quietFocusRing } from './lib/focus-ring'
import { restoreFonts } from './lib/fonts'
import { initLocale } from './lib/i18n'
import { conversationOfPath, resumeLastContext } from './lib/last-context'
import { reloadOnPreloadError } from './lib/lazy-reload'
import { openLocalStore, warmThreads } from './lib/local-store'
import { installLongPress } from './lib/long-press'
import { currentAccount } from './lib/persisted-map'
import { layPageAbove } from './lib/phone-nav'
import { queryKeys } from './lib/query-keys'
import { ignoreAnimationIterations, restOutOfSight } from './lib/quiet-animations'
import { followTextSize } from './lib/text-size'
import { watchThemeColor } from './lib/theme'
import './styles/index.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: true,
      // A missing or forbidden resource answers the same the second time: retrying only
      // delays the page that says so. Timeouts and rate limits may still clear.
      retry: (failures, error) =>
        failures < 1 && !(error instanceof ApiRequestError && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429),
    },
    // What a form sent, a password or a key included, is forgotten with the form rather than five minutes later.
    // Not at once: a request still on its way would be looked at again without a pause.
    mutations: { gcTime: 1_000 },
  },
})

// An offline browser can still reach its Desktop daemon and the local network.
queryClient.setQueryDefaults(queryKeys.machines.root(), { networkMode: 'always' })

if (window.sillageDesktop?.window) document.documentElement.dataset.desktopChrome = window.sillageDesktop.window.platform
watchThemeColor()
followTextSize()
declareLaunchPicture()
reloadOnPreloadError()
// Several refusals arrive at once and share one reading: starting over at each, the reading that
// answers would always be one already abandoned, and the sign-in page would never come.
onSessionEnded(() => void queryClient.invalidateQueries({ queryKey: queryKeys.auth.me() }, { cancelRefetch: false }))
ignoreAnimationIterations()
installLongPress()
quietFocusRing()
restOutOfSight()

const container = document.getElementById('root')
if (!container) throw new Error('Élément #root absent du document.')

// Load the selected language catalog before first render to avoid flashing English during download.
// Neither promise rejects (English fallback, system fonts); using `then` rather than top-level await avoids
// requiring that syntax from target browsers.
// Fonts load alongside the catalog so a chosen family does not swap in after first paint, and what
// the device kept of the last visit is read then too: the first render has it all.
const account = currentAccount()
if (account) {
  resumeLastContext(account)
  layPageAbove()
}
const kept = openLocalStore(queryClient, conversationOfPath(window.location.pathname))
void Promise.all([initLocale(), restoreFonts(), kept]).then(() => {
  createRoot(container).render(
    <StrictMode>
      <ErrorBoundary label="interface" fallback={(error, reset) => <AppCrash error={error} reset={reset} />}>
        <QueryClientProvider client={queryClient}>
          <TooltipProvider><DesktopTitleBar /><App /><HeldNameBubble /></TooltipProvider>
        </QueryClientProvider>
      </ErrorBoundary>
    </StrictMode>,
  )
  // The other threads, once the first screen is up and the server's answers are in.
  setTimeout(() => void warmThreads(queryClient), 2_500)
  // Browsers empty the storage of sites little visited; an installed app may ask to be left alone.
  if (document.documentElement.dataset.boot === 'app') void navigator.storage?.persist?.().catch(() => false)
})
