import { useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { useLocation } from 'react-router-dom'

/**
 * What the rail selects. A space is a place with its own destinations; the column lists what the
 * selected space holds, so nothing global competes with a project's sessions for height.
 */
export type NavSpace =
  | 'activity'
  | 'notifications'
  | 'discussions'
  | 'pulls'
  | 'benchmarks'
  | 'automations'
  | 'services'
  | 'resources'
  | 'consumption'
  | 'settings'
  | `project:${string}`

/**
 * Spaces that own a list get the column. Tool pages (services, resources, consumption, settings) keep the full width: they
 * carry their own navigation and a session list beside them would name another space.
 */
export function hasColumn(space: NavSpace): boolean {
  return space === 'activity' || space === 'notifications' || space === 'discussions' || space === 'pulls' || space === 'benchmarks' || space === 'automations' || space.startsWith('project:')
}

export function projectOfSpace(space: NavSpace): string | null {
  return space.startsWith('project:') ? space.slice('project:'.length) : null
}

/** The space a path belongs to, or null for pages outside every space (project creation). */
export function routeSpace(pathname: string): NavSpace | null {
  const project = /^\/p\/([\w-]+)/.exec(pathname)?.[1]
  if (project) return `project:${project}`
  const head = pathname.split('/')[1]
  if (head === 'notifications' || head === 'discussions' || head === 'pulls' || head === 'benchmarks' || head === 'automations' || head === 'services' || head === 'resources' || head === 'consumption') return head
  // The skill editor is opened from the settings library and returns to it.
  if (head === 'settings' || head === 'skills') return 'settings'
  // Activity's own pages: the wall its list fills, and the decisions it asked.
  if (head === 'wall' || head === 'decisions') return 'activity'
  return null
}

/** The space of the page, else the last one there was: a page outside every space keeps its list beside it. */
export function useNavSpace(fallback: NavSpace | null): NavSpace | null {
  const { pathname } = useLocation()
  const routed = routeSpace(pathname)
  // Adopted during render so the column never shows one frame of the previous space.
  const [remembered, setRemembered] = useState(routed)
  if (routed && routed !== remembered) setRemembered(routed)
  const space = routed ?? remembered ?? fallback
  useLayoutEffect(() => {
    if (space === shown) return
    shown = space
    for (const listener of listeners) listener()
  }, [space])
  return space
}

/** What the navigation shows, for the page beside it: a page outside every space has a list to unfold too. */
let shown: NavSpace | null = null
const listeners = new Set<() => void>()

export function useShownSpace(): NavSpace | null {
  const routed = routeSpace(useLocation().pathname)
  const beside = useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener) }, () => shown, () => null)
  return routed ?? beside
}
