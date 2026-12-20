import { z } from 'zod'

/**
 * The user's own browser, driven through the Sillage extension (`apps/browser-extension`).
 *
 * The extension opens a WebSocket to the instance and acts in the tabs an agent holds with the
 * page engine it carries (`apps/browser-extension/engine/`): Playwright's aria snapshots and DOM
 * events, run in its isolated world, so no debugger banner and hidden tabs work. The Chrome Web
 * Store forbids code sent by a server, hence an engine inside the extension; only
 * `browser_evaluate`, the agent's own code, goes through `chrome.debugger`, which stays on the tab
 * until a minute after the agent's last call: Chrome's banner resizes every page of the user's
 * browser as it comes and goes, so it comes once per burst of work. Agents use the same
 * Playwright MCP tool names as with the agent browser.
 *
 * The extension enforces the user's switch itself: while it is off, it refuses every tab command
 * whatever the daemon asks, so availability never depends on the server behaving.
 */

/**
 * Bumped when either side needs something the other may lack; both refuse a different one. The
 * daemon states its own in the challenge, so an extension that updated itself from the store can
 * tell the user that Sillage, not the extension, needs updating. 2: the engine ships inside the
 * extension (1 received it from Sillage).
 */
export const USER_BROWSER_PROTOCOL_VERSION = 2

/**
 * The Chrome Web Store item's ID. Its public `key` sits in the extension manifest, so the store
 * install, the download and the Desktop app's folder share it, in every Chromium browser (Chrome,
 * Edge, Brave). Must match `apps/browser-extension/static/manifest.json`.
 */
export const USER_BROWSER_EXTENSION_ID = 'jlbaifpkndkgaefdmfojadbonjdlmpjd'
export const USER_BROWSER_EXTENSION_ORIGIN = `chrome-extension://${USER_BROWSER_EXTENSION_ID}`
/**
 * The ID of extensions before 0.7.0, made with a key of our own. Still let in, so they hear that
 * they are too old (4426) instead of being turned away at the door.
 */
export const USER_BROWSER_LEGACY_EXTENSION_ID = 'ceikhhddhfbfekbdpckfjbckjmpennff'
/** The only origins the daemon accepts the extension's WebSocket from: a web page cannot claim one. */
export const USER_BROWSER_EXTENSION_ORIGINS: readonly string[] = [USER_BROWSER_EXTENSION_ORIGIN, `chrome-extension://${USER_BROWSER_LEGACY_EXTENSION_ID}`]

/** MCP server name of the tools that drive the user's browser (`mcp/user-browser-mcp.mjs`). */
export const USER_BROWSER_MCP_SERVER_NAME = 'user-browser'

/** WebSocket the extension connects to. */
export const USER_BROWSER_EXTENSION_PATH = '/api/user-browser/extension'
/** Path prefix of a conversation's CDP relay, followed by the conversation id. */
export const USER_BROWSER_CDP_PREFIX = '/api/user-browser/cdp/'
/** Path prefix the browser tools post their calls to, followed by the conversation id. */
export const USER_BROWSER_AGENT_PREFIX = '/api/user-browser/agent/'

/** Longest name of a linked browser. Agents pick a browser by name, so an account's names differ. */
export const USER_BROWSER_LABEL_MAX = 60

/**
 * The account's look in Sillage, which the extension's popup, toolbar icon and page frame follow,
 * so they match the app the user chose. `system` follows the browser's light or dark preference.
 */
export interface UserBrowserTheme {
  mode: 'light' | 'dark' | 'system'
  /** Accent hue, 0–360, Sillage's hue setting. */
  hue: number
  /** How much surfaces take the hue, Sillage's tint setting. */
  tint: number
}

/** Sillage's own defaults: the look of an account that chose nothing, and of an unlinked browser. */
export const DEFAULT_USER_BROWSER_THEME: UserBrowserTheme = { mode: 'system', hue: 318, tint: 0.25 }

/** Renaming a linked browser, from Settings › Browser or right after linking it. */
export const userBrowserRenameSchema = z.object({
  label: z.string().trim().min(1).max(USER_BROWSER_LABEL_MAX),
})

/** Who holds a tab, shown on its tab group and in the popup. */
export const userBrowserOwnerSchema = z.object({
  conversationId: z.string().min(1).max(100),
  /** Session title, cut to fit a tab group label. */
  title: z.string().max(200),
  /** Picks the group colour, so people recognise the CLI at a glance. */
  agent: z.string().max(40).optional(),
})
export type UserBrowserOwner = z.infer<typeof userBrowserOwnerSchema>

