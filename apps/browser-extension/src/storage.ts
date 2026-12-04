import type { Owner, Theme } from './protocol.js'

/** Credentials of this browser on one Sillage instance, written once the link succeeds. */
export interface Link {
  instance: string
  deviceId: string
  /** Hex HMAC key shared with the daemon; it never travels after enrollment. */
  secret: string
}

/** What the daemon stamps into `config.json` when it builds the download. */
export interface PackagedConfig {
  instance?: string
  /** Single-use enrollment ticket, valid for a short time after the download. */
  ticket?: string
  /** Pre-made credentials, for tests and the desktop app's own folder. */
  deviceId?: string
  secret?: string
}

/** `outdated`: Sillage needs a newer extension. `sillageOutdated`: this extension needs a newer Sillage. */
export type Status = 'unlinked' | 'connecting' | 'connected' | 'offline' | 'refused' | 'outdated' | 'sillageOutdated'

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
  link?: Link
  /** The user's switch. Off by default: availability is something people turn on. */
  enabled?: boolean
  /** Ticket from `config.json` already spent, so a reload does not retry it forever. */
  spentTicket?: string
  /** This browser's name in Sillage, for the popup: sent on each connection and on rename. */
  label?: string
  /** The account's look in Sillage, which the popup, icon and page frame follow. */
  theme?: Theme
  /** The Sillage address last typed in the popup to link this browser, offered again next time. */
  lastInstance?: string
}

interface SessionArea {
  status?: Status
  held?: HeldTab[]
  /** Sessions that asked for the browser while it was off. */
  rings?: Owner[]
  /** The extension version the linked Sillage hands out, when newer ones exist. */
  latest?: string
}

export async function readLocal(): Promise<LocalArea> {
  return (await chrome.storage.local.get(['link', 'enabled', 'spentTicket', 'label', 'theme', 'lastInstance'])) as LocalArea
}

export async function writeLocal(values: LocalArea): Promise<void> {
  await chrome.storage.local.set(values)
}

export async function readSession(): Promise<SessionArea> {
  return (await chrome.storage.session.get(['status', 'held', 'rings', 'latest'])) as SessionArea
}

export async function writeSession(values: SessionArea): Promise<void> {
  await chrome.storage.session.set(values)
}

export async function readPackagedConfig(): Promise<PackagedConfig> {
  try {
    const response = await fetch(chrome.runtime.getURL('config.json'))
    return response.ok ? ((await response.json()) as PackagedConfig) : {}
  } catch {
    return {}
  }
}
