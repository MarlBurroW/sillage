import type { Owner } from './protocol.js'
import { profilesOf, sameLink, withLink, type Link, type Profile, type SavedProfiles } from './profiles.js'

export type { Link, Profile } from './profiles.js'

/**
 * An optional `config.json` beside the manifest, which links the extension on its own: development
 * and test builds carry one. The Chrome Web Store build has none; it links through its link page.
 */
export interface PackagedConfig {
  instance?: string
  /** Single-use enrollment ticket, valid for half an hour. */
  ticket?: string
  /** Pre-made credentials, for tests. */
  deviceId?: string
  secret?: string
}

/** `outdated`: Sillage needs a newer extension. `sillageOutdated`: this extension needs a newer Sillage. */
export type Status = 'unlinked' | 'connecting' | 'connected' | 'offline' | 'refused' | 'outdated' | 'sillageOutdated'

export function usable(status: Status): boolean {
  return status !== 'refused' && status !== 'outdated' && status !== 'sillageOutdated'
}

/** A tab under an agent's control. Kept in session storage: the worker may restart meanwhile. */
export interface HeldTab {
  tabId: number
  windowId: number
  owner: Owner
  openedByAgent: boolean
  /**
   * `debugger`: driven through `chrome.debugger` (Playwright tools, Chrome's banner, needs the tab
   * on screen). `page`: driven from inside the page, no banner, works hidden.
   */
  mode: 'debugger' | 'page'
  /** Our group, to notice when the user drags the tab out of it. */
  groupId: number | null
  /** The user's own group before we took the tab, restored on release when it still exists. */
  previousGroupId: number | null
}

interface LocalArea {
  profiles: Profile[]
  spentTicket?: string
  lastInstance?: string
}

export interface LiveState {
  deviceId: string
  status: Status
  held: HeldTab[]
  rings: Owner[]
}

export async function readLocal(): Promise<LocalArea> {
  const saved = await chrome.storage.local.get(['profiles', 'link', 'enabled', 'label', 'theme', 'spentTicket', 'lastInstance']) as SavedProfiles & Partial<LocalArea>
  return { profiles: profilesOf(saved), spentTicket: saved.spentTicket, lastInstance: saved.lastInstance }
}

/** Popup, link pages and worker can all write concurrently, including two ticket confirmations. */
async function updateProfiles(change: (profiles: Profile[]) => Profile[], spentTicket?: string): Promise<void> {
  await navigator.locks.request('profiles', async () => {
    const { profiles, lastInstance } = await readLocal()
    const next = change(profiles)
    const forgotLast = lastInstance && profiles.some((p) => p.link.instance === lastInstance)
      && !next.some((p) => p.link.instance === lastInstance)
    await chrome.storage.local.set({
      profiles: next,
      ...(spentTicket ? { spentTicket } : {}),
      ...(forgotLast ? { lastInstance: '' } : {}),
    })
    await chrome.storage.local.remove(['link', 'enabled', 'label', 'theme'])
  })
}

export function disableAll(): Promise<void> {
  return updateProfiles((list) => list.map((p) => ({ ...p, enabled: false })))
}

export function saveLink(link: Link, ticket?: string): Promise<void> {
  return updateProfiles((profiles) => withLink(profiles, link), ticket)
}

/** A late welcome or a stale popup must never modify the replacement device. */
export function changeProfile(link: Link, patch: Partial<Omit<Profile, 'link'>> | null): Promise<void> {
  return updateProfiles((profiles) => {
    if (!patch) return profiles.filter((p) => !sameLink(p.link, link))
    return profiles.map((p) => sameLink(p.link, link) ? { ...p, ...patch } : p)
  })
}

export function liveKey(instance: string): string {
  return 'live:' + instance
}

export async function readStates(profiles: Profile[]): Promise<LiveState[]> {
  const keys = profiles.map(({ link }) => liveKey(link.instance))
  const states = await chrome.storage.session.get(keys) as Record<string, LiveState>
  return profiles.map(({ link }) => {
    const state = states[liveKey(link.instance)]
    return state?.deviceId === link.deviceId ? state : { deviceId: link.deviceId, status: 'connecting', held: [], rings: [] }
  })
}

export async function readPackagedConfig(): Promise<PackagedConfig> {
  try {
    const response = await fetch(chrome.runtime.getURL('config.json'))
    return response.ok ? ((await response.json()) as PackagedConfig) : {}
  } catch {
    return {}
  }
}
