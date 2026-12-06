import { z } from 'zod'

/**
 * Agent browsers (card #112): one headless Chromium per conversation, owned by the daemon. The
 * agent drives it through Playwright MCP connected to a daemon CDP proxy; people watch it live and
 * take over through the daemon's own CDP connection. Optional, behind the `browser` tool family.
 * Browser profiles (card #215) add persistent browsers people sign in to, watched the same way.
 */

/** Pinned like the CLIs: the MCP server's tool names and flags are what agents and Sillage rely on. */
export const PLAYWRIGHT_MCP_PACKAGE = '@playwright/mcp'
export const PLAYWRIGHT_MCP_VERSION = '0.0.86'

/**
 * MCP server name the browser tools arrive under. Distinct from a user's own `browser` or
 * `playwright` server, and recognizable in tool names (`mcp__sillage-browser__browser_click`).
 */
export const BROWSER_MCP_SERVER_NAME = 'sillage-browser'

/** Where the browser engine came from, so the settings screen can explain what runs. */
export type BrowserEngineSource = 'config' | 'system' | 'playwright-cache' | 'sillage'

export interface BrowserStatusDto {
  /** The browser tools need both: the MCP server agents call, and an engine to drive. */
  mcp: { installed: boolean; version: string | null }
  engine: { path: string; source: BrowserEngineSource } | null
  /** Ready to hand to sessions: both parts present. */
  ready: boolean
  installing: boolean
  /** Last install step, shown while `installing`. */
  progress: string | null
  /** Last install failure, cleared by the next attempt. */
  error: string | null
}

export interface BrowserTabDto {
  targetId: string
  url: string
  title: string
}

/**
 * A running browser, as lists show it: a conversation's throwaway browser, or a profile's
 * persistent one. Exactly one of `conversationId` and `profile` is set.
 */
export interface BrowserDto {
  conversationId: string | null
  conversationTitle: string
  profile: { id: string; name: string } | null
  projectId: string | null
  startedAt: number
  /** The tab the live view follows by default: the one the agent used last. */
  activeTargetId: string | null
  tabs: BrowserTabDto[]
  /** Agent connections (Playwright MCP) currently attached. */
  agentConnected: boolean
  /** Conversations whose agent is connected: several share a profile's browser. */
  agentConversationIds: string[]
  viewers: number
}

export interface BrowserListDto {
  browsers: BrowserDto[]
}

/**
 * A persistent browser profile (card #215) that a person signs in to, so agents reach those sites
 * authenticated. Personal (`projectId` null, the account's own) or a project's. Holds many sites,
 * one account per site.
 */
export interface BrowserProfileDto {
  id: string
  name: string
  description: string
  projectId: string | null
  /** The caller may rename and delete it: its owner, or the project's owner. */
  canEdit: boolean
  /** Its browser is running now. */
  running: boolean
  /** Sites followed in it, and how many need the person (signed out, stopped by a check, failing). */
  sites: { total: number; attention: number }
  /** Page a new tab opens on. */
  homeUrl: string
  lastUsedAt: number | null
  createdAt: number
}

export interface BrowserProfileListDto {
  profiles: BrowserProfileDto[]
}

/**
 * What a conversation's Browser panel offers to work in: the profiles its session may reach and
 * the viewer may use, and the one its browser works in now (null: its own, signed in to nothing).
 */
export interface ConversationBrowserProfilesDto {
  current: string | null
  profiles: Array<{ id: string; name: string; projectId: string | null }>
}

export const setConversationBrowserProfileBodySchema = z.object({
  /** Null: the conversation's own browser, signed in to nothing. */
  profileId: z.string().min(1).nullable(),
  /** Starts that browser at once, for a person opening it from the panel. */
  open: z.boolean().default(false),
})

export const BROWSER_PROFILE_NAME_MAX = 60
/** A few words, optional: what the profile is for, for people and for agents choosing between two. */
export const BROWSER_PROFILE_DESCRIPTION_MAX = 80
export const BROWSER_PROFILE_HOME_DEFAULT = 'https://www.google.com/'

