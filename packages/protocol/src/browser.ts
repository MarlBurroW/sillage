import { z } from 'zod'

/**
 * Agent browsers (card #112): one headless Chromium per conversation, owned by the daemon. The
 * agent drives it through Playwright MCP connected to a daemon CDP proxy; people watch it live and
 * take over through the daemon's own CDP connection. Optional, behind the `browser` tool family.
 * Browser profiles (card #215) add persistent browsers people sign in to, watched the same way.
 */

/**
 * Pinned like the CLIs: the MCP server's tool names and flags are what agents and Sillage rely on.
 * It also decides which Chromium is downloaded, whose libraries the Docker image has to have:
 * `pnpm test:docker-browsers` opens one there.
 */
export const PLAYWRIGHT_MCP_PACKAGE = '@playwright/mcp'
export const PLAYWRIGHT_MCP_VERSION = '0.0.86'

/**
 * MCP server name the browser tools arrive under. Distinct from a user's own `browser` or
 * `playwright` server, and recognizable in tool names (`mcp__sillage-browser__browser_click`).
 */
export const BROWSER_MCP_SERVER_NAME = 'sillage-browser'

/** Where the browser engine came from, so the settings screen can explain what runs. */
export type BrowserEngineSource = 'config' | 'system' | 'playwright-cache' | 'sillage'

/**
 * Why a browser did not open (card #253), as the live view, notifications and settings name it: the
 * interface words each one in its language. Agents and the log get the server's English message.
 */
export type BrowserLaunchCode =
  | 'too_many_browsers'
  | 'no_engine'
  | 'engine_outdated'
  | 'engine_exited'
  | 'start_timeout'
  | 'profile_busy'
  | 'data_unwritable'
  | 'no_sandbox'
  | 'missing_libraries'
  | 'shutting_down'

/**
 * What refuses Chromium its sandbox on this server, hence what allows it (card #254): an option of
 * its container, in Docker's or the Helm chart's words, or a profile for Ubuntu's AppArmor, which
 * lets only the programs it knows create user namespaces.
 */
export type BrowserSandboxSetup = 'docker' | 'helm' | 'apparmor'

export interface BrowserStatusDto {
  /** The browser tools need both: the MCP server agents call, and an engine to drive. */
  mcp: { installed: boolean; version: string | null }
  engine: {
    path: string
    source: BrowserEngineSource
    /** Its full version; null when it does not say. */
    version: string | null
    /** The Chromium milestone an installation would bring over it; null when it would bring nothing. */
    update: number | null
    /**
     * Why it could not start on this machine the last time it was tried. `allowWith`, for
     * `no_sandbox`: what to change here, null when Sillage cannot tell.
     */
    problem: { code: BrowserLaunchCode; message: string; allowWith: BrowserSandboxSetup | null } | null
  } | null
  /** Ready to hand to sessions: both parts present. */
  ready: boolean
  installing: boolean
  /** Last install step, shown while `installing`. */
  progress: string | null
  /** Last install failure, cleared by the next attempt. */
  error: string | null
}

/** `update` replaces an engine older than the browser tools were made for, which a plain installation leaves alone. */
export const installBrowserBodySchema = z.object({ update: z.boolean().default(false) })
export type InstallBrowserBody = z.input<typeof installBrowserBodySchema>

/**
 * Search engines an account can choose for what it types in a browser's address bar (card #234):
 * the address bar sent everything to Google through profiles' default home page, and people may
 * not want Google. The chosen one also gives new profiles their default home page.
 */
export const SEARCH_ENGINES = {
  google: { name: 'Google', home: 'https://www.google.com/', search: 'https://www.google.com/search?q=' },
  duckduckgo: { name: 'DuckDuckGo', home: 'https://duckduckgo.com/', search: 'https://duckduckgo.com/?q=' },
  bing: { name: 'Bing', home: 'https://www.bing.com/', search: 'https://www.bing.com/search?q=' },
  qwant: { name: 'Qwant', home: 'https://www.qwant.com/', search: 'https://www.qwant.com/?q=' },
  ecosia: { name: 'Ecosia', home: 'https://www.ecosia.org/', search: 'https://www.ecosia.org/search?q=' },
  startpage: { name: 'Startpage', home: 'https://www.startpage.com/', search: 'https://www.startpage.com/do/search?q=' },
  brave: { name: 'Brave Search', home: 'https://search.brave.com/', search: 'https://search.brave.com/search?q=' },
  kagi: { name: 'Kagi', home: 'https://kagi.com/', search: 'https://kagi.com/search?q=' },
} as const
export type SearchEngine = keyof typeof SEARCH_ENGINES
export const searchEngineSchema = z.enum(Object.keys(SEARCH_ENGINES) as [SearchEngine, ...SearchEngine[]])
/** Google, as profiles' home page was before the choice existed. */
export const DEFAULT_SEARCH_ENGINE: SearchEngine = 'google'

