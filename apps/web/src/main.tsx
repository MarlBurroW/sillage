import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { TooltipProvider } from './components/ui/Tooltip'
import { DesktopTitleBar } from './components/DesktopTitleBar'
import { App } from './App'
import { AppCrash, ErrorBoundary } from './components/ErrorBoundary'
import { ApiRequestError } from './lib/api'
import { restoreFonts } from './lib/fonts'
import { initLocale } from './lib/i18n'
import { reloadOnPreloadError } from './lib/lazy-reload'
import { ignoreAnimationIterations, restOutOfSight } from './lib/quiet-animations'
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

if (window.sillageDesktop?.window) document.documentElement.dataset.desktopChrome = window.sillageDesktop.window.platform
watchThemeColor()
reloadOnPreloadError()
ignoreAnimationIterations()
restOutOfSight()

const container = document.getElementById('root')
if (!container) throw new Error('Élément #root absent du document.')

// Load the selected language catalog before first render to avoid flashing English during download.
// Neither promise rejects (English fallback, system fonts); using `then` rather than top-level await avoids
// requiring that syntax from target browsers.
// Fonts load alongside the catalog so a chosen family does not swap in after first paint.
void Promise.all([initLocale(), restoreFonts()]).then(() => {
  createRoot(container).render(
    <StrictMode>
      <ErrorBoundary label="interface" fallback={(error, reset) => <AppCrash error={error} reset={reset} />}>
        <QueryClientProvider client={queryClient}>
          <TooltipProvider><DesktopTitleBar /><App /></TooltipProvider>
        </QueryClientProvider>
      </ErrorBoundary>
    </StrictMode>,
  )
})
