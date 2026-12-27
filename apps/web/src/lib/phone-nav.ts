import { useCallback, useMemo } from 'react'
import { useLocation, useNavigate, type NavigateFunction } from 'react-router-dom'
import { useAwaitingElsewhere } from './awaiting'
import { backTarget, chevronPops, isRoot } from './back-target'
import { useTranslate } from './i18n'
import { slideNext } from './page-transition'
import { pageBehind, rememberFirst } from './trail'
import { PHONE_LAYOUT, usePhoneLayout } from './viewport'

/**
 * Moving between the pages of a phone. Its history stays two deep, a root and what was opened from
 * it, so that the chevron, the edge swipe and Android's button all lead to the list:
 * - a row pushes its page, the chevron and Back pop it (`usePhoneBack`);
 * - from one root to another, the root takes the other's place (`useRootTab`);
 * - what comes from above the pages, a notification or the palette, takes the place of the page on
 *   screen, and only a root stays under it (`useJump`);
 * - a start on a page of its own lays the page above under it (`layPageAbove`).
 *
 * An entry added without a touch is skipped by the back swipe of iOS, together with the one under
 * it, unless nothing lies deeper: hence a page replaced rather than added everywhere but at the
 * very bottom.
 */

/** What the chevron of a `ScreenHeader` needs. */
export interface PhoneBack {
  label: string
  go: () => void
}

/**
 * The way back of the page on screen, null at a root. Goes one step back in the app's own history,
 * and finds that page as it was left; with nothing behind, the page above takes this one's place.
 * `parent` corrects the rule for a page that knows better.
 */
export function usePhoneBack(parent?: { to: string; label?: string }): PhoneBack | null {
  const t = useTranslate()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const to = parent?.to ?? backTarget(pathname)?.to
  const label = parent?.label ?? t('common.back')
  return useMemo(() => {
    if (!to) return null
    return {
      label,
      go: () => {
        slideNext()
        if (chevronPops(pageBehind(), pathname)) void navigate(-1)
        else void navigate(to, { replace: true })
      },
    }
  }, [to, label, pathname, navigate])
}

/**
 * How many things wait for the person beside the page on screen: the amber count of the chevron.
 * `conversationId` leaves out that one's own request; without it, the conversation of the address is.
 */
export function useWaitingElsewhere(conversationId?: string): number {
  return useAwaitingElsewhere(conversationId)
}

/** The entry React Router is on, and the marks of open layers over it (lib/overlay-history.ts). */
const place = () => {
  const { idx = 0, sg } = (window.history.state ?? {}) as { idx?: number | null; sg?: { depth: number } }
  return { idx: idx ?? 0, layers: sg?.depth ?? 0 }
}

/** The root asked for while others are being left: the router shows it in place of the one it lands on. */
let landing: string | null = null
export function takeLanding(): string | null {
  const to = landing
  landing = null
  return to
}
/** A step the browser never took, as while a page unloads. */
const LOST_STEP_MS = 500

/** Goes to the root of a space, in place of the one on screen and of anything it was opened over. */
export function useRootTab(): (to: string) => void {
  const navigate = useNavigate()
  return useCallback((to) => toRoot(navigate, to), [navigate])
}

function toRoot(navigate: NavigateFunction, to: string): void {
  const { idx, layers } = place()
  if (idx === 0) return void navigate(to, { replace: true })
  landing = to
  window.history.go(-(idx + layers))
  setTimeout(() => {
    if (landing === to) void navigate(takeLanding()!, { replace: true })
  }, LOST_STEP_MS)
}

/** Opens a page asked for from above the pages: a notification, a banner, the palette. */
export function useJump(): (to: string) => void {
  const navigate = useNavigate()
  const phone = usePhoneLayout()
  return useCallback((to) => jump(navigate, to, phone), [navigate, phone])
}

export function jump(navigate: NavigateFunction, to: string, phone = window.matchMedia(PHONE_LAYOUT).matches): void {
  if (!phone) return void navigate(to)
  if (isRoot(to.split(/[?#]/, 1)[0]!)) return toRoot(navigate, to)
  const touched = navigator.userActivation?.isActive ?? true
  void navigate(to, { replace: !isRoot(window.location.pathname) || (!touched && place().idx > 0) })
}

/**
 * Before the router reads the address: a start on a page that has one above it, from a notification,
 * a link or the session last open, puts that one under it. A reload keeps the history it had.
 */
export function layPageAbove(): void {
  if (!window.matchMedia(PHONE_LAYOUT).matches) return
  const { pathname, search, hash } = window.location
  const state = window.history.state as { idx?: number; usr?: unknown } | null
  const above = backTarget(pathname)
  if (!above || typeof state?.idx === 'number') return
  window.history.replaceState({ usr: null, key: 'above', idx: 0 }, '', above.to)
  window.history.pushState({ usr: state?.usr ?? null, key: 'start', idx: 1 }, '', pathname + search + hash)
  rememberFirst(above.to)
}