export function engineSearchUrl(engine: SearchEngine, query: string): string {
  return `${SEARCH_ENGINES[engine].search}${encodeURIComponent(query)}`
}

/** Schemes typed without `//`: `about:blank`, `data:…`. A bare `host:port` is not one of them. */
const OPAQUE_SCHEME = /^(about|data|javascript|view-source|chrome|blob|mailto|file):/i
/** Hosts of a machine or its network, served over plain HTTP far more often than not. */
const LOCAL_HOST = /^(localhost|[^/:]+\.localhost|127(?:\.\d{1,3}){3}|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|0\.0\.0\.0|\[::1?\])(?::\d+)?(?:[/?#]|$)/i

/**
 * A typed address with its scheme, as a browser's address bar completes it: `https://` by
 * default, `http://` for local hosts. `localhost:3000` once read as the scheme `localhost:` and
 * went nowhere (audit of card #234, n°3).
 */
export function addressWithScheme(address: string): string {
  const value = address.trim()
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) || OPAQUE_SCHEME.test(value)) return value
  return `${LOCAL_HOST.test(value) ? 'http' : 'https'}://${value}`
}

/** Whether typed text is an address rather than a search: a scheme, a dotted host or a local one, no spaces. */
export function looksLikeAddress(text: string): boolean {
  const value = text.trim()
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) || OPAQUE_SCHEME.test(value)) return true
  return !/\s/.test(value) && (LOCAL_HOST.test(value) || /^[^/?#]+\.[^/?#]+/.test(value))
}

/**
 * Why a session's agent would not get the `sillage-browser` tools if its CLI started now (card
 * #234). `family_off`: the browser family is off for its project or the instance. `strict_mcp`:
 * Claude's strict MCP option keeps undeclared servers out. `installing`: the MCP server is being
 * installed, which Sillage starts by itself. `install_failed`: that installation failed. `no_engine`:
 * no Chromium-family browser on the host; downloading one (about 170 MB) is an administrator's call.
 */
export type BrowserToolsReason = 'family_off' | 'strict_mcp' | 'installing' | 'install_failed' | 'no_engine'

/**
 * Whether a conversation's agent can act in the browser its panel shows (card #234). The panel
 * offered a browser to people whose agent had no tools to reach it, and nothing said so.
 */
export interface BrowserAgentAccessDto {
  /** A CLI starting now would get the tools. */
  available: boolean
  reason: BrowserToolsReason | null
  /** The failed installation's message, with `install_failed`. */
  error: string | null
  /** A CLI process runs for the conversation now. */
  warm: boolean
  /** For a warm session, whether its CLI got the tools; null when no CLI runs. */
  given: boolean | null
  /** The caller may download the engine or retry the installation: an administrator. */
  canInstall: boolean
  /** The caller may hand the tools to the running session: who can write to the conversation. */
  canApply: boolean
}

export interface BrowserTabDto {
  targetId: string
  url: string
  title: string
  /**
   * In a profile's shared browser, the conversation the tab belongs to (card #234): its agent sees
   * it and its panel shows it; null for the profile's own tabs, opened from its screen. Absent in a
   * conversation's own browser, where every tab is the conversation's.
   */
  conversationId?: string | null
  conversationTitle?: string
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
  /** The tab the agent of this view's conversation acted in last, which the view follows by default. */
  activeTargetId: string | null
  /** The tabs this view shows: a conversation's own, or all of them on a profile's screen and in lists. */
  tabs: BrowserTabDto[]
  /** This view's agent is connected: the conversation's, or any agent on a profile's screen. */
  agentConnected: boolean
  /** Conversations whose agent is connected: several share a profile's browser. */
  agentConversationIds: string[]
  viewers: number
  /**
   * Who has the hand in this view's conversation (card #234): `mine` when this viewer took it,
   * `other` when another viewer did, null when the agent may act. While a person has it, the agent's
   * actions are refused and the view stays on the tab they drive.
   */
  control: 'mine' | 'other' | null
  /** The agent sent commands within the last moments: it is at work in this browser. */
  agentActive: boolean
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
  /** With the sites each is signed in to, followed or seen, so the panel says what choosing one brings. */
  profiles: Array<{ id: string; name: string; projectId: string | null; sites: string[] }>
}

/**
 * Sites a conversation's own browser looks signed in to (card #234): a person who signed in there
 * keeps them in a profile from the panel, rather than losing them when the browser closes.
 */
export interface BrowserSigninsDto {
  sites: Array<{ domain: string; url: string }>
}

/** Copies the sign-ins of these sites into a profile, and moves the conversation's browser there. */
export const keepBrowserSigninsBodySchema = z.object({
  profileId: z.string().min(1),
  domains: z.array(z.string().trim().min(1).max(253)).min(1).max(50),
})
export type KeepBrowserSigninsBody = z.infer<typeof keepBrowserSigninsBodySchema>

/** The person's answer to an agent's request to sign in (card #234). */
export const resolveBrowserSigninBodySchema = z.object({ outcome: z.enum(['done', 'dismissed']) })

export interface KeepBrowserSigninsDto {
  profileId: string
  /** Cookies copied. */
  imported: number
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
  /** Absent: the creating account's search engine's home page. */
  homeUrl: homeUrlSchema.optional(),
})
export type CreateBrowserProfileBody = z.infer<typeof createBrowserProfileBodySchema>