/** What the extension reports about a tab; held tabs carry their holder. */
export const userBrowserTabSchema = z.object({
  tabId: z.number().int(),
  windowId: z.number().int(),
  title: z.string(),
  url: z.string(),
  active: z.boolean(),
  /** Conversation holding the tab, or null when it is the user's alone. */
  heldBy: z.string().nullable(),
  /** Opened by an agent: closing it is allowed, while a taken tab is only released. */
  openedByAgent: z.boolean(),
})
export type UserBrowserTab = z.infer<typeof userBrowserTabSchema>

/** CDP target description, as `Target.getTargetInfo` returns it. */
export const cdpTargetInfoSchema = z.object({
  targetId: z.string(),
  type: z.string(),
  title: z.string(),
  url: z.string(),
  attached: z.boolean().optional(),
  browserContextId: z.string().optional(),
}).passthrough()
export type CdpTargetInfo = z.infer<typeof cdpTargetInfoSchema>

/**
 * Requests the daemon sends; the extension answers each with `{ id, result }` or `{ id, error }`.
 * Every tab request is refused while the switch is off, and `cdp.send` only reaches held tabs.
 */
export interface UserBrowserRequests {
  'tabs.list': { params: Record<string, never>; result: { tabs: UserBrowserTab[] } }
  /**
   * Opens a tab in the holder's own window (one per session, created unfocused) and attaches the
   * debugger: Chrome only paints and delivers input to a tab that is the active one of a window.
   */
  'tabs.open': { params: { owner: UserBrowserOwner; url?: string; background?: boolean }; result: { tabId: number; targetInfo: CdpTargetInfo | null } }
  /** Puts one of the user's tabs under the holder's control; `page` (default) needs no debugger. */
  'tabs.take': { params: { owner: UserBrowserOwner; tabId: number; mode?: 'debugger' | 'page' }; result: { tabId: number; targetInfo: CdpTargetInfo | null } }
  /** Loads a URL in a held tab and waits for it to finish loading. */
  'tabs.navigate': { params: { tabId: number; url: string }; result: { url: string; title: string } }
  'tabs.back': { params: { tabId: number }; result: { url: string; title: string } }
  /** PNG of the tab, only while it is the visible tab of a window that is not minimized. */
  'tabs.capture': { params: { tabId: number }; result: { data: string } }
  /**
   * One action of the extension's page engine in a held tab, installing the engine in the document
   * first if needed. `evaluate` runs the agent's function through the debugger instead.
   */
  'engine.call': { params: { tabId: number; name: string; args?: Record<string, unknown> }; result: { value?: unknown; error?: string } }
  /** Detaches and leaves the tab to the user, still open. */
  'tabs.release': { params: { tabId: number }; result: Record<string, never> }
  /** Makes a tab an agent opened the active one of its window, without focusing the window. */
  'tabs.show': { params: { tabId: number }; result: Record<string, never> }
  /** Closes a tab an agent opened; refused for a taken tab. */
  'tabs.close': { params: { tabId: number }; result: Record<string, never> }
  'cdp.send': { params: { tabId: number; sessionId?: string; method: string; params?: Record<string, unknown> }; result: unknown }
  /** Doorbell: an agent needs the browser while it is off. Allowed while off. */
  ring: { params: { owner: UserBrowserOwner }; result: Record<string, never> }
  /** The browser's new name in Sillage, for the popup. Extensions before 0.4.0 refuse it. */
  'device.label': { params: { label: string }; result: Record<string, never> }
  /** The account's look changed in Sillage. Extensions before 0.5.0 refuse it. */
  'device.theme': { params: UserBrowserTheme; result: Record<string, never> }
  /**
   * An action run inside the page rather than through the debugger: no Chrome banner, and it
   * works in a hidden tab, with untrusted events. Proof of concept, by CSS selector.
   */
  'page.run': {
    params: { tabId: number; action: 'ready' | 'type' | 'click' | 'text'; selector?: string; text?: string }
    result: { ok: boolean; value?: string; error?: string }
  }
}
export type UserBrowserMethod = keyof UserBrowserRequests

