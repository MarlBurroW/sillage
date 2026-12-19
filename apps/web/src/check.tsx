import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ComponentType } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { TooltipProvider } from './components/ui/Tooltip'
import { initLocale, setLocale, type Locale } from './lib/i18n'
import './styles/index.css'

/**
 * Entry of check.html, the dev-only page where UI checks render one component against a mocked
 * API (scripts/checks/harness.mjs `mountComponent`). Checks used to rebuild this in the page from
 * Vite internals: the React Refresh preamble by hand, React from `/node_modules/.vite/deps/…`, and
 * react-query or the router from URLs fished out of an app file's rewritten imports, all of which
 * move with Vite and dependency updates. Here the providers come through the app's own module
 * graph, so the component and the providers around it load the same React and react-query.
 * Nothing in the app imports this file, and check.html is not a build input: it never reaches dist.
 */

type Props = Record<string, unknown>

interface MountOptions {
  /** Export to render; by default the one named like the file (UsagePanel.tsx → UsagePanel), else `default`. */
  export?: string
  locale?: Locale
  theme?: 'dark' | 'light'
  /** First entry of the in-memory router, for components that read the route. */
  route?: string
  /** Props passed as functions that record each call in `window.__check.calls`. */
  callbacks?: string[]
}

declare global {
  interface Window {
    __mount: (modulePath: string, props?: Props, options?: MountOptions) => Promise<void>
    __check: { calls: { name: string; args: unknown[] }[]; queryClient: QueryClient; render: (props: Props) => void }
  }
}

let root: Root | null = null

window.__mount = async (modulePath, props = {}, options = {}) => {
  document.documentElement.dataset.theme = options.theme ?? 'dark'
  // Through the app's own switch, so the catalog is loaded before the first render.
  await initLocale()
  await setLocale(options.locale ?? 'fr')
  const path = modulePath.startsWith('/') ? modulePath : `/${modulePath}`
  const module = (await import(/* @vite-ignore */ path)) as Record<string, ComponentType<Props> | undefined>
  const name = options.export ?? path.split('/').pop()?.replace(/\.\w+$/, '') ?? ''
  const Component = module[name] ?? (options.export ? undefined : module.default)
  if (!Component) throw new Error(`${path} exports no ${options.export ?? `${name} nor default`} component`)

  const calls: Window['__check']['calls'] = []
  const callbacks = Object.fromEntries((options.callbacks ?? []).map((callback) => [callback, (...args: unknown[]) => { calls.push({ name: callback, args }) }]))
  // No retries: a check wants a failing request to show at once, not after the back-off.
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const render = (next: Props) => root?.render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[options.route ?? '/']}>
        <TooltipProvider><Component {...next} {...callbacks} /></TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  root?.unmount()
  root = createRoot(document.getElementById('check')!)
  window.__check = { calls, queryClient, render }
  render(props)
}
