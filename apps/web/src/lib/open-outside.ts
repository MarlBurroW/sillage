import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { closeLayers } from './overlay-history'
import { jump } from './phone-nav'
import { PHONE_LAYOUT } from './viewport'

/**
 * A page asked for from outside the app: a notification tapped while it is running. The service
 * worker (`public/push-sw.js`) sends the address here instead of loading it, which would blank the
 * app, close its sockets and lose what is on screen. Without an answer it loads the page after all,
 * so nothing is answered before the shell can open it: signed out or crashed, a load is better.
 */

const MESSAGE = 'sillage:open'

interface Asked { path: string; answer: () => void }

/** Asked before the shell was there to open it, which a launch from a notification can do. */
let waiting: Asked | null = null
let openNow: ((path: string) => void) | null = null

/** The address inside the app, or null for one that is not its own. */
export function pathInside(url: unknown, origin: string): string | null {
  if (typeof url !== 'string') return null
  try {
    const target = new URL(url, origin)
    return target.origin === origin ? `${target.pathname}${target.search}${target.hash}` : null
  } catch {
    return null
  }
}

/** Whether the screen is already that page: a bare address says nothing of the filters or tab open in it. */
export function alreadyShown(path: string, { pathname, search, hash }: Pick<Location, 'pathname' | 'search' | 'hash'>): boolean {
  return path === `${pathname}${search}${hash}` || path === pathname
}

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent<{ type?: string; url?: unknown } | null>) => {
    if (event.data?.type !== MESSAGE) return
    const path = pathInside(event.data.url, window.location.origin)
    if (!path) return
    const answer = () => event.ports[0]?.postMessage(true)
    if (!openNow) return void (waiting = { path, answer })
    answer()
    openNow(path)
  })
}

export function useOpenFromOutside(): void {
  const navigate = useNavigate()
  useEffect(() => {
    openNow = (path) => closeLayers(() => {
      if (alreadyShown(path, window.location)) return
      if (window.matchMedia(PHONE_LAYOUT).matches) return jump(navigate, path)
      // On touch it takes the place of the page left there, as an app opened on it would show it;
      // a mouse finds the page it was reading behind Back, as with any link.
      void navigate(path, { replace: window.matchMedia('(pointer: coarse)').matches })
    })
    if (waiting) {
      const { path, answer } = waiting
      waiting = null
      answer()
      openNow(path)
    }
    return () => { openNow = null }
  }, [navigate])
}