/** A web page (`https://` added when typed without one): the home page is never `about:blank`, nor a local file. */
const homeUrlSchema = z.string().trim().min(1).max(2048)
  .transform((value) => (/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`))
  .refine((value) => /^https?:\/\/[^\s/?#]+([/?#]\S*)?$/i.test(value), 'Not a web address.')

export const createBrowserProfileBodySchema = z.object({
  name: z.string().trim().min(1).max(BROWSER_PROFILE_NAME_MAX),
  description: z.string().trim().max(BROWSER_PROFILE_DESCRIPTION_MAX).default(''),
  /** Null or absent: a personal profile. */
  projectId: z.string().min(1).nullable().default(null),
  homeUrl: homeUrlSchema.default(BROWSER_PROFILE_HOME_DEFAULT),
})
export type CreateBrowserProfileBody = z.infer<typeof createBrowserProfileBodySchema>

export const updateBrowserProfileBodySchema = z.object({
  name: z.string().trim().min(1).max(BROWSER_PROFILE_NAME_MAX).optional(),
  description: z.string().trim().max(BROWSER_PROFILE_DESCRIPTION_MAX).optional(),
  homeUrl: homeUrlSchema.optional(),
})
export type UpdateBrowserProfileBody = z.infer<typeof updateBrowserProfileBodySchema>

const modifiers = z.number().int().min(0).max(15).default(0)

/** Viewer → daemon, over `/api/conversations/:id/browser/live`. Coordinates are CSS pixels of the page. */
export const browserClientMessageSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('watch'), targetId: z.string().min(1).nullable() }),
  z.object({
    t: z.literal('mouse'),
    type: z.enum(['mousePressed', 'mouseReleased', 'mouseMoved']),
    x: z.number(),
    y: z.number(),
    button: z.enum(['none', 'left', 'middle', 'right']).default('left'),
    clickCount: z.number().int().min(0).max(3).default(1),
    modifiers,
  }),
  z.object({ t: z.literal('wheel'), x: z.number(), y: z.number(), deltaX: z.number(), deltaY: z.number(), modifiers }),
  z.object({
    t: z.literal('key'),
    type: z.enum(['keyDown', 'keyUp']),
    key: z.string().max(32),
    code: z.string().max(32),
    /** Printable keys carry their text, so keyDown also inserts the character. */
    text: z.string().max(8).optional(),
    keyCode: z.number().int().min(0).max(255).optional(),
    modifiers,
  }),
  /** Pasted or composed text (IME, phone keyboards), inserted at the caret. */
  z.object({ t: z.literal('text'), text: z.string().max(10_000) }),
  z.object({ t: z.literal('navigate'), url: z.string().min(1).max(4096) }),
  z.object({ t: z.literal('history'), action: z.enum(['back', 'forward', 'reload', 'stop']) }),
  /** Opens a tab and shows it: on the page given, else a profile's home page, else blank. */
  z.object({ t: z.literal('newTab'), url: z.string().min(1).max(4096).optional() }),
  /** Loads a profile's home page in the watched tab. */
  z.object({ t: z.literal('home') }),
  /**
   * Starts the browser being watched when it is not running: from a conversation's panel, the one
   * its agent works in, for a person preparing a page for it (signing in, opening a form).
   */
  z.object({ t: z.literal('open') }),
  /**
   * Asks for the text selected in the watched page, answered by a `clipboard` message: the page
   * runs in a browser on the server, whose clipboard is not the viewer's.
   */
  z.object({ t: z.literal('copy') }),
  /**
   * Closes a tab, such as a sign-in popup ("Continue with Google") left open after a failed or
   * abandoned login; the view falls back to another tab. The last tab is kept.
   */
  z.object({ t: z.literal('closeTab'), targetId: z.string().min(1) }),
  /**
   * Lays the watched page out at the viewer's size while they drive it from a narrow screen (a
   * phone), instead of a 1280-pixel page shrunk to illegible; null returns it to its own size.
   * CSS pixels, and the screen's pixel ratio for sharp frames.
   */
  z.object({
    t: z.literal('viewport'),
    size: z.object({ width: z.number().int().min(200).max(2000), height: z.number().int().min(200).max(2000), scale: z.number().min(1).max(3) }).nullable(),
  }),
])
export type BrowserClientMessage = z.infer<typeof browserClientMessageSchema>

/** Daemon → viewer. */
export type BrowserServerMessage =
  | { t: 'state'; browser: BrowserDto | null; watching: string | null }
  /** JPEG frame (base64) with the page size it was drawn at, for mapping pointer coordinates. */
  | { t: 'frame'; data: string; width: number; height: number }
  /** After a tap or click: whether the page now has a text field focused, for a phone to open its keyboard. */
  | { t: 'editable'; value: boolean }
  /** The watched tab started or finished loading its page. */
  | { t: 'loading'; value: boolean }
  /** The text selected in the watched page, after a `copy`; empty when nothing is selected. */
  | { t: 'clipboard'; text: string }
  | { t: 'error'; code: string; message: string }

/**
 * A site followed in a browser profile (card #215): Sillage visits it on a schedule, which keeps
 * sliding sessions alive, and checks it is still signed in. One account per site and profile.
 */
export type BrowserSiteStatus = 'unknown' | 'signed_in' | 'signed_out' | 'challenge' | 'error'

export interface BrowserProfileSiteDto {
  id: string
  profileId: string
  /** Host followed, without `www.`: its cookies and its subdomains' count. */
  domain: string
  /** Page visited: the site's home unless changed. */
  url: string
  /** Cookie whose presence means signed in; null until one is detected or chosen. */
  sessionCookie: string | null
  /** Chosen by a person; otherwise detected at the visits. */
  sessionCookieChosen: boolean
  /** Hours between automatic visits; 0 for checks on demand only. */
  intervalHours: number
  status: BrowserSiteStatus
  /** Why, in English as the daemon wrote it: an error, the page a check stopped on. */
  statusDetail: string | null
  /** When the session cookie expires, as of the last visit; null when unknown or session-only. */
  expiresAt: number | null
  /** The session cookie has no expiry: it lasts while the profile keeps it, renewed by visits. */
  sessionOnly: boolean
  lastRefreshAt: number | null
  /** Last visit that found the session alive. */
  lastSignedInAt: number | null
  /** A visit is under way. */
  refreshing: boolean
}

export interface BrowserProfileSiteListDto {
  sites: BrowserProfileSiteDto[]
  /**
   * Hosts whose cookies look like a sign-in and that are not followed (nor stopped by a person), for
   * a one-click follow. Common sites are followed by themselves once signed in, so never listed.
   * Empty while the profile's browser is closed. `url`: where the site answers (scheme, port).
   */
  detected: Array<{ domain: string; url: string }>
}

/** A cookie of a followed site, for choosing the one that means signed in. Never its value. */
export interface BrowserSiteCookieDto {
  name: string
  domain: string
  /** Null for a session cookie. */
  expiresAt: number | null
  httpOnly: boolean
}

/** Visit frequencies offered, in hours; 0 visits only on demand. */
export const BROWSER_SITE_INTERVALS = [0, 6, 12, 24, 72, 168] as const
export const BROWSER_SITE_DEFAULT_INTERVAL = 24

export const addBrowserProfileSiteBodySchema = z.object({
  /** A host (`github.com`) or a page of the site, which then becomes the page visited. */
  url: z.string().trim().min(1).max(2048),
})

export const updateBrowserProfileSiteBodySchema = z.object({
  url: z.string().trim().min(1).max(2048).optional(),
  /** Null returns to automatic detection. */
  sessionCookie: z.string().trim().min(1).max(200).nullable().optional(),
  intervalHours: z.number().int().refine((hours) => (BROWSER_SITE_INTERVALS as readonly number[]).includes(hours), 'Unknown frequency').optional(),
})
export type UpdateBrowserProfileSiteBody = z.infer<typeof updateBrowserProfileSiteBodySchema>

/**
 * A suggestion of the address bar while typing in a profile's browser: a followed site, or a page
 * opened before in the profile (`history`).
 */
export interface BrowserSuggestionDto {
  url: string
  title: string
  /** Lowercase host, for the site's icon and inline completion. */
  host: string
  kind: 'site' | 'history'
}

export interface BrowserSuggestionListDto {
  suggestions: BrowserSuggestionDto[]
}

/**
 * Cookies as the Cookie-Editor and EditThisCookie extensions export them, the format people
 * already have: import accepts it (and Playwright's `storageState`), export writes it.
 */
export const browserCookieExportSchema = z.object({
  name: z.string().min(1).max(4096),
  value: z.string().max(16_384),
  domain: z.string().min(1).max(255),
  path: z.string().max(4096).default('/'),
  /** Seconds since the epoch; absent for a session cookie. */
  expirationDate: z.number().optional(),
  /** Playwright's name for the same, -1 for a session cookie. */
  expires: z.number().optional(),
  hostOnly: z.boolean().optional(),
  httpOnly: z.boolean().default(false),
  secure: z.boolean().default(false),
  session: z.boolean().optional(),
  sameSite: z.string().nullable().optional(),
}).passthrough()
export type BrowserCookieExport = z.infer<typeof browserCookieExportSchema>

export const BROWSER_COOKIE_IMPORT_MAX = 5000

export const importBrowserCookiesBodySchema = z.object({
  cookies: z.array(browserCookieExportSchema).min(1).max(BROWSER_COOKIE_IMPORT_MAX),
})

export interface BrowserCookieImportResultDto {
  imported: number
  /** Rejected by the browser: expired, or an invalid domain or attribute. */
  skipped: number
  /** Sites followed by themselves after the import, now signed in. */
  followed: string[]
}