/** Why a held tab went back to the user. */
export const userBrowserReleaseReasonSchema = z.enum([
  /** “Take back” in the popup, or the tab left its group. */
  'user',
  /** The switch was turned off. */
  'switch_off',
  /** “Cancel” on Chrome's debugging banner, or DevTools took the tab. */
  'debugger_detached',
  'tab_closed',
])
export type UserBrowserReleaseReason = z.infer<typeof userBrowserReleaseReasonSchema>

/**
 * Handshake, so the device secret never crosses the wire: the daemon sends a challenge, the
 * extension proves it knows the secret and sends its own challenge, the daemon proves it back.
 * The second proof matters on localhost, where another program could take the port while Sillage
 * is closed and would otherwise get to drive the browser. The daemon's `welcome` carries its proof,
 * the browser's name in Sillage (`label`), the account's look (`theme`) and the extension version
 * this Sillage hands out (`latest`), which the popup shows.
 */
export const userBrowserHelloSchema = z.object({
  event: z.literal('hello'),
  params: z.object({
    protocol: z.number().int(),
    deviceId: z.string().min(1).max(100),
    /** Extension's challenge for the daemon. */
    nonce: z.string().min(16).max(200),
    /** HMAC-SHA256(secret, 'extension:' + daemon nonce), hex. */
    proof: z.string().min(16).max(200),
    version: z.string().max(40),
    enabled: z.boolean(),
    /** Browser user agent, so Playwright sees a real headful Chrome version. */
    userAgent: z.string().max(500),
    /**
     * The page engine's actions this extension carries. A store update and a self-hosted Sillage
     * move apart: a tool needing an action the extension lacks is refused with an explanation.
     * Absent from protocol 1, which only matters to tell such an extension to update.
     */
    actions: z.array(z.string().max(60)).max(100).optional(),
  }),
})

/** Events the extension sends after the handshake. */
export const userBrowserEventSchema = z.discriminatedUnion('event', [
  z.object({ event: z.literal('state'), params: z.object({ enabled: z.boolean() }) }),
  z.object({
    event: z.literal('cdp.event'),
    params: z.object({
      tabId: z.number().int(),
      sessionId: z.string().optional(),
      method: z.string(),
      params: z.record(z.string(), z.unknown()).optional(),
    }),
  }),
  z.object({ event: z.literal('tab.released'), params: z.object({ tabId: z.number().int(), reason: userBrowserReleaseReasonSchema }) }),
])
export type UserBrowserEvent = z.infer<typeof userBrowserEventSchema>

/** Labels the two HMAC proofs so one can never be replayed as the other. */
export const USER_BROWSER_PROOF_LABELS = { extension: 'extension:', daemon: 'daemon:' } as const

/** A linked browser as the account's settings page shows it. */
export interface UserBrowserDeviceDto {
  id: string
  /** The name the user gave it, “Chrome · macOS” until then; unique within the account. */
  label: string
  createdAt: number
  /** Now while connected, else when it last connected; null if it never did after linking. */
  lastSeenAt: number | null
  online: boolean
  /** The user's switch in the extension popup; false while offline. */
  enabled: boolean
  /** Extension version while connected, or the one Sillage last turned away as too old. */
  version: string | null
  /** Offline because Sillage turned its extension away: it no longer speaks Sillage's protocol. */
  outdated: boolean
  heldTabs: number
}

export interface UserBrowserDevicesDto {
  devices: UserBrowserDeviceDto[]
}

/**
 * What the extension's link page needs to link the browser it runs in: the address that browser
 * reaches Sillage at, and a single-use ticket. Sillage opens that page once it finds the extension,
 * installed from the Chrome Web Store, in the browser showing it.
 */
export interface UserBrowserLinkTicketDto {
  instance: string
  ticket: string
}

/** The page of the extension that links the browser it runs in; web pages may open it. */
export const USER_BROWSER_LINK_PAGE = `${USER_BROWSER_EXTENSION_ORIGIN}/link.html`

/** The extension's Chrome Web Store page, its only source: installed from there, it updates itself. */
export const USER_BROWSER_STORE_URL = `https://chromewebstore.google.com/detail/${USER_BROWSER_EXTENSION_ID}`

/**
 * Sillage's page that hands a link ticket (in its fragment) to the extension of the browser opening
 * it: the Desktop app opens it in the user's own browser, which has no session in the app.
 * `apps/desktop/src/main.ts` repeats it.
 */
export const USER_BROWSER_LINK_BROWSER_PATH = '/link-browser'