export const updateBrowserProfileBodySchema = z.object({
  name: z.string().trim().min(1).max(BROWSER_PROFILE_NAME_MAX).optional(),
  description: z.string().trim().max(BROWSER_PROFILE_DESCRIPTION_MAX).optional(),
  homeUrl: homeUrlSchema.optional(),
})
export type UpdateBrowserProfileBody = z.infer<typeof updateBrowserProfileBodySchema>

const modifiers = z.number().int().min(0).max(15).default(0)

/** The tab the viewer saw when acting. Older clients omit it. */
const watching = z.string().min(1).nullable().optional()

/** Viewer → daemon, over `/api/conversations/:id/browser/live`. Coordinates are CSS pixels of the page. */
export const browserClientMessageSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('watch'), targetId: z.string().min(1).nullable() }),
  z.object({
    t: z.literal('mouse'),
    watching,
    type: z.enum(['mousePressed', 'mouseReleased', 'mouseMoved']),
    x: z.number(),
    y: z.number(),
    button: z.enum(['none', 'left', 'middle', 'right']).default('left'),
    clickCount: z.number().int().min(0).max(3).default(1),
    modifiers,
  }),
  z.object({ watching, t: z.literal('wheel'), x: z.number(), y: z.number(), deltaX: z.number(), deltaY: z.number(), modifiers }),
  z.object({
    t: z.literal('key'),
    watching,
    type: z.enum(['keyDown', 'keyUp']),
    key: z.string().max(32),
    code: z.string().max(32),
    /** Printable keys carry their text, so keyDown also inserts the character. */
    text: z.string().max(8).optional(),
    keyCode: z.number().int().min(0).max(255).optional(),
    modifiers,
  }),
  /** Pasted or composed text (IME, phone keyboards), inserted at the caret. */
  z.object({ watching, t: z.literal('text'), text: z.string().max(10_000) }),
  z.object({ watching, t: z.literal('navigate'), url: z.string().min(1).max(4096) }),
  z.object({ watching, t: z.literal('history'), action: z.enum(['back', 'forward', 'reload', 'stop']) }),
  /** Opens a tab and shows it: on the page given, else a profile's home page, else blank. */
  z.object({ t: z.literal('newTab'), url: z.string().min(1).max(4096).optional() }),
  /** Loads a profile's home page in the watched tab. */
  z.object({ watching, t: z.literal('home') }),
  /**
   * Starts the browser being watched when it is not running: from a conversation's panel, the one
   * its agent works in, for a person preparing a page for it (signing in, opening a form).
   */
  z.object({ t: z.literal('open') }),
  /**
   * Asks for the text selected in the watched page, answered by a `clipboard` message: the page
   * runs in a browser on the server, whose clipboard is not the viewer's.
   */
  z.object({ watching, t: z.literal('copy') }),
  /**
   * Closes a tab, such as a sign-in popup ("Continue with Google") left open after a failed or
   * abandoned login; the view falls back to another tab. The last tab is kept.
   */
  z.object({ t: z.literal('closeTab'), targetId: z.string().min(1) }),
  /**
   * Takes the hand in the conversation's browser, or gives it back (card #234). Acting on the page
   * takes it too. While a person has it, the agent's actions are refused with a message it reads.
   */
  z.object({ t: z.literal('control'), take: z.boolean() }),
  /**
   * Lays the watched page out at the viewer's size while they drive it from a narrow screen (a
   * phone), instead of a 1280-pixel page shrunk to illegible; null returns it to its own size.
   * CSS pixels, and the screen's pixel ratio for sharp frames.
   */
  z.object({
    t: z.literal('viewport'),
    watching,
    size: z.object({ width: z.number().int().min(200).max(2000), height: z.number().int().min(200).max(2000), scale: z.number().min(1).max(3) }).nullable(),
  }),
])
export type BrowserClientMessage = z.infer<typeof browserClientMessageSchema>

/** Daemon → viewer. */
export type BrowserServerMessage =
  /** With no browser, `starting` says that one is on its way. */
  | { t: 'state'; browser: BrowserDto | null; watching: string | null; starting?: boolean }
  /** JPEG frame (base64) with the page size it was drawn at, for mapping pointer coordinates. */
  | { t: 'frame'; targetId: string; data: string; width: number; height: number }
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
