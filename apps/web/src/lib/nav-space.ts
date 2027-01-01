import { useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { remoteLocation, type RemoteSpace } from './remote-path'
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
  | RemoteSpace

/**
 * Spaces that own a list get the column, the settings theirs included: their categories. Tool pages (services, resources,
 * consumption) keep the full width: they have no list, and a session list beside them would name another space. Benchmarks and
 * automations list theirs on a page: opened now and then, one at a time, each needs all the width for its columns.
 */
export function hasColumn(space: NavSpace): boolean {
  return space === 'activity' || space === 'notifications' || space === 'discussions' || space === 'pulls' || space === 'settings' || space.startsWith('project:') || space.startsWith('remote:')
}

export function isDiscussionSpace(space: NavSpace | null): boolean {
  return space === 'discussions' || remoteLocation(space)?.projectId === null
}

export function projectOfSpace(space: NavSpace): string | null {
  return space.startsWith('project:') ? space.slice('project:'.length) : null
}

/** Where one starts from anywhere: the logo of the rail opens it, beside the column of Activity. */
export const HOME_PATH = '/home'
/** Outside every space: the column stays that of the last one. */
export const NEW_PROJECT_PATH = '/projects/new'

/** The space a path belongs to, or null for pages outside every space (project creation). */
export function routeSpace(pathname: string): NavSpace | null {
  const project = /^\/p\/([\w-]+)/.exec(pathname)?.[1]
  if (project) return `project:${project}`
  const remote = remoteLocation(pathname)
  if (remote) return remote.space
  const head = pathname.split('/')[1]
  if (head === 'notifications' || head === 'discussions' || head === 'pulls' || head === 'benchmarks' || head === 'automations' || head === 'services' || head === 'resources' || head === 'consumption') return head
  // The skill editor is opened from the settings library and returns to it.
  if (head === 'settings' || head === 'skills') return 'settings'
  // Activity's own pages: the wall its list fills, and the decisions it asked. Home has its list beside it.
  if (head === 'wall' || head === 'decisions' || pathname === HOME_PATH) return 'activity'
  return null
}

/** Where a browser profile belongs, the account's settings or a project, its address does not say: its page does, once it knows (`useTellSpace`). */
const TOLD_BY_PAGE = /^\/browser-profiles\//
export const toldByPage = (pathname: string) => TOLD_BY_PAGE.test(pathname)

let told: NavSpace | null = null
export function useTellSpace(space: NavSpace | null): void {
  useLayoutEffect(() => {
    told = space
    tellAll()
    return () => {
      told = null
      tellAll()
    }
  }, [space])
}

/**
 * The space of the page, else the last one there was: a page outside every space keeps its list beside it.
 * `null` while the first page opened has not said yet where it belongs.
 */
export function useNavSpace(fallback: NavSpace | null): NavSpace | null {
  const { pathname } = useLocation()
  const said = useSyncExternalStore(listen, () => told, () => null)
  const later = toldByPage(pathname)
  const routed = routeSpace(pathname) ?? (later ? said : null)
  // Adopted during render so the column never shows one frame of the previous space.
  const [remembered, setRemembered] = useState(routed)
  if (routed && routed !== remembered) setRemembered(routed)
  const space = routed ?? remembered ?? (later ? null : fallback)
  useLayoutEffect(() => {
    if (space === shown) return
    shown = space
    tellAll()
  }, [space])
  return space
}

/** What the navigation shows, for the page beside it: a page outside every space has a list to unfold too. */
let shown: NavSpace | null = null
const listeners = new Set<() => void>()
function listen(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
function tellAll() {
  for (const listener of listeners) listener()
}

export function useShownSpace(): NavSpace | null {
  const routed = routeSpace(useLocation().pathname)
  const beside = useSyncExternalStore(listen, () => shown, () => null)
  return routed ?? beside
}
