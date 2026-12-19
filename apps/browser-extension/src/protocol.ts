/**
 * Copy of the wire contract in `packages/protocol/src/user-browser.ts`. The extension compiles
 * without a bundler, so it cannot import that package at runtime;
 * `apps/server/test/user-browser.test.ts` checks that the constants agree, and the types when the
 * server's tests are typechecked.
 */
export const PROTOCOL_VERSION = 2
export const EXTENSION_PATH = '/api/user-browser/extension'
export const PROOF_LABELS = { extension: 'extension:', daemon: 'daemon:' } as const

export interface Owner {
  conversationId: string
  title: string
  agent?: string
}

export interface TabInfo {
  tabId: number
  windowId: number
  title: string
  url: string
  active: boolean
  heldBy: string | null
  openedByAgent: boolean
}

export type ReleaseReason = 'user' | 'switch_off' | 'debugger_detached' | 'tab_closed'

/** The account's look in Sillage, as `UserBrowserTheme` sends it. */
export interface Theme {
  mode: 'light' | 'dark' | 'system'
  hue: number
  tint: number
}

export type Request =
  | { id: number; method: 'tabs.list'; params: Record<string, never> }
  | { id: number; method: 'tabs.open'; params: { owner: Owner; url?: string; background?: boolean } }
  | { id: number; method: 'tabs.take'; params: { owner: Owner; tabId: number; mode?: 'debugger' | 'page' } }
  | { id: number; method: 'tabs.navigate'; params: { tabId: number; url: string } }
  | { id: number; method: 'tabs.back'; params: { tabId: number } }
  | { id: number; method: 'tabs.capture'; params: { tabId: number } }
  | { id: number; method: 'engine.call'; params: { tabId: number; name: string; args?: Record<string, unknown> } }
  | { id: number; method: 'tabs.release'; params: { tabId: number } }
  | { id: number; method: 'tabs.show'; params: { tabId: number } }
  | { id: number; method: 'tabs.close'; params: { tabId: number } }
  | { id: number; method: 'cdp.send'; params: { tabId: number; sessionId?: string; method: string; params?: Record<string, unknown> } }
  | { id: number; method: 'ring'; params: { owner: Owner } }
  | { id: number; method: 'device.label'; params: { label: string } }
  | { id: number; method: 'device.theme'; params: Theme }
  | { id: number; method: 'page.run'; params: { tabId: number; action: 'ready' | 'type' | 'click' | 'text'; selector?: string; text?: string } }

/**
 * What the daemon's challenge says about its protocol (absent before 2): `outdated` when it needs a
 * newer extension, `sillageOutdated` when this extension, updated from the store, is ahead of it.
 */
export function protocolMismatch(challenge: Record<string, unknown> | undefined): 'outdated' | 'sillageOutdated' | null {
  const theirs = typeof challenge?.protocol === 'number' ? challenge.protocol : 1
  if (theirs === PROTOCOL_VERSION) return null
  return theirs < PROTOCOL_VERSION ? 'sillageOutdated' : 'outdated'
}

/** Failure with a stable code the daemon turns into an explanation for the agent. */
export class RequestError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
  }
}
