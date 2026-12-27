import { startTransition, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Router, UNSAFE_createBrowserHistory as createBrowserHistory, createPath, type Navigator } from 'react-router-dom'
import { slide, takeMotion } from '../lib/page-transition'
import { takeLanding } from '../lib/phone-nav'

/**
 * React Router's own `BrowserRouter`, and the pages of a phone that slide from one to the next
 * (lib/page-transition.ts). The router's `viewTransition` option needs another kind of router, and
 * would slide a second time what the edge swipe of iOS has already moved.
 */
export function AppRouter({ children }: { children: ReactNode }) {
  const [history] = useState(() => createBrowserHistory({ window, v5Compat: true }))
  const [state, setState] = useState({ action: history.action, location: history.location })
  const latest = useRef(state)
  const drawn = useRef(state)
  useLayoutEffect(() => { drawn.current = state }, [state])

  // A link compares its target with the page on screen. Pressed twice before the next one is drawn,
  // it would put that page in the history twice, and Back would lead from it to itself.
  const navigator = useMemo<Navigator>(() => ({
    createHref: history.createHref,
    encodeLocation: history.encodeLocation,
    go: history.go,
    replace: history.replace,
    push: (to, state) => {
      const again = latest.current !== drawn.current && createPath(latest.current.location) === (typeof to === 'string' ? to : createPath(to))
      if (again) history.replace(to, state)
      else history.push(to, state)
    },
  }), [history])

  useLayoutEffect(() => {
    let moved: boolean | undefined
    const onPop = (event: PopStateEvent) => { moved = event.hasUAVisualTransition }
    // Before the router's own listener.
    window.addEventListener('popstate', onPop, { capture: true })
    const stop = history.listen(({ action, location }) => {
      // On the way to the root of another space: the one passed through is never shown.
      const root = `${action}` === 'POP' ? takeLanding() : null
      if (root !== null) return history.replace(root)
      const from = latest.current.location.pathname
      latest.current = { action, location }
      const motion = takeMotion(from, location.pathname, { action: `${action}`, moved: `${action}` === 'POP' ? moved : undefined })
      // The latest rather than this one: another page may be asked for while the screen is drawn.
      if (motion) slide(motion, () => setState(latest.current))
      else startTransition(() => setState(latest.current))
    })
    return () => {
      stop()
      window.removeEventListener('popstate', onPop, { capture: true })
    }
  }, [history])

  return <Router location={state.location} navigationType={state.action} navigator={navigator}>{children}</Router>
}
