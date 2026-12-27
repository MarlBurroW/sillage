import type { ChildProcess } from 'node:child_process'
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { eq } from 'drizzle-orm'
import { browserProfiles, conversationBrowserProfiles, conversations, type Db } from '@sillage/db'
import {
  addressWithScheme,
  BROWSER_MCP_SERVER_NAME,
  type BrowserClientMessage,
  type BrowserDto,
  type BrowserServerMessage,
  type BrowserTabDto,
  type McpServer,
} from '@sillage/protocol'
import { loopbackAuthority } from '../http/loopback.js'
import type { Config } from '../config.js'
import { processOrigins } from '../services/origins.js'
import { AgentTabFilter } from './agent-filter.js'
import { CdpClosed, CdpConnection, CdpTimeout } from './cdp.js'
import { BrowserLaunchError, describeExit, directoriesInUse, lastWords, launchFailure, preparationFailure, reclaimProfile, shuttingDown, startChromium, stopChromium, within, type Chromium } from './chromium.js'
import { BrowserInstall, TRIAL_PREFIX } from './engine.js'
import { FaviconStore } from './favicons.js'
import { BrowserHistory } from './history.js'
import { profileReachable } from './profile-agents.js'
import { BrowserSiteKeeper, signedInHosts } from './sites.js'
import type { Notifications } from '../notifications/dispatcher.js'
import { subsystemLogger, type Logger } from '../logging/logger.js'

/** Each browser costs a few hundred MB; past this, one nobody uses any more makes room, or the new one is refused with an explanation. */
const MAX_BROWSERS = 6
/** Closed after this long with neither the agent connected nor anyone watching. */
const IDLE_MS = 10 * 60_000
/** Longest wait for a browser's answer to the minute's health check, and how many it may miss in a row. */
const HEALTH_MS = 10_000
const MAX_SILENCES = 3
/** Longest wait for browsers to close as the daemon stops, which has 12 s for everything. */
const SHUTDOWN_MS = 7000
/** Longest wait for a running browser to take an agent's connection. */
const AGENT_CONNECT_MS = 10_000
/** Path prefix of the agent's CDP proxy; authenticated by its token, not a session cookie. */
export const BROWSER_CDP_PREFIX = '/api/browser-cdp/'

/** Screenshots, snapshots and downloads of agents' browsers: one folder per conversation, which leaves with it. */
export function browserOutputRoot(dataDir: string): string {
  return join(dataDir, 'browser', 'output')
}

/** A typed address the page could not load, with Chromium's reason (`net::ERR_CONNECTION_REFUSED`). */
export class BrowserNavigationError extends Error {}

/** A view's action refused, with a code the interface words. */
export class BrowserViewRefusal extends Error {
  constructor(readonly code: 'tab_of_conversation', message: string) {
    super(message)
  }
}

/** Whose browser: a conversation's throwaway one, or a profile's persistent one. */
export type BrowserOwner = { kind: 'conversation'; conversationId: string } | { kind: 'profile'; profileId: string }

/** Address a site visit's tab opens on, so its first event already says it is the daemon's. */
const VISIT_MARK = 'about:blank#sillage-visit-'
/** A page that never fires its load event is read anyway after this long. */
const VISIT_LOAD_MS = 25_000
/** Time given to a bot check to clear by itself before the visit reports it. */
const CHALLENGE_WAIT_MS = 15_000

/**
 * The visited page: where it ended up, and whether a bot check stands in front of it. Titles and
 * elements of the usual ones (Cloudflare's interstitial, Reddit's, DataDome, PerimeterX); a site
 * that merely embeds a Turnstile box in its own form is not one.
 */
const PAGE_STATE = `(() => ({
  url: location.href,
  title: document.title,
  challenge: /just a moment|un instant|attention required|verify you are human|checking your browser|prove your humanity|are you a robot/i.test(document.title)
    || !!document.querySelector('#challenge-form, #challenge-stage, #challenge-running, #cf-challenge-running, iframe[src*="captcha-delivery.com"], #px-captcha'),
}))()`

/** What a site visit found: where the page ended up, or why it could not load. */
export type SiteVisit = { finalUrl: string; title: string; challenge: boolean; error?: undefined } | { error: string }

/** A cookie as the site checks need it: never its value. */
export interface BrowserCookie {
  name: string
  domain: string
  /** Seconds since the epoch; meaningless when `session`. */
  expires: number
  session: boolean
  httpOnly: boolean
  /** Scheme and port of the page that set it (Chromium's `sourceScheme`, `sourcePort`): where its site answers. */
  sourceScheme?: string
  sourcePort?: number
}

async function readCookies(browser: RunningBrowser, timeoutMs?: number): Promise<BrowserCookie[]> {
  const { cookies } = await browser.cdp.send<{ cookies: BrowserCookie[] }>('Storage.getCookies', {}, null, timeoutMs)
  return cookies.map(({ name, domain, expires, session, httpOnly, sourceScheme, sourcePort }) => ({ name, domain, expires, session, httpOnly, sourceScheme, sourcePort }))
}

/** Resolves on the next event of a method in a session, or after a timeout. */
function nextEvent(cdp: CdpConnection, method: string, sessionId: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    const listener = (name: string, _params: unknown, session: string | null) => {
      if (name === method && session === sessionId) done()
    }
    const timer = setTimeout(() => done(), timeoutMs)
    function done() {
      clearTimeout(timer)
      cdp.off('event', listener)
      resolve()
    }
    cdp.on('event', listener)
  })
}

/** Conversation ids are UUIDs: the prefix cannot collide with one. */
function keyOf(owner: BrowserOwner): string {
  return owner.kind === 'conversation' ? owner.conversationId : `profile:${owner.profileId}`
}

/**
 * Flags that keep a headless browser from announcing itself, so sites that refuse automated logins
 * (x.com refuses `HeadlessChrome` outright) treat it like a desktop Chrome. Each one removes a tell
 * measured on bot.sannysoft.com (card #215 probe): the user agent, the `navigator.webdriver` flag,
 * the 800x600 screen, and on Linux a missing WebGL, rendered by Mesa's llvmpipe where there is no
 * GPU. With them, a profile signed in headed stayed signed in headless. Conversation browsers get
 * them too: people sign in there as well, to prepare a page for the agent (card #216).
 */
function profileArgs(userAgent: string): string[] {
  return [
    '--disable-blink-features=AutomationControlled',
    `--user-agent=${userAgent}`,
    '--screen-info={1920x1080}',
    ...(process.platform === 'linux' ? ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist'] : []),
  ]
}

/** Scope of a profile's own screen, where a person signs in: it sees every tab of the browser. */
const PROFILE_SCREEN = ''
/** Longest wait for a person's click or key to be acknowledged by the page. */
const INPUT_MS = 5000
/** Longest wait for one DevTools step of a screencast change, before the next view change goes on. */
const CAST_STEP_MS = 4000
/** How long after its last command an agent is shown at work. */
const AGENT_ACTIVE_MS = 3000
/** Ids of the daemon's own commands on an agent's connection, above the tab filter's, whose replies it drops. */
const AGENT_LINK_IDS = 2_000_000_000

/**
 * An agent's commands that change a page or its tabs, refused while a person has the hand (card
 * #234). Reads (snapshots, screenshots, evaluations) go through: the agent can still look.
 */
const PERSON_HOLDS = new Set([
  'Input.dispatchMouseEvent', 'Input.dispatchKeyEvent', 'Input.insertText', 'Input.dispatchTouchEvent', 'Input.dispatchDragEvent',
  'Input.imeSetComposition', 'Input.emulateTouchFromMouseEvent', 'Page.navigate', 'Page.reload', 'Page.navigateToHistoryEntry',
  'Page.close', 'Page.bringToFront', 'Target.createTarget', 'Target.closeTarget', 'Target.activateTarget',
])

/** A view's commands that load a page in the tab it watches. */
const LOADS: ReadonlySet<BrowserClientMessage['t']> = new Set(['navigate', 'home', 'history'])

/** Told to whoever watches a page that crashed, until it draws again. */
const PAGE_CRASHED: BrowserServerMessage = { t: 'error', code: 'page_crashed', message: 'This page crashed. Reload it, or open another one.' }

/** What the agent reads, through Playwright's error, when a person has the hand. */
const PERSON_HAS_CONTROL = 'The user has taken the hand in this browser, from Sillage, to do something themselves: this action was not run. Do not retry at once: wait until they hand it back (their next message does), or ask them what they are doing. You can still read the page.'

interface Viewer {
  send: (message: BrowserServerMessage) => void
  /** Set when watching through a conversation, whose browser may change under it. */
  conversationId?: string
  /** Drops the view so it reconnects to the conversation's current browser. */
  reset?: () => void
  /** How it waits for its browser when none runs: at first, and again after a close. */
  waiting?: WaitingView
  /** What it sees of a shared browser: its conversation's part, or all of it on the profile's screen. */
  scope: string
  /** The tab it shows, as last sent: a change sends it the new state and the page as it is. */
  watching: string | null
}

/**
 * A conversation's part of a browser, or the profile screen's (card #234): which tab its views
 * show, the one its agent works in, and whether a person has the hand there. Several conversations
 * share a profile's browser; each panel used to show, and switch, the same tab for all.
 */
interface ViewScope {
  /** A person's pick among the scope's tabs; null follows the agent. */
  pinned: string | null
  /** The tab the scope's agent acted in last, or the one that opened or navigated last there. */
  active: string | null
  /** The viewer driving it: the agent's page actions are refused until they hand back. */
  control: Viewer | null
}

/** A tab screencast to whoever watches it, one cast per tab. */
interface Cast {
  sessionId: string
  loading: boolean
  /** A delayed screenshot must not replace a more recent live frame. */
  revision: number
  /** Size a viewer driving it from a narrow view asked it to be laid out at. */
  viewport: { width: number; height: number; scale: number } | null
}

/** An agent's live connection, which a tab can join without it reconnecting. */
interface AgentLink {
  conversationId: string
  /** Announces a tab of its conversation to the agent: Playwright MCP adds it to its list. */
  adopt: (targetId: string) => void
}

/** A view waiting for a browser of its key to run: joined as soon as one has started, told why one did not. */
interface WaitingView {
  conversationId?: string
  reset?: () => void
  attach: (browser: RunningBrowser) => void
  failed: (err: unknown) => void
}

/** The agent end of a CDP proxy connection: Playwright MCP's socket. */
export interface AgentClient {
  send: (text: string) => void
  close: (code: number, reason: string) => void
}

interface RunningBrowser {
  owner: BrowserOwner
  key: string
  process: ChildProcess
  /** The end of the process's error output, for the log when it stops by itself. */
  output: () => string
  profile: string
  /** `ws://127.0.0.1:<port>/devtools/browser/<id>`, the endpoint agents are proxied to. */
  endpoint: string
  cdp: CdpConnection
  startedAt: number
  tabs: Map<string, BrowserTabDto>
  /** Tab that opened each popup, to return to it once the popup closes. */
  openers: Map<string, string>
  /** Background tabs of the daemon's own site visits: listed nowhere, followed by no view. */
  internal: Set<string>
  /** Tabs whose page crashed, until one loads there again. */
  crashed: Set<string>
  /**
   * In a profile's shared browser, the conversation each tab belongs to (card #234): its agent sees
   * it and its panel shows it, whoever opened it. Tabs opened from the profile's screen belong to
   * none. In a conversation's own browser every tab is the conversation's.
   */
  owners: Map<string, string>
  agents: number
  /** Tab filters of the agents in a profile's browser: what their tabs are, kept out of its history. */
  filters: Set<AgentTabFilter>
  /** Connected agents, which a tab of their conversation can join live. */
  links: Set<AgentLink>
  /**
   * Last address the navigation events gave per tab, recorded in the history unless the tab is an
   * agent's. Kept apart from `tabs`, which the title poll also updates: a navigation event the poll
   * got ahead of must still be recorded.
   */
  recorded: Map<string, string>
  /** Agent connections per conversation: several sessions share a profile's browser. */
  agentConversations: Map<string, number>
  /** When each conversation's agent last sent a command here, to show it at work. */
  agentSeen: Map<string, number>
  viewers: Set<Viewer>
  /** Per conversation, and the profile's screen: what its views show and who has the hand. */
  scopes: Map<string, ViewScope>
  /** Screencasts, per tab watched. */
  casts: Map<string, Cast>
  /** One switch at a time per tab. A stalled page must not block other tabs or conversations. */
  castQueues: Map<string, Promise<void>>
  /**
   * While auto-attach is being turned on at launch: the pages it attaches then (already open, so
   * not held) are told apart from the daemon's own later attaches, which register nothing.
   */
  attachingExisting: boolean
  /** Health checks it has not answered in a row. */
  silences: number
  /** When a person, an agent or Sillage last used it: never a page acting by itself. */
  lastActivity: number
}

/**
 * Whether the focused element takes typed text, for a phone to open its keyboard. A frame counts
 * as not: tapping a captcha inside one should not raise the keyboard (the view has a button).
 */
const EDITABLE_FOCUS = `(() => {
  const element = document.activeElement
  if (!element) return false
  if (element.isContentEditable || element.tagName === 'TEXTAREA') return true
  if (element.tagName !== 'INPUT') return false
  return !['button', 'checkbox', 'radio', 'submit', 'reset', 'file', 'image', 'range', 'color', 'hidden'].includes(element.type)
})()`

/**
 * Passkey requests (WebAuthn) have nowhere to go in a browser on a server: the key is on the
 * person's own devices and there is no system dialog, so a page asking for one waited forever and
 * stayed blocked (Google's sign-in, 6 Dec 2026). Each page refuses them at once, as a person
 * declining would (NotAllowedError), so sites offer their other ways and none can register a
 * passkey nobody could use; autofill requests (`mediation: 'conditional'`) stay pending as usual.
 *
 * A script rather than DevTools' virtual authenticators, which any session detaching from the page
 * removes (the view's, a visit's, an agent's), leaving the next request blocked again (probed on
 * Chromium 159). The patched methods still read as native, as the rest of the disguise does.
 */
const REFUSE_PASSKEYS = `(() => {
  const shown = new WeakMap()
  const masked = new Proxy(Function.prototype.toString, {
    apply: (target, self, args) => (shown.has(self) ? shown.get(self) : Reflect.apply(target, self, args)),
  })
  shown.set(masked, 'function toString() { [native code] }')
  Function.prototype.toString = masked
  const proto = CredentialsContainer.prototype
  for (const name of ['get', 'create']) {
    const refusing = new Proxy(proto[name], {
      apply: (target, self, args) => {
        const options = args[0]
        if (options && options.publicKey && options.mediation !== 'conditional') {
          return Promise.reject(new DOMException('The operation either timed out or was not allowed. See: https://www.w3.org/TR/webauthn-2/#sctn-privacy-considerations-client.', 'NotAllowedError'))
        }
        return Reflect.apply(target, self, args)
      },
    })
    shown.set(refusing, 'function ' + name + '() { [native code] }')
    proto[name] = refusing
  }
})()`

/** Resolves after the page drew two frames (or 300 ms, for a page that draws none): an emulated size has then applied. */
const NEXT_FRAMES = 'new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(resolve)); setTimeout(resolve, 300) })'

/** A watched page's selection: a focused field's (not a password's), else the document's. */
const SELECTION = `(() => {
  const element = document.activeElement
  if (element && (element.tagName === 'TEXTAREA' || element.tagName === 'INPUT')) {
    if (element.type === 'password') return ''
    try {
      if (typeof element.selectionStart === 'number') return element.value.slice(element.selectionStart, element.selectionEnd)
    } catch {}
  }
  return String(window.getSelection() || '')
})()`

/** A cookie as DevTools reports it, value included: only ever for an export. */
export interface CdpCookie {
  name: string
  value: string
  domain: string
  path: string
  expires: number
  session: boolean
  httpOnly: boolean
  secure: boolean
  sameSite?: 'Strict' | 'Lax' | 'None'
}

/** A cookie to set over DevTools: a host-only one by `url`, a domain one by `domain`. */
export interface CdpCookieParam {
  name: string
  value: string
  url?: string
  domain?: string
  path?: string
  secure?: boolean
  httpOnly?: boolean
  sameSite?: 'Strict' | 'Lax' | 'None'
  expires?: number
}

/**
 * Daemon-owned browsers. One per conversation for agents (isolation: a session never sees
 * another's tabs or cookies), launched lazily when the agent's Playwright MCP first connects and
 * deleted with its profile when idle. One per browser profile (card #215), launched when someone
 * opens it, whose profile directory persists across closes so its sign-ins last.
 */
export class BrowserManager {
  readonly install: BrowserInstall
  /** Sites followed in profiles: their scheduled visits and checks. Started by `createServices`. */
  readonly sites: BrowserSiteKeeper
  /** Pages people opened in profiles, for the address bar's suggestions. */
  readonly history: BrowserHistory
  /** Site icons for tabs and lists. */
  readonly favicons: FaviconStore
  /**
   * A browser's life by key, one step after the other (card #253): its directory takes a single
   * Chromium, so a launch waits for the previous one to be gone, and a close for a launch under way.
   */
  private readonly running = new Map<string, RunningBrowser>()
  private readonly launching = new Map<string, Promise<RunningBrowser>>()
  private readonly closing = new Map<string, Promise<void>>()
  /** Launches given a place among the open browsers (`makeRoom`). */
  private readonly starting = new Set<string>()
  /** What earlier runs left, cleared before the first launch (`recover`). */
  private recovered: Promise<void> = Promise.resolve()
  /** Aborted as the daemon stops: no browser starts any more. */
  private readonly stopping = new AbortController()
  /** Live agent connections per conversation, dropped when its browser changes. */
  private readonly agentClients = new Map<string, Set<{ client: AgentClient }>>()
  /** What each conversation's agent should learn with its next message, by kind and tab (card #234). */
  private readonly notes = new Map<string, Map<string, string>>()
  /** Per browser and conversation: shows the agent idle again once its commands stop. */
  private readonly idleTimers = new Map<string, NodeJS.Timeout>()
  /** Views of a browser not running yet, joined to it as soon as it starts, whoever starts it. */
  private readonly waiting = new Map<string, Set<WaitingView>>()
  private readonly key: Buffer
  private sweeper: NodeJS.Timeout | null = null
  private titles: NodeJS.Timeout | null = null
  /**
   * Whether each session's CLI got the `sillage-browser` server, as its runner last resolved its
   * servers. Kept past a runner's end: readers check the session is still warm.
   */
  private readonly agentTools = new Map<string, boolean>()
  private readonly toolsReadyListeners = new Set<() => void>()
  /** When Sillage's own installation of the MCP server last failed: retried hourly, not each minute. */
  private autoInstallFailedAt = 0
  /** Whether some project or the instance has the family on; absent in tests, which never install it by themselves. */
  private readonly familyWanted: (() => boolean) | null
  /** Launches, closes and what the previous daemon left: their failures used to leave no trace. */
  private readonly logger: Logger

  constructor(
    private readonly db: Db,
    private readonly config: Config,
    options: {
      familyWanted?: () => boolean
      /** Where followed sites' changes are announced; absent in tests, where statuses still update. */
      notifications?: Pick<Notifications, 'dispatch' | 'resolve'>
      logger?: Logger
    } = {},
  ) {
    this.familyWanted = options.familyWanted ?? null
    this.logger = options.logger ?? subsystemLogger('browser')
    const root = join(config.paths.data, 'browser')
    this.install = new BrowserInstall(root, () => {
      for (const listener of this.toolsReadyListeners) listener()
    })
    this.sites = new BrowserSiteKeeper(db, this, options.notifications ?? null, this.logger)
    this.history = new BrowserHistory(db)
    this.favicons = new FaviconStore(join(root, 'favicons'))
    this.key = loadKey(join(root, 'key'))
  }

  /**
   * The idle sweep (idle browsers closed, silent ones given up on, deleted profiles cleared), the
   * titles of watched browsers' tabs, and the followed sites' scheduled visits. Browsers open on
   * demand without it; `shutdown` stops all three.
   */
  startUpkeep(): void {
    if (this.sweeper) return
    this.sweeper = setInterval(() => this.sweep(), 60_000)
    this.sweeper.unref()
    // Watched browsers get their titles refreshed for the tab list.
    this.titles = setInterval(() => {
      for (const browser of this.running.values()) {
        if (browser.viewers.size > 0) this.refreshTabs(browser).then((changed) => { if (changed) this.broadcastState(browser) }).catch(ignore)
      }
    }, 2000)
    this.titles.unref()
    // Followed sites of browser profiles: scheduled visits, and a notification when one signs out.
    this.sites.start()
  }

  private get root(): string {
    return join(this.config.paths.data, 'browser')
  }

  /** A profile's Chromium user data directory; owner-only, it holds sign-in cookies. */
  profileDir(profileId: string): string {
    return join(this.root, 'persistent', profileId)
  }

  /**
   * Token in the agent's CDP URL. Derived from a key on disk rather than random per launch, so a
   * CLI's MCP server keeps working when the daemon restarts underneath it.
   */
  tokenFor(conversationId: string): string {
    return createHmac('sha256', this.key).update(conversationId).digest('hex')
  }

  verify(conversationId: string, token: string): boolean {
    const expected = Buffer.from(this.tokenFor(conversationId))
    const given = Buffer.from(token)
    return expected.length === given.length && timingSafeEqual(expected, given)
  }

  /** The MCP server handed to a session whose `browser` family is on; null when not installed. */
  mcpServerFor(conversationId: string): McpServer | null {
    const entry = this.install.mcpEntry()
    if (!entry || !this.install.engine()) return null
    const endpoint = `ws://${loopbackAuthority(this.config)}${BROWSER_CDP_PREFIX}${conversationId}?token=${this.tokenFor(conversationId)}`
    return {
      id: 'builtin:browser',
      name: BROWSER_MCP_SERVER_NAME,
      enabled: true,
      projectId: null,
      transport: {
        type: 'stdio',
        command: process.execPath,
        // Screenshots and traces go to the session's temporary folder rather than the repository.
        args: [entry, '--cdp-endpoint', endpoint, '--output-dir', join(browserOutputRoot(this.config.paths.data), conversationId)],
        env: {},
      },
      createdAt: 0,
      updatedAt: 0,
    }
  }

  /**
   * Whether the tools can go to sessions now, as far as the host goes: the family and the
   * session's own options are the caller's (`browserToolsAvailability`). A missing MCP server is
   * installed on the spot, so its absence reads as an installation under way.
   */
  toolsAvailability(): { available: true } | { available: false; reason: 'installing' | 'install_failed' | 'no_engine'; error: string | null } {
    if (this.install.busy) return { available: false, reason: 'installing', error: null }
    if (!this.install.engine()) return { available: false, reason: 'no_engine', error: null }
    if (this.install.mcpEntry()) return { available: true }
    if (this.ensureTools()) return { available: false, reason: 'installing', error: null }
    return { available: false, reason: 'install_failed', error: this.install.lastError }
  }

  /**
   * Installs the MCP server when it is missing, without asking: the family is useless without it
   * and it is a small package, while the panel and profiles work on the engine alone, which hid its
   * absence (card #234). Never the engine, an administrator's download. A failure waits an hour
   * before the next automatic attempt, its message shown meanwhile. Returns whether an
   * installation runs.
   */
  ensureTools(): boolean {
    if (this.install.mcpEntry()) return false
    if (this.install.busy) return true
    if (this.install.lastError && Date.now() - this.autoInstallFailedAt < 60 * 60_000) return false
    this.install.install('none').catch(() => { this.autoInstallFailedAt = Date.now() })
    return true
  }

  /** Called each time a runner resolves its servers: what its CLI got. */
  recordAgentTools(conversationId: string, given: boolean): void {
    this.agentTools.set(conversationId, given)
  }

  agentToolsGiven(conversationId: string): boolean | undefined {
    return this.agentTools.get(conversationId)
  }

  /** Runs after each installation that leaves the tools ready, to hand them to running sessions. */
  onToolsReady(listener: () => void): () => void {
    this.toolsReadyListeners.add(listener)
    return () => this.toolsReadyListeners.delete(listener)
  }

  /** Tab titles are reread here: Chromium reports URL changes as events, but not title changes. */
  async list(): Promise<BrowserDto[]> {
    const browsers = [...this.running.values()]
    await Promise.all(browsers.map((browser) => this.refreshTabs(browser)))
    return browsers.map((browser) => this.toDto(browser, null))
  }

  isRunning(owner: BrowserOwner): boolean {
    return this.running.has(keyOf(owner))
  }

  /** Profiles whose browser runs now: where someone may be signing in. */
  runningProfileIds(): string[] {
    return [...this.running.values()].flatMap((browser) => (browser.owner.kind === 'profile' ? [browser.owner.profileId] : []))
  }

  private async refreshTabs(browser: RunningBrowser): Promise<boolean> {
    const result = await browser.cdp.send<{ targetInfos: { targetId: string; type: string; url: string; title: string }[] }>('Target.getTargets', {}, null, 3000).catch(() => null)
    if (!result) return false
    let changed = false
    for (const info of result.targetInfos) {
      const tab = browser.tabs.get(info.targetId)
      if (info.type !== 'page' || !tab || (tab.title === info.title && tab.url === info.url)) continue
      browser.tabs.set(info.targetId, { targetId: info.targetId, url: info.url, title: info.title })
      // Only the title reaches the history here: a poll also catches the passing address of a
      // redirect, and addresses are recorded from the navigation events (`recorded`).
      if (browser.owner.kind === 'profile' && info.title !== tab.title && !this.agentTab(browser, info.targetId)) this.history.retitle(browser.owner.profileId, info.url, info.title)
      changed = true
    }
    return changed
  }

  /**
   * The browser a session's agent acts in: the profile it chose with `use_browser_profile`, as long
   * as the session may still use it (same account, or still in that project), else its own.
   */
  agentOwner(conversationId: string): BrowserOwner {
    const row = this.db
      .select({ profileId: conversationBrowserProfiles.profileId, ownerId: browserProfiles.ownerId, projectId: browserProfiles.projectId, userId: conversations.userId, conversationProjectId: conversations.projectId })
      .from(conversationBrowserProfiles)
      .innerJoin(browserProfiles, eq(browserProfiles.id, conversationBrowserProfiles.profileId))
      .innerJoin(conversations, eq(conversations.id, conversationBrowserProfiles.conversationId))
      .where(eq(conversationBrowserProfiles.conversationId, conversationId))
      .get()
    if (row && profileReachable(row, { userId: row.userId, projectId: row.conversationProjectId })) return { kind: 'profile', profileId: row.profileId }
    return { kind: 'conversation', conversationId }
  }

  /**
   * Pipes an agent's CDP connection (Playwright MCP) to its session's browser, launching it if
   * needed. Messages sent before the browser is up wait. In a profile's shared browser, the agent
   * sees only its conversation's tabs (`AgentTabFilter`), whoever opened them, and they stay open
   * when it leaves: its conversation's panel shows them. While a person has the hand in its
   * conversation, its page actions are refused with a message it reads (card #234).
   */
  attachAgent(conversationId: string, client: AgentClient): { receive: (text: string) => void; detach: () => void } {
    const owner = this.agentOwner(conversationId)
    let browser: RunningBrowser | null = null
    const filter = owner.kind === 'profile'
      ? new AgentTabFilter(
        (targetId) => browser?.owners.get(targetId) === conversationId,
        // A tab it created or one of its tabs opened: its conversation's from now on.
        (targetId) => { if (browser) this.claimTab(browser, targetId, conversationId) },
      )
      : null
    const queued: string[] = []
    /** Commands it sent while its browser starts, answered with the reason if it never does. */
    const unanswered: Array<{ id: number; sessionId?: string }> = []
    let upstream: WebSocket | null = null
    let counted = false
    let closed = false
    let ownId = AGENT_LINK_IDS
    // Its page sessions and their tabs: the tab its later commands act in.
    const sessions = new Map<string, string>()
    const link: AgentLink = {
      conversationId,
      // Attached on its own connection, as its auto-attach would: Playwright MCP adds the page and
      // keeps its current tab (probed on @playwright/mcp 0.0.86, Chromium 155). Reconnecting it
      // instead made the handed tab its current one (audit of card #234, n°8).
      adopt: (targetId) => {
        if (filter && upstream?.readyState === WebSocket.OPEN) upstream.send(JSON.stringify({ id: ownId++, method: 'Target.attachToTarget', params: { targetId, flatten: true } }))
      },
    }
    const entry = { client }
    const clients = this.agentClients.get(conversationId) ?? new Set<{ client: AgentClient }>()
    clients.add(entry)
    this.agentClients.set(conversationId, clients)

    const toBrowser = (text: string) => {
      if (upstream?.readyState === WebSocket.OPEN) upstream.send(text)
      else queued.push(text)
    }
    const toClient = (text: string) => {
      if (text.includes('"Target.attachedToTarget"')) {
        const message = parseMessage(text)
        const params = message?.params as { sessionId?: string; targetInfo?: { targetId?: string } } | undefined
        if (message?.method === 'Target.attachedToTarget' && params?.sessionId && params.targetInfo?.targetId) sessions.set(params.sessionId, params.targetInfo.targetId)
      }
      client.send(text)
    }
    const finish = () => {
      if (closed) return
      closed = true
      clients.delete(entry)
      if (clients.size === 0) this.agentClients.delete(conversationId)
      upstream?.close()
      if (!browser) return
      browser.links.delete(link)
      if (counted) {
        browser.agents = Math.max(0, browser.agents - 1)
        const left = (browser.agentConversations.get(conversationId) ?? 1) - 1
        if (left > 0) browser.agentConversations.set(conversationId, left)
        else browser.agentConversations.delete(conversationId)
      }
      browser.lastActivity = Date.now()
      if (filter) browser.filters.delete(filter)
      this.broadcastState(browser)
    }
    // Answered to the commands it waits on, the reason reaches the agent first and whole: as a
    // close reason alone, it came cut short after "Target page, context or browser has been closed"
    // (probed on @playwright/mcp 0.0.86).
    const fail = (message: string) => {
      if (closed) return
      for (const command of unanswered.splice(0)) client.send(JSON.stringify({ ...command, error: { code: -32000, message } }))
      client.close(1011, closeReason(message))
      finish()
    }

    this.ensure(owner).then((running) => {
      if (closed) return
      browser = running
      if (filter) running.filters.add(filter)
      running.links.add(link)
      const remote = new WebSocket(running.endpoint)
      upstream = remote
      const lost = () => fail(counted ? 'This browser closed. Your next call opens one again.' : 'Sillage could not reach the browser it opened. Call the tool again.')
      const timer = setTimeout(lost, AGENT_CONNECT_MS)
      remote.addEventListener('open', () => {
        clearTimeout(timer)
        if (closed) {
          remote.close()
          return
        }
        unanswered.length = 0
        counted = true
        running.agents++
        running.agentConversations.set(conversationId, (running.agentConversations.get(conversationId) ?? 0) + 1)
        running.lastActivity = Date.now()
        this.broadcastState(running)
        // The commands it sent meanwhile count as any later one: at work, and told if this ends.
        if (queued.length > 0) this.agentAt(running, conversationId)
        for (const text of queued.splice(0)) remote.send(text)
      })
      remote.addEventListener('message', (event) => {
        const text = String(event.data)
        if (!filter) {
          toClient(text)
          return
        }
        const out = filter.fromBrowser(text)
        for (const message of out.toBrowser) remote.send(message)
        for (const message of out.toClient) toClient(message)
      })
      remote.addEventListener('close', () => {
        clearTimeout(timer)
        finish()
        client.close(1000, 'browser_closed')
      })
      remote.addEventListener('error', lost)
    }).catch((err: unknown) => {
      fail(messageOf(err))
      if (owner.kind === 'profile') this.sites.unopened(owner.profileId, err)
    })

    return {
      receive: (text) => {
        if (closed) return
        if (upstream?.readyState !== WebSocket.OPEN) {
          const message = parseMessage(text)
          if (message?.id !== undefined) unanswered.push({ id: message.id, ...(message.sessionId ? { sessionId: message.sessionId } : {}) })
        }
        const command = this.agentCommand(browser, conversationId, text, sessions)
        if (command.refusal) {
          client.send(command.refusal)
          return
        }
        if (!filter) {
          toBrowser(command.text)
          return
        }
        const out = filter.fromClient(command.text)
        for (const message of out.toBrowser) toBrowser(message)
        for (const message of out.toClient) client.send(message)
      },
      detach: finish,
    }
  }

  /**
   * Reads an agent's command on its way to the browser. It shows the agent at work, and the tab it
   * acts in, which its conversation's views follow. Its new tabs open in a window of their own:
   * a tab behind another in one window draws nothing and reads as hidden to its page, so two
   * conversations could not watch two tabs at once (probed on Chromium 155). While a person has the
   * hand in its conversation, page actions are answered with a refusal instead of being run.
   */
  private agentCommand(browser: RunningBrowser | null, conversationId: string, text: string, sessions: Map<string, string>): { text: string; refusal?: string } {
    const message = parseMessage(text)
    if (!message?.method || message.id === undefined) return { text }
    if (browser) {
      const scope = this.scope(browser, conversationId)
      if (scope.control && PERSON_HOLDS.has(message.method)) {
        return { text, refusal: JSON.stringify({ id: message.id, ...(message.sessionId ? { sessionId: message.sessionId } : {}), error: { code: -32000, message: PERSON_HAS_CONTROL } }) }
      }
      this.agentAt(browser, conversationId)
      const target = message.sessionId ? sessions.get(message.sessionId) : undefined
      if (target && scope.active !== target && browser.tabs.has(target)) {
        scope.active = target
        this.refreshCasts(browser).catch(ignore)
        this.broadcastState(browser)
      }
    }
    if (message.method === 'Target.createTarget' && !message.sessionId) {
      return { text: JSON.stringify({ ...message, params: { ...message.params, newWindow: true } }) }
    }
    return { text }
  }

  /** The agent of a conversation just sent a command: shown at work, and idle again once it stops. */
  private agentAt(browser: RunningBrowser, conversationId: string): void {
    const was = this.agentActive(browser, conversationId)
    browser.agentSeen.set(conversationId, Date.now())
    if (!was) this.broadcastState(browser)
    const key = `${browser.key}\n${conversationId}`
    clearTimeout(this.idleTimers.get(key))
    this.idleTimers.set(key, setTimeout(() => {
      this.idleTimers.delete(key)
      this.broadcastState(browser)
    }, AGENT_ACTIVE_MS + 100).unref())
  }

  /** Whether a conversation's agent is at work here; with null, any agent (a profile's screen, lists). */
  private agentActive(browser: RunningBrowser, conversationId: string | null): boolean {
    const now = Date.now()
    if (conversationId === null) return [...browser.agentSeen.values()].some((seen) => now - seen < AGENT_ACTIVE_MS)
    return now - (browser.agentSeen.get(conversationId) ?? 0) < AGENT_ACTIVE_MS
  }

  /**
   * A session's browser changed (another profile, or back to its own): its agent's connection is
   * dropped so Playwright MCP reconnects on its next tool call, and its live views reopen.
   */
  resetConversation(conversationId: string): void {
    for (const { client } of [...(this.agentClients.get(conversationId) ?? [])]) client.close(1012, 'browser_changed')
    for (const browser of this.running.values()) {
      for (const viewer of [...browser.viewers]) if (viewer.conversationId === conversationId) viewer.reset?.()
    }
    for (const entries of this.waiting.values()) {
      for (const entry of [...entries]) if (entry.conversationId === conversationId) entry.reset?.()
    }
  }

  /**
   * A tab joins a conversation in a profile's shared browser: its panel shows it and its agent,
   * connected or not, sees it (card #234). A page a person prepared from the panel reached the
   * agent only once navigated from its address bar, and never from the profile's screen (audit n°2).
   */
  private giveTab(browser: RunningBrowser, targetId: string, conversationId: string): void {
    if (browser.owner.kind !== 'profile' || browser.internal.has(targetId) || browser.owners.get(targetId) === conversationId) return
    browser.owners.set(targetId, conversationId)
    for (const link of browser.links) if (link.conversationId === conversationId) link.adopt(targetId)
  }

  /** An agent's own new tab, or a popup of one of its tabs: its conversation's, followed by its views. */
  private claimTab(browser: RunningBrowser, targetId: string, conversationId: string): void {
    if (browser.owners.has(targetId) || browser.internal.has(targetId)) return
    browser.owners.set(targetId, conversationId)
    this.scope(browser, conversationId).active = targetId
    this.refreshCasts(browser).catch(ignore)
    this.broadcastState(browser)
  }

  /**
   * Gives the hand back to a conversation's agent: its user wrote to it, so whatever they were
   * doing by hand is done (card #234). Called as each message goes to the CLI.
   */
  releaseControl(conversationId: string): void {
    for (const browser of this.running.values()) {
      const scope = browser.scopes.get(conversationId)
      if (!scope?.control) continue
      scope.control = null
      this.broadcastState(browser)
    }
  }

  /** Something the agent of a conversation should learn with the next message: a page prepared for it, its browser closed. */
  private note(conversationId: string, key: string, text: string): void {
    const notes = this.notes.get(conversationId) ?? new Map<string, string>()
    notes.set(key, text)
    this.notes.set(conversationId, notes)
  }

  /** What happened to a conversation's browser since its agent was last told, once. */
  takeNotes(conversationId: string): string[] {
    const notes = this.notes.get(conversationId)
    this.notes.delete(conversationId)
    return notes ? [...notes.values()] : []
  }

  private wait(key: string, entry: WaitingView): void {
    const entries = this.waiting.get(key) ?? new Set()
    entries.add(entry)
    this.waiting.set(key, entries)
  }

  private unwait(key: string, entry: WaitingView): void {
    const entries = this.waiting.get(key)
    entries?.delete(entry)
    if (entries?.size === 0) this.waiting.delete(key)
  }

  /**
   * A person opened the live view. A browser not running yet is joined as soon as it starts: a
   * conversation's when its agent opens it, or when the person does (`open`, to prepare a page for
   * the agent); a profile's is launched right away, since opening it is the point. Watching a
   * conversation whose agent acts in a profile shows that profile's browser, the conversation's
   * tabs only (card #234).
   */
  addViewer(owner: BrowserOwner, send: Viewer['send'], reset?: () => void): { handle: (message: BrowserClientMessage) => Promise<void>; detach: () => void } {
    const target = owner.kind === 'conversation' ? this.agentOwner(owner.conversationId) : owner
    const key = keyOf(target)
    const scope = owner.kind === 'conversation' ? owner.conversationId : PROFILE_SCREEN
    const viewer: Viewer = { send, reset, scope, watching: null, ...(owner.kind === 'conversation' ? { conversationId: owner.conversationId } : {}) }
    let detached = false
    // Asked for by this person: opened on its home page like a profile's own screen. Once: one
    // started later by the agent is not theirs to open a page in.
    let opening = owner.kind === 'profile'
    const takeOpening = () => {
      const asked = opening
      opening = owner.kind === 'profile'
      return asked
    }
    const failed = (err: unknown) => send({ t: 'error', code: err instanceof BrowserLaunchError ? err.code : 'browser_launch_failed', message: messageOf(err) })
    const attach = (browser: RunningBrowser) => {
      if (detached || browser.viewers.has(viewer)) return
      const asked = takeOpening()
      browser.viewers.add(viewer)
      browser.lastActivity = Date.now()
      if (!this.watchedTarget(browser, scope)) this.sendState(browser, viewer)
      this.refreshCasts(browser).then(() => (asked ? this.openIn(browser, scope) : undefined)).catch(ignore)
    }
    const waiting: WaitingView = {
      conversationId: viewer.conversationId,
      reset,
      attach,
      failed: (err) => {
        takeOpening()
        failed(err)
      },
    }
    viewer.waiting = waiting
    // A browser counts as running a moment before its launch has settled its tabs, which would
    // close the one opened for this person: joined after (`ensure`).
    const ready = () => (this.launching.has(key) ? undefined : this.running.get(key))
    const initial = ready()
    if (initial) {
      attach(initial)
    } else {
      this.wait(key, waiting)
      if (owner.kind === 'profile') this.ensure(target).catch(ignore)
      send({ t: 'state', browser: null, watching: null, starting: this.launching.has(key) })
    }
    return {
      handle: async (message) => {
        const browser = ready()
        if (!browser) {
          if (message.t === 'open') {
            opening = true
            await this.ensure(target).catch(ignore)
          } else if (message.t === 'copy') {
            send({ t: 'clipboard', text: '' })
          }
          // Anything else crossed the news of its closing, a pointer moving over the page for one:
          // an error here took the place of the one saying why it closed (card #253).
          return
        }
        browser.viewers.add(viewer)
        browser.lastActivity = Date.now()
        if (message.t === 'copy') {
          const stale = message.watching !== undefined && message.watching !== viewer.watching
          send({ t: 'clipboard', text: stale ? '' : await this.selectedText(browser, viewer).catch(() => '') })
          return
        }
        const done = message.t === 'open' ? this.openIn(browser, scope) : this.handle(browser, message, viewer)
        await done.catch((err: unknown) => {
          // Cut short by the end of the browser, which the view learns with its reason.
          if (this.running.get(key) !== browser) return
          if ('watching' in message && message.watching !== viewer.watching) return
          const code = err instanceof BrowserNavigationError ? 'navigation_failed' : err instanceof BrowserViewRefusal ? err.code : 'browser_command_failed'
          send({ t: 'error', code, message: messageOf(err) })
        })
      },
      detach: () => {
        detached = true
        if (viewer.waiting) this.unwait(key, viewer.waiting)
        const browser = this.running.get(key)
        if (!browser) return
        browser.viewers.delete(viewer)
        browser.lastActivity = Date.now()
        // Nobody left to hand back: the agent gets the hand again.
        for (const view of browser.scopes.values()) if (view.control === viewer) view.control = null
        this.refreshCasts(browser).catch(ignore)
        this.broadcastState(browser)
      },
    }
  }

  /** Closes a browser, out of use from now on: one starting once it has started, one already closing once it is gone. */
  close(owner: BrowserOwner): Promise<void> {
    const key = keyOf(owner)
    const launching = this.launching.get(key)
    if (launching) return launching.catch(ignore).then(() => this.close(owner))
    const browser = this.running.get(key)
    return browser ? this.end(browser) : this.closing.get(key) ?? Promise.resolve()
  }

  /**
   * Takes a browser out of use at once, then ends it. Its key stays taken until its process is
   * gone and its directory settled: a browser opened again right after a close started on a
   * directory still in use and failed, or lost it to the end of that close (card #253).
   */
  private end(browser: RunningBrowser): Promise<void> {
    const { key } = browser
    if (this.running.get(key) !== browser) return this.closing.get(key) ?? Promise.resolve()
    this.running.delete(key)
    // Its views wait for the next browser of theirs: opened again, or another profile chosen.
    for (const viewer of browser.viewers) {
      viewer.watching = null
      viewer.send({ t: 'state', browser: null, watching: null })
      if (viewer.waiting) this.wait(key, viewer.waiting)
    }
    // Dropped from this browser at once: its agent's disconnection and its tabs' destruction
    // still broadcast while it shuts down, which left views showing its last tabs as if it ran
    // (audit of card #234, n°4).
    browser.viewers.clear()
    for (const timerKey of [...this.idleTimers.keys()]) {
      if (!timerKey.startsWith(`${key}\n`)) continue
      clearTimeout(this.idleTimers.get(timerKey))
      this.idleTimers.delete(timerKey)
    }
    const ending = this.finish(browser)
      .catch((err: unknown) => this.logger.warn({ err, browser: labelOf(browser.owner) }, 'browser not closed cleanly'))
      .finally(() => this.closing.delete(key))
    this.closing.set(key, ending)
    return ending
  }

  /**
   * Asked to quit over DevTools before any signal: Chromium then writes its cookies, where SIGTERM
   * lost those of the last moments on some versions and SIGKILL those of the last half minute
   * (card #253 probe).
   */
  private async finish(browser: RunningBrowser): Promise<void> {
    const { owner, cdp } = browser
    // Given up on, it is not asked anything more. Any other may only be slow, and has the time to
    // write its last cookies.
    const hung = browser.silences >= MAX_SILENCES
    if (!hung) {
      // The sites signed in to during this run are followed from the cookies it leaves.
      const cookies = owner.kind === 'profile' ? await readCookies(browser, 3000).catch((err: unknown) => this.closeStepFailed(browser, err, 'cookies not read before closing, followed sites not updated')) : null
      if (cookies && owner.kind === 'profile') await this.sites.discover(owner.profileId, cookies).catch((err: unknown) => this.closeStepFailed(browser, err, 'signed-in sites not recorded before closing'))
      // Refused or unanswered, the signals below end it instead, possibly with its last cookies unwritten.
      await cdp.send('Browser.close', {}, null, 3000).catch((err: unknown) => this.closeStepFailed(browser, err, 'browser did not take the request to quit, ending its process'))
    }
    cdp.close()
    // Wait for Chromium to exit before removing a profile: it writes there until the end.
    await stopChromium(browser.process, hung ? 1000 : 5000)
    if (owner.kind === 'conversation') await rm(browser.profile, { recursive: true, force: true, maxRetries: 3 }).catch((err: unknown) => this.closeStepFailed(browser, err, 'throwaway browser profile not removed'))
  }

  /**
   * A step of closing that failed: logged, and the close goes on with the next one. Not when the
   * connection had closed: the browser quit as asked, or was already gone, which `lost` logs.
   */
  private closeStepFailed(browser: RunningBrowser, err: unknown, what: string): null {
    if (!(err instanceof CdpClosed)) this.logger.warn({ err, browser: labelOf(browser.owner) }, what)
    return null
  }

  /**
   * A browser gone, or given up on, without anyone asking: whoever used it learns it, and the log
   * says why, which nothing did (card #253).
   */
  private lost(browser: RunningBrowser, reason: string): void {
    if (this.running.get(browser.key) !== browser) return
    for (const viewer of browser.viewers) viewer.send({ t: 'error', code: 'browser_crashed', message: `The browser stopped by itself: ${reason}.` })
    this.tellAgents(browser, browser.owner.kind === 'profile' ? 'The browser of the profile you were working in stopped by itself' : 'Your browser stopped by itself')
    this.end(browser).then(() => {
      const { exitCode: code, signalCode: signal } = browser.process
      const words = lastWords(browser.output())
      this.logger.warn({ browser: labelOf(browser.owner), reason, exit: describeExit({ code, signal }), ...(words ? { said: words } : {}) }, 'browser stopped by itself')
    }).catch(ignore)
  }

  /**
   * Tells the agents that worked in a browser that it closed, with their next message, rather than
   * letting them find a fresh, empty one without a word (audit of card #234, n°4).
   */
  private tellAgents(browser: RunningBrowser, what: string): void {
    const rest = browser.owner.kind === 'profile'
      ? 'your tabs there are gone. Your next `sillage-browser` call opens it again, still signed in.'
      : 'its tabs, and any sign-in made in it, are gone. Your next `sillage-browser` call starts a fresh one.'
    for (const conversationId of new Set([...browser.agentSeen.keys(), ...browser.agentConversations.keys()])) {
      // One that works in another browser by now opens that one next.
      if (keyOf(this.agentOwner(conversationId)) === browser.key) this.note(conversationId, 'closed', `${what}: ${rest}`)
    }
  }

  /** Closed by a person, from a panel, a profile's screen or Services. */
  async closeByPerson(owner: BrowserOwner): Promise<void> {
    const browser = this.running.get(keyOf(owner))
    if (browser) this.tellAgents(browser, owner.kind === 'profile' ? 'The user closed the browser of the profile you were working in' : 'The user closed your browser')
    await this.close(owner)
  }

  /**
   * Session restore, which keeps a profile's session cookies, also reopens the tabs it had: after a
   * close or a crash, signed-in pages would reload and keep running unasked. Once the restored tabs
   * have appeared, keep a single blank one. Done at start rather than at close: tabs closed just
   * before quitting were still restored, Chromium not having saved their closing yet.
   */
  private async settleTabs(browser: RunningBrowser): Promise<void> {
    let stable = 0
    for (let previous = -1, waited = 0; stable < 2 && waited < 3000; waited += 250) {
      await delay(250)
      stable = browser.tabs.size === previous ? stable + 1 : 0
      previous = browser.tabs.size
    }
    const pages = [...browser.tabs.values()]
    const blank = pages.find((tab) => tab.url === 'about:blank')
    if (!blank) await browser.cdp.send('Target.createTarget', { url: 'about:blank', newWindow: true })
    for (const page of pages) {
      if (page !== blank) await browser.cdp.send('Target.closeTarget', { targetId: page.targetId }).catch(ignore)
    }
  }

  /**
   * Creates a profile's directory, set to continue where it left off: Chromium then keeps session
   * cookies (those without an expiry, which many sites sign in with) across restarts, which it
   * otherwise drops. Never rewrites an existing profile's preferences.
   */
  async prepareProfile(profileId: string): Promise<string> {
    const dir = this.profileDir(profileId)
    await mkdir(join(dir, 'Default'), { recursive: true, mode: 0o700 })
    const preferences = join(dir, 'Default', 'Preferences')
    if (!existsSync(preferences)) {
      await writeFile(preferences, JSON.stringify({ session: { restore_on_startup: 1 } }), { mode: 0o600, flag: 'wx' }).catch(ignore)
    }
    return dir
  }

  /**
   * Visits a page in a profile's browser from a background tab nobody sees, launching the browser
   * if needed: what keeps a sliding session alive and lets its cookies be read afterwards. Waits
   * for the load, then for a bot check to clear by itself (Cloudflare's usually does in a few
   * seconds); one still showing is reported. No `Runtime.enable`, which bot checks can detect.
   */
  async visitPage(profileId: string, url: string): Promise<SiteVisit> {
    const browser = await this.ensure({ kind: 'profile', profileId })
    browser.lastActivity = Date.now()
    const { targetId } = await browser.cdp.send<{ targetId: string }>('Target.createTarget', { url: `${VISIT_MARK}${randomBytes(4).toString('hex')}`, background: true })
    browser.internal.add(targetId)
    try {
      const { sessionId } = await browser.cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })
      await browser.cdp.send('Page.enable', {}, sessionId)
      const loaded = nextEvent(browser.cdp, 'Page.loadEventFired', sessionId, VISIT_LOAD_MS)
      const navigation = await navigateTo(browser.cdp, url, sessionId)
      if (navigation.errorText) return { error: navigation.errorText }
      await loaded
      // Sites finish signing in or redirecting after the load event.
      await delay(2000)
      const read = async () => (await browser.cdp.send<{ result: { value?: { url: string; title: string; challenge: boolean } } }>('Runtime.evaluate', { expression: PAGE_STATE, returnByValue: true }, sessionId)).result.value ?? { url, title: '', challenge: false }
      let state = await read()
      for (let waited = 0; state.challenge && waited < CHALLENGE_WAIT_MS; waited += 1000) {
        await delay(1000)
        state = await read()
      }
      return { finalUrl: state.url, title: state.title, challenge: state.challenge }
    } finally {
      browser.lastActivity = Date.now()
      await browser.cdp.send('Target.closeTarget', { targetId }).catch(ignore)
    }
  }

  /**
   * The cookies an anonymous visitor of a page gets: the page loaded in a fresh browser context of
   * the profile's browser, without its cookies, then discarded. A cookie everyone gets (a framework
   * session, a bot check's) cannot be the one that means signed in.
   */
  async anonymousCookies(profileId: string, url: string): Promise<BrowserCookie[]> {
    const browser = await this.ensure({ kind: 'profile', profileId })
    browser.lastActivity = Date.now()
    const { browserContextId } = await browser.cdp.send<{ browserContextId: string }>('Target.createBrowserContext', { disposeOnDetach: false })
    try {
      const { targetId } = await browser.cdp.send<{ targetId: string }>('Target.createTarget', { url: `${VISIT_MARK}${randomBytes(4).toString('hex')}`, browserContextId, background: true })
      browser.internal.add(targetId)
      const { sessionId } = await browser.cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })
      await browser.cdp.send('Page.enable', {}, sessionId)
      const loaded = nextEvent(browser.cdp, 'Page.loadEventFired', sessionId, VISIT_LOAD_MS)
      const navigation = await navigateTo(browser.cdp, url, sessionId)
      if (!navigation.errorText) {
        await loaded
        await delay(2000)
      }
      const { cookies } = await browser.cdp.send<{ cookies: BrowserCookie[] }>('Storage.getCookies', { browserContextId })
      return cookies.map(({ name, domain, expires, session, httpOnly }) => ({ name, domain, expires, session, httpOnly }))
    } finally {
      await browser.cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(ignore)
    }
  }

  /**
   * Signs a profile out of a site: deletes the cookies of the site and of its subdomains (a parent
   * domain's stay, shared with sibling sites), then what its pages stored (local storage, IndexedDB,
   * caches, service workers), where single-page apps keep their tokens. Launches the browser if
   * needed, cookies living in its store; one started only for this is closed again, which writes
   * the deletion to disk. Returns how many cookies went.
   */
  async signOut(profileId: string, domain: string, url: string): Promise<number> {
    const owner: BrowserOwner = { kind: 'profile', profileId }
    const started = !this.isRunning(owner)
    const browser = await this.ensure(owner)
    browser.lastActivity = Date.now()
    const { cookies } = await browser.cdp.send<{ cookies: Array<{ name: string; domain: string; path: string; partitionKey?: unknown }> }>('Storage.getCookies')
    const own = cookies.filter((cookie) => {
      const host = cookie.domain.replace(/^\./, '').toLowerCase()
      return host === domain || host.endsWith(`.${domain}`)
    })
    // `Network.deleteCookies` needs a page session; a hidden tab of the daemon's own lends one.
    const { targetId } = await browser.cdp.send<{ targetId: string }>('Target.createTarget', { url: `${VISIT_MARK}${randomBytes(4).toString('hex')}`, background: true })
    browser.internal.add(targetId)
    try {
      const { sessionId } = await browser.cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })
      for (const cookie of own) {
        await browser.cdp.send('Network.deleteCookies', { name: cookie.name, domain: cookie.domain, path: cookie.path, ...(cookie.partitionKey ? { partitionKey: cookie.partitionKey } : {}) }, sessionId)
      }
    } finally {
      await browser.cdp.send('Target.closeTarget', { targetId }).catch(ignore)
    }
    // Cookies are done above, by exact domain: clearing them per origin would also take a parent
    // domain's, which every URL under it receives.
    const origins = new Set([`https://${domain}`, `https://www.${domain}`, new URL(url).origin])
    for (const cookie of own) origins.add(`https://${cookie.domain.replace(/^\./, '')}`)
    for (const origin of origins) {
      await browser.cdp.send('Storage.clearDataForOrigin', { origin, storageTypes: 'local_storage,indexeddb,websql,file_systems,cache_storage,service_workers' }).catch(ignore)
    }
    if (started && browser.viewers.size === 0 && browser.agents === 0) await this.close(owner)
    return own.length
  }

  /** Every cookie of a profile (names, domains, expiry; values stay in the browser), launching it if needed. */
  async profileCookies(profileId: string): Promise<BrowserCookie[]> {
    const browser = await this.ensure({ kind: 'profile', profileId })
    browser.lastActivity = Date.now()
    return readCookies(browser)
  }

  /** The same, only when the browser already runs: listing suggestions should not start it. */
  async profileCookiesIfRunning(profileId: string): Promise<BrowserCookie[] | null> {
    const browser = this.running.get(keyOf({ kind: 'profile', profileId }))
    return browser ? readCookies(browser) : null
  }

  /** Closes a deleted profile's browser and removes its sign-ins from disk. */
  async removeProfile(profileId: string): Promise<void> {
    await this.close({ kind: 'profile', profileId })
    await rm(this.profileDir(profileId), { recursive: true, force: true, maxRetries: 3 })
  }

  /**
   * Closes every browser, those starting included, and lets none start any more. All at once, and
   * for so long only: one that hangs must not keep the others, nor the daemon, from ending well. It
   * quits by itself as the daemon goes, or is closed by the next one (`recover`).
   */
  async shutdown(): Promise<void> {
    this.stopping.abort()
    // Not awaited first: its visit in progress ends as its browser closes below.
    const sites = this.sites.stop()
    if (this.sweeper) clearInterval(this.sweeper)
    if (this.titles) clearInterval(this.titles)
    this.sweeper = null
    this.titles = null
    for (const browser of [...this.running.values()]) this.end(browser).catch(ignore)
    await within(Promise.allSettled([...this.launching.values(), ...this.closing.values(), sites]), SHUTDOWN_MS)
  }

  /**
   * Clears what the previous daemon left if it did not stop by itself: the browsers it did not
   * close, the directories of conversations' throwaway ones. Called once at startup, under the
   * instance lock, when no browser of this data directory can be in use; launches wait for it.
   */
  recover(): Promise<void> {
    this.recovered = this.clearLeftovers().catch((err: unknown) => this.logger.warn({ err }, 'browsers left by the previous run not cleared'))
    return this.recovered
  }

  private async clearLeftovers(): Promise<void> {
    const inside = (dir: string) => readdir(dir).then((names) => names.map((name) => join(dir, name)), () => [] as string[])
    const throwaway = [...await inside(join(this.root, 'profiles')), ...(await inside(this.root)).filter((dir) => basename(dir).startsWith(TRIAL_PREFIX))]
    // Windows tells from each directory itself; elsewhere the processes do, at once for all.
    const left = process.platform === 'win32' ? [...throwaway, ...await inside(join(this.root, 'persistent'))] : await directoriesInUse(this.root)
    await Promise.all(left.map((dir) => this.reclaim(dir).catch((err: unknown) => this.logger.warn({ err, dir }, 'browser left by the previous run not closed'))))
    for (const dir of throwaway) {
      await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch((err: unknown) => this.logger.warn({ err, dir }, 'throwaway browser profile of the previous run not removed'))
    }
    await this.install.removeSuperseded(this.stopping.signal)
  }

  private async reclaim(dir: string): Promise<void> {
    if (await reclaimProfile(dir)) this.logger.info({ dir }, 'closed a browser an earlier run had left')
  }

  private sweep(): void {
    const now = Date.now()
    for (const browser of this.running.values()) {
      if (browser.agents === 0 && browser.viewers.size === 0 && now - browser.lastActivity > IDLE_MS) {
        this.close(browser.owner).catch((err: unknown) => this.logger.warn({ err, browser: labelOf(browser.owner) }, 'idle browser not closed'))
      } else {
        this.checkHealth(browser).catch((err: unknown) => this.logger.warn({ err, browser: labelOf(browser.owner) }, 'browser health check failed'))
      }
    }
    this.sweepProfiles().catch((err: unknown) => this.logger.warn({ err }, 'browsers of deleted profiles not cleared'))
    // A family switched on in settings gets its MCP server within a minute, before any session asks.
    if (!this.install.mcpEntry() && this.install.engine() && this.familyWanted?.()) this.ensureTools()
  }

  /**
   * A browser that stopped answering would fail its agents' calls and every look at it until
   * someone closed it by hand. Several misses in a row: a busy machine answers late now and then.
   */
  private async checkHealth(browser: RunningBrowser): Promise<void> {
    const answers = await browser.cdp.send('Browser.getVersion', {}, null, HEALTH_MS).then(() => true, () => false)
    browser.silences = answers ? 0 : browser.silences + 1
    if (browser.silences >= MAX_SILENCES) this.lost(browser, 'it no longer answered')
  }

  /**
   * Profiles whose row is gone, deleted with their project or account: close their browser and
   * remove their directory. Rows cascade in the database; nothing else would reach the disk.
   */
  async sweepProfiles(): Promise<void> {
    const dir = join(this.root, 'persistent')
    const entries = await readdir(dir).catch(() => [] as string[])
    // Read after the directories: one created meanwhile for a new profile is not taken for a deleted one's.
    const known = new Set(this.db.select({ id: browserProfiles.id }).from(browserProfiles).all().map((row) => row.id))
    for (const profileId of new Set([...this.runningProfileIds(), ...entries])) {
      if (known.has(profileId)) continue
      this.sites.settled(profileId)
      await this.close({ kind: 'profile', profileId })
      await rm(join(dir, profileId), { recursive: true, force: true, maxRetries: 3 }).catch((err: unknown) => this.logger.warn({ err, profileId }, 'directory of a deleted browser profile not removed'))
    }
  }

  private ensure(owner: BrowserOwner): Promise<RunningBrowser> {
    const key = keyOf(owner)
    // First: a browser counts as running a moment before its launch has settled its tabs, and the
    // tab an agent opened in that moment was closed with the restored ones.
    const pending = this.launching.get(key)
    if (pending) return pending
    const running = this.running.get(key)
    if (running) return Promise.resolve(running)
    const launch = this.launch(owner).then((browser) => {
      this.launching.delete(key)
      const waiting = this.waiting.get(key) ?? []
      this.waiting.delete(key)
      for (const view of waiting) view.attach(browser)
      return browser
    }, (err: unknown) => {
      this.launching.delete(key)
      for (const view of this.waiting.get(key) ?? []) view.failed(err)
      // Its callers each have the error (an agent's tool call, a view's message); the log is the one
      // place it shows when the launch came from a view or a visit. Refusing to start one while the
      // daemon stops is no failure.
      if (!this.stopping.signal.aborted) this.logger.warn({ err, browser: labelOf(owner) }, 'browser launch failed')
      throw err
    })
    this.launching.set(key, launch)
    return launch
  }

  private async launch(owner: BrowserOwner): Promise<RunningBrowser> {
    const key = keyOf(owner)
    await this.recovered
    await this.closing.get(key)
    await this.makeRoom(key)
    try {
      const browser = await this.start(owner)
      if (owner.kind === 'profile') this.sites.settled(owner.profileId)
      return browser
    } catch (err) {
      throw preparationFailure(err)
    } finally {
      this.starting.delete(key)
    }
  }

  /**
   * Takes a place among the open browsers for one about to start. Past the limit, the one unused
   * for longest gives its own up: nobody watches it, and no agent has used it for a while. Agents
   * stay connected for as long as their CLI lives, so browsers long done with kept new ones from
   * opening. Profiles go first, losing only their tabs; a conversation's own browser where someone
   * signed in never does, nothing else having these sign-ins.
   */
  private async makeRoom(key: string): Promise<void> {
    for (;;) {
      if (this.stopping.signal.aborted) throw shuttingDown()
      if (new Set([...this.running.keys(), ...this.starting, ...this.closing.keys()]).size < MAX_BROWSERS) {
        this.starting.add(key)
        return
      }
      if (this.closing.size > 0) {
        await Promise.race(this.closing.values())
        continue
      }
      const idle = await this.longestUnused()
      if (!idle) throw new BrowserLaunchError('too_many_browsers', `Too many browsers are open (${MAX_BROWSERS}), all in use. Close one from Services before opening another.`)
      this.tellAgents(idle, idle.owner.kind === 'profile' ? 'Sillage closed the browser of the profile you were working in, long unused, to open another one' : 'Sillage closed your browser, long unused, to open another one')
      await this.end(idle)
    }
  }

  private async longestUnused(): Promise<RunningBrowser | null> {
    const lastUse = (browser: RunningBrowser) => Math.max(browser.lastActivity, ...browser.agentSeen.values())
    const unused = (browser: RunningBrowser) => this.running.get(browser.key) === browser && !this.starting.has(browser.key) && browser.viewers.size === 0 && Date.now() - lastUse(browser) > IDLE_MS
    const candidates = [...this.running.values()].filter(unused)
      .sort((a, b) => Number(b.owner.kind === 'profile') - Number(a.owner.kind === 'profile') || lastUse(a) - lastUse(b))
    for (const browser of candidates) {
      if (browser.owner.kind === 'conversation') {
        const cookies = await readCookies(browser, 3000).catch(() => null)
        if (!cookies || signedInHosts(cookies).length > 0) continue
      }
      // Used again while its cookies were read.
      if (unused(browser)) return browser
    }
    return null
  }

  private async start(owner: BrowserOwner): Promise<RunningBrowser> {
    let projectId: string | null
    let profile: string
    let origin: string | null = null
    if (owner.kind === 'conversation') {
      const conversation = this.db.select({ projectId: conversations.projectId }).from(conversations).where(eq(conversations.id, owner.conversationId)).get()
      if (!conversation) throw new Error('Unknown conversation.')
      projectId = conversation.projectId
      origin = owner.conversationId
      profile = join(this.root, 'profiles', owner.conversationId)
      await this.reclaim(profile)
      await rm(profile, { recursive: true, force: true })
      await mkdir(profile, { recursive: true })
    } else {
      const row = this.db.select({ projectId: browserProfiles.projectId }).from(browserProfiles).where(eq(browserProfiles.id, owner.profileId)).get()
      if (!row) throw new Error('Unknown browser profile.')
      projectId = row.projectId
      profile = await this.prepareProfile(owner.profileId)
      await this.reclaim(profile)
    }

    const { signal } = this.stopping
    const { engine, userAgent } = await this.install.choose(profile, signal)
    const key = keyOf(owner)
    const chromium = await startChromium({
      engine: engine.path,
      profile,
      args: profileArgs(userAgent),
      env: { ...process.env, ...processOrigins(this.config.paths.data).environment(projectId, origin) },
      unit: `sillage-browser-${key.replace(/[^a-z0-9]/gi, '').slice(0, 15)}`,
      signal,
    })
    let cdp: CdpConnection
    try {
      cdp = await CdpConnection.open(chromium.endpoint)
    } catch (err) {
      await stopChromium(chromium.child)
      throw setupFailure(engine.path, chromium, err)
    }
    const browser: RunningBrowser = {
      owner,
      key,
      process: chromium.child,
      output: chromium.output,
      profile,
      endpoint: chromium.endpoint,
      cdp,
      startedAt: Date.now(),
      tabs: new Map(),
      openers: new Map(),
      internal: new Set(),
      crashed: new Set(),
      owners: new Map(),
      agents: 0,
      filters: new Set(),
      links: new Set(),
      recorded: new Map(),
      agentConversations: new Map(),
      agentSeen: new Map(),
      viewers: new Set(),
      scopes: new Map(),
      casts: new Map(),
      castQueues: new Map(),
      attachingExisting: false,
      silences: 0,
      lastActivity: Date.now(),
    }
    cdp.on('event', (method: string, params: Record<string, unknown>, sessionId: string | null) => {
      // Thrown from here, an error stops the daemon: a page that moved while its profile was being
      // deleted did, the history having nothing left to write it under (card #253).
      try {
        this.onEvent(browser, method, params, sessionId)
      } catch (err) {
        this.logger.warn({ err, browser: labelOf(owner), method }, 'browser event not followed')
      }
    })
    cdp.on('close', () => this.lost(browser, 'its connection closed'))
    chromium.child.once('exit', () => this.lost(browser, 'its process ended'))
    this.running.set(key, browser)
    try {
      await cdp.send('Target.setDiscoverTargets', { discover: true })
      // Every page, existing or new, held at its start until its passkey requests are refused.
      browser.attachingExisting = true
      await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true })
      browser.attachingExisting = false
      if (owner.kind === 'profile') {
        this.db.update(browserProfiles).set({ lastUsedAt: Date.now() }).where(eq(browserProfiles.id, owner.profileId)).run()
        await this.settleTabs(browser).catch(ignore)
      }
      if (this.running.get(key) !== browser) throw new Error('The browser stopped while its tabs settled.')
      if (signal.aborted) throw shuttingDown()
    } catch (err) {
      await this.end(browser)
      throw signal.aborted ? shuttingDown() : setupFailure(engine.path, chromium, err)
    }
    return browser
  }

  private onEvent(browser: RunningBrowser, method: string, params: Record<string, unknown>, sessionId: string | null): void {
    // Auto-attach: a new page, held at its start, or one already open when it was turned on. Only
    // these sessions, attached for the page's whole life, register the refusal: a script lasts as
    // long as the session that added it, and the daemon's other sessions come and go.
    if (method === 'Target.attachedToTarget' && sessionId === null) {
      const attached = params as { sessionId: string; targetInfo: { type: string }; waitingForDebugger: boolean }
      const automatic = attached.waitingForDebugger || browser.attachingExisting
      if (automatic && attached.targetInfo.type === 'page') this.refusePasskeys(browser, attached.sessionId, attached.waitingForDebugger).catch(ignore)
      else if (attached.waitingForDebugger) browser.cdp.send('Runtime.runIfWaitingForDebugger', {}, attached.sessionId).catch(ignore)
      return
    }
    if (method === 'Target.targetCreated' || method === 'Target.targetInfoChanged') {
      const info = params.targetInfo as { targetId: string; type: string; url: string; title: string; openerId?: string }
      if (info.type !== 'page') return
      // A site visit's tab, recognised by the address it opens on, before its creation returns.
      if (browser.internal.has(info.targetId) || info.url.startsWith(VISIT_MARK)) {
        browser.internal.add(info.targetId)
        return
      }
      const known = browser.tabs.get(info.targetId)
      browser.tabs.set(info.targetId, { targetId: info.targetId, url: info.url, title: info.title })
      if (browser.crashed.delete(info.targetId)) this.reviveCast(browser, info.targetId)
      if (!known && info.openerId) {
        browser.openers.set(info.targetId, info.openerId)
        // A popup belongs where its opener does: a sign-in window opened from a conversation's tab
        // is that conversation's, its agent's too.
        const conversationId = browser.owners.get(info.openerId)
        if (conversationId) this.giveTab(browser, info.targetId, conversationId)
        // Followed even where a person picked the opener: they would keep looking at a page waiting for it.
        for (const view of browser.scopes.values()) if (view.pinned === info.openerId) view.pinned = info.targetId
      }
      // A new tab or a navigation: the views of the tab's conversation follow it, whatever comes of
      // the history, written last.
      if (!known || known.url !== info.url) this.scope(browser, this.scopeOfTab(browser, info.targetId)).active = info.targetId
      this.refreshCasts(browser).catch(ignore)
      this.broadcastState(browser)
      // Agents' tabs are tracked too, though never recorded: a later event at the same address (its
      // session detaching as the agent leaves, its filter gone) must not record it then.
      if (browser.owner.kind === 'profile' && browser.recorded.get(info.targetId) !== info.url) {
        browser.recorded.set(info.targetId, info.url)
        // A title unchanged since the previous address is still that page's: the new one's comes
        // later, through the poll. Unless the poll already saw this address, and its title with it.
        const stale = known !== undefined && known.url !== info.url && info.title === known.title
        if (!this.agentTab(browser, info.targetId, info.openerId)) this.history.record(browser.owner.profileId, info.url, stale ? '' : info.title)
      }
      return
    }
    // A page that stopped alone, for lack of memory most often: its last picture stayed on screen as
    // if it ran, and a click there answered "Internal error" (card #253). Its agent needs nothing:
    // Playwright opens the next page in the same tab (probed on @playwright/mcp 0.0.86).
    if (method === 'Target.targetCrashed') {
      const targetId = params.targetId as string
      if (!browser.tabs.has(targetId)) return
      browser.crashed.add(targetId)
      const cast = browser.casts.get(targetId)
      if (cast) this.setLoading(browser, targetId, cast, false)
      for (const viewer of browser.viewers) if (viewer.watching === targetId) viewer.send(PAGE_CRASHED)
      return
    }
    if (method === 'Target.targetDestroyed') {
      const targetId = params.targetId as string
      browser.recorded.delete(targetId)
      browser.crashed.delete(targetId)
      if (browser.internal.delete(targetId)) return
      if (!browser.tabs.delete(targetId)) return
      const opener = browser.openers.get(targetId)
      browser.openers.delete(targetId)
      // Back to the tab that opened it, when its views can see it.
      for (const [key, view] of browser.scopes) {
        const back = opener && this.visibleTabs(browser, key).includes(opener) ? opener : null
        if (view.active === targetId) view.active = back
        if (view.pinned === targetId) view.pinned = back
      }
      browser.owners.delete(targetId)
      browser.casts.delete(targetId)
      this.refreshCasts(browser).catch(ignore)
      this.broadcastState(browser)
      return
    }
    if ((method === 'Page.frameStartedLoading' || method === 'Page.frameStoppedLoading') && sessionId) {
      const found = this.castOfSession(browser, sessionId)
      // The watched tab's main frame (its id is the target's) starts or stops loading.
      if (!found || params.frameId !== found.targetId) return
      this.setLoading(browser, found.targetId, found.cast, method === 'Page.frameStartedLoading')
      // A page loaded in a fitted tab came out drawn at its former scale, like a tab just
      // attached (`startCast`): the same size, set again, redraws it.
      if (method === 'Page.frameStoppedLoading' && found.cast.viewport) this.applyViewport(browser, found.targetId, found.cast).catch(ignore)
      return
    }
    if (method === 'Page.screencastFrame' && sessionId) {
      const found = this.castOfSession(browser, sessionId)
      if (!found) return
      found.cast.revision++
      const frame = params as { data: string; sessionId: number; metadata: { deviceWidth: number; deviceHeight: number } }
      browser.cdp.send('Page.screencastFrameAck', { sessionId: frame.sessionId }, sessionId).catch(ignore)
      // During a resize Chromium can report device pixels (744×1140 for 372×570 at 2x).
      // Input always takes CSS pixels, including the first click after switching tabs.
      const width = found.cast.viewport?.width ?? frame.metadata.deviceWidth
      const height = found.cast.viewport?.height ?? frame.metadata.deviceHeight
      for (const viewer of browser.viewers) {
        if (viewer.watching === found.targetId) viewer.send({ t: 'frame', targetId: found.targetId, data: frame.data, width, height })
      }
    }
  }

  /** A conversation's part of the browser, or the profile screen's, created when first needed. */
  private scope(browser: RunningBrowser, key: string): ViewScope {
    const existing = browser.scopes.get(key)
    if (existing) return existing
    const created: ViewScope = { pinned: null, active: null, control: null }
    browser.scopes.set(key, created)
    return created
  }

  /** Whose views follow a tab: its conversation's, or the profile's screen for a tab of nobody's. */
  private scopeOfTab(browser: RunningBrowser, targetId: string): string {
    if (browser.owner.kind === 'conversation') return browser.owner.conversationId
    return browser.owners.get(targetId) ?? PROFILE_SCREEN
  }

  /** The tabs a scope's views show: in a profile's browser, a conversation's own; everywhere else all of them. */
  private visibleTabs(browser: RunningBrowser, scope: string): string[] {
    const ids = [...browser.tabs.keys()]
    if (browser.owner.kind === 'conversation' || scope === PROFILE_SCREEN) return ids
    return ids.filter((id) => browser.owners.get(id) === scope)
  }

  /**
   * The tab a scope's views show: a person's pick, else the one its agent works in, else its
   * newest. A profile's screen prefers the profile's own tabs: a conversation's are shown there
   * but driven from its panel.
   */
  private watchedTarget(browser: RunningBrowser, scope: string): string | null {
    const visible = this.visibleTabs(browser, scope)
    const view = this.scope(browser, scope)
    if (view.pinned && visible.includes(view.pinned)) return view.pinned
    if (view.active && visible.includes(view.active)) return view.active
    if (scope === PROFILE_SCREEN && browser.owner.kind === 'profile') {
      const own = visible.filter((id) => !browser.owners.has(id)).at(-1)
      if (own) return own
    }
    return visible.at(-1) ?? null
  }

  private castOfSession(browser: RunningBrowser, sessionId: string): { targetId: string; cast: Cast } | null {
    for (const [targetId, cast] of browser.casts) if (cast.sessionId === sessionId) return { targetId, cast }
    return null
  }

  private queueCast(browser: RunningBrowser, targetId: string, work: () => Promise<void>): Promise<void> {
    const previous = browser.castQueues.get(targetId) ?? Promise.resolve()
    const next = previous.then(work).catch(ignore).finally(() => {
      if (browser.castQueues.get(targetId) === next) browser.castQueues.delete(targetId)
    })
    browser.castQueues.set(targetId, next)
    return next
  }

  /** Publish the new selection before any picture can arrive. Only Chromium work waits in line. */
  private async refreshCasts(browser: RunningBrowser): Promise<void> {
    if (this.running.get(browser.key) !== browser) return
    const wanted = new Set<string>()
    const moved = new Map<string, Viewer[]>()
    for (const viewer of browser.viewers) {
      const target = this.watchedTarget(browser, viewer.scope)
      if (target) wanted.add(target)
      if (viewer.watching === target) continue
      viewer.watching = target
      this.sendState(browser, viewer)
      if (target) moved.set(target, [...(moved.get(target) ?? []), viewer])
    }
    for (const targetId of browser.casts.keys()) {
      if (wanted.has(targetId)) continue
      this.queueCast(browser, targetId, async () => {
        if (![...browser.viewers].some((viewer) => viewer.watching === targetId)) await this.stopCast(browser, targetId)
      }).catch(ignore)
    }
    await Promise.all([...wanted].map((targetId) => {
      const arrivals = moved.get(targetId)
      if (!arrivals && (browser.casts.has(targetId) || browser.castQueues.has(targetId))) return
      return this.queueCast(browser, targetId, async () => {
        const watched = () => [...browser.viewers].some((viewer) => viewer.watching === targetId)
        if (!watched()) return
        if (!browser.casts.has(targetId)) await this.startCast(browser, targetId)
        if (!watched()) return this.stopCast(browser, targetId)
        const cast = browser.casts.get(targetId)
        if (!cast) return
        const viewers = arrivals ?? [...browser.viewers]
        for (const viewer of viewers) {
          if (viewer.watching !== targetId || !browser.viewers.has(viewer)) continue
          viewer.send({ t: 'loading', value: cast.loading })
          if (browser.crashed.has(targetId)) viewer.send(PAGE_CRASHED)
        }
        // A still is a fallback for a page that never repaints, never a prerequisite for input.
        this.sendStill(browser, targetId, viewers).catch(ignore)
      })
    }))
  }

  private async startCast(browser: RunningBrowser, targetId: string): Promise<void> {
    // To the front, as a click on a tab does: a tab behind another in its window draws nothing.
    // Sillage opens tabs in windows of their own, but a page's `target=_blank` shares its opener's.
    await withTimeout(browser.cdp.send('Target.activateTarget', { targetId }), CAST_STEP_MS).catch(ignore)
    const { sessionId } = await withTimeout(browser.cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true }), CAST_STEP_MS)
    // A new tab starts idle; page events say when it loads.
    const cast: Cast = { sessionId, loading: false, revision: 0, viewport: null }
    browser.casts.set(targetId, cast)
    // A crashed page answers neither: they wait for the next one (`reviveCast`).
    if (browser.crashed.has(targetId)) return
    await withTimeout(browser.cdp.send('Page.enable', {}, sessionId), CAST_STEP_MS).catch(ignore)
    await withTimeout(browser.cdp.send('Page.startScreencast', screencastOptions(cast), sessionId), CAST_STEP_MS).catch(ignore)
  }

  /** A page loads where one had crashed: its frames and its size start again, neither coming back by itself. */
  private reviveCast(browser: RunningBrowser, targetId: string): void {
    const cast = browser.casts.get(targetId)
    if (!cast) return
    const revive = async () => {
      await browser.cdp.send('Page.enable', {}, cast.sessionId)
      await this.redraw(browser, targetId, cast)
    }
    this.queueCast(browser, targetId, () => withTimeout(revive(), CAST_STEP_MS)).catch(ignore)
  }

  /** Lays a watched tab out at the size of its cast, and sends its frames at that size. */
  private async redraw(browser: RunningBrowser, targetId: string, cast: Cast): Promise<void> {
    await this.applyViewport(browser, targetId, cast)
    // A page fitted to a large view must not arrive shrunk to 1600 pixels.
    await browser.cdp.send('Page.stopScreencast', {}, cast.sessionId).catch(ignore)
    await browser.cdp.send('Page.startScreencast', screencastOptions(cast), cast.sessionId)
    this.sendStill(browser, targetId, browser.viewers).catch(ignore)
  }

  /**
   * A still page sends no frame until it repaints: its current state, captured once the size it
   * was just given has taken effect, with the page's own size (scrollbar included, as captured):
   * the layout metrics give device pixels for a moment after an emulated scale.
   */
  private async sendStill(browser: RunningBrowser, targetId: string, viewers: Iterable<Viewer>): Promise<void> {
    const cast = browser.casts.get(targetId)
    if (!cast || browser.crashed.has(targetId)) return
    const { sessionId, revision } = cast
    await withTimeout(browser.cdp.send('Runtime.evaluate', { expression: NEXT_FRAMES, awaitPromise: true }, sessionId), 1000).catch(ignore)
    if (browser.casts.get(targetId) !== cast || revision !== cast.revision) return
    const shot = await withTimeout(browser.cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'jpeg', quality: 70 }, sessionId), CAST_STEP_MS)
    const size = await withTimeout(browser.cdp.send<{ result: { value?: unknown } }>('Runtime.evaluate', { expression: '[innerWidth, innerHeight]', returnByValue: true }, sessionId), CAST_STEP_MS)
    const [width, height] = Array.isArray(size.result.value) ? size.result.value as [number, number] : [cast.viewport?.width ?? 1280, cast.viewport?.height ?? 800]
    if (browser.casts.get(targetId) !== cast || revision !== cast.revision || browser.crashed.has(targetId)) return
    for (const viewer of viewers) if (viewer.watching === targetId && browser.viewers.has(viewer)) viewer.send({ t: 'frame', targetId, data: shot.data, width, height })
  }

  private async stopCast(browser: RunningBrowser, targetId: string): Promise<void> {
    const cast = browser.casts.get(targetId)
    if (!cast) return
    browser.casts.delete(targetId)
    // A crashed page may answer neither, and the end of the session undoes both.
    if (!browser.crashed.has(targetId)) {
      // A narrowed page would stay narrow for the agent once nobody watches it.
      if (cast.viewport) await withTimeout(browser.cdp.send('Emulation.clearDeviceMetricsOverride', {}, cast.sessionId), CAST_STEP_MS).catch(ignore)
      await withTimeout(browser.cdp.send('Page.stopScreencast', {}, cast.sessionId), CAST_STEP_MS).catch(ignore)
    }
    await withTimeout(browser.cdp.send('Target.detachFromTarget', { sessionId: cast.sessionId }), CAST_STEP_MS).catch(ignore)
  }

  /**
   * Lays a watched page out at the size a viewer driving it asked for, or back at its own. A narrow
   * desktop window to the site (`mobile: false`), consistent with the desktop user agent:
   * responsive sites adapt. Set again once the screencast runs: frames of a tab attached with the
   * size already set kept the page drawn at its former scale in a corner, until something
   * repainted (probed on Chromium 159 with a fractional scale).
   *
   * Never while its page is crashed, until the next one: resizing such a tab took the whole of
   * Chromium 151 down, and the banner telling of the crash resizes the view (probe of card #253).
   */
  private async applyViewport(browser: RunningBrowser, targetId: string, cast: Cast): Promise<void> {
    if (browser.crashed.has(targetId)) return
    const size = cast.viewport
    if (size) await browser.cdp.send('Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: size.scale, mobile: false }, cast.sessionId)
    else await browser.cdp.send('Emulation.clearDeviceMetricsOverride', {}, cast.sessionId)
  }

  private setLoading(browser: RunningBrowser, targetId: string, cast: Cast, loading: boolean): void {
    if (cast.loading === loading) return
    cast.loading = loading
    for (const viewer of browser.viewers) if (viewer.watching === targetId) viewer.send({ t: 'loading', value: loading })
  }

  /** Tells a viewer whether its click left a text field focused, so a phone opens its keyboard. */
  private async reportEditable(browser: RunningBrowser, sessionId: string, viewer: Viewer): Promise<void> {
    await delay(60)
    const result = await browser.cdp.send<{ result: { value?: unknown } }>('Runtime.evaluate', { expression: EDITABLE_FOCUS, returnByValue: true }, sessionId)
    if (this.castOfSession(browser, sessionId)?.targetId !== viewer.watching) return
    viewer.send({ t: 'editable', value: result.result.value === true })
  }

  /**
   * A person acts in a conversation's browser: the hand is theirs from now on, so the agent's page
   * actions wait and the view stays on the tab they drive (card #234). The view used to jump to a
   * tab the agent opened mid-sentence, typing into the agent's page (audit n°5).
   */
  private takeControl(browser: RunningBrowser, viewer: Viewer): void {
    if (viewer.scope === PROFILE_SCREEN) return
    const view = this.scope(browser, viewer.scope)
    if (view.control === viewer) return
    view.control = viewer
    view.pinned = viewer.watching
    this.broadcastState(browser)
  }

  /** A viewer's command, in the scope it watches. */
  private async handle(browser: RunningBrowser, message: Exclude<BrowserClientMessage, { t: 'open' | 'copy' }>, viewer: Viewer): Promise<void> {
    const scope = viewer.scope
    const view = this.scope(browser, scope)
    if (message.t === 'control') {
      if (message.take) this.takeControl(browser, viewer)
      else if (view.control) {
        view.control = null
        this.broadcastState(browser)
      }
      return
    }
    if (message.t === 'watch') {
      if (message.targetId && !this.visibleTabs(browser, scope).includes(message.targetId)) return
      view.pinned = message.targetId
      await this.refreshCasts(browser)
      return
    }
    if (message.t === 'newTab') {
      const url = message.url ? addressWithScheme(message.url) : this.homeOf(browser) ?? 'about:blank'
      const { targetId } = await browser.cdp.send<{ targetId: string }>('Target.createTarget', { url, newWindow: true })
      // The conversation's from the start: its agent sees the page being prepared for it.
      if (scope !== PROFILE_SCREEN) this.giveTab(browser, targetId, scope)
      if (message.url && scope !== PROFILE_SCREEN) this.notePrepared(scope, targetId, url)
      this.takeControl(browser, viewer)
      view.pinned = targetId
      await this.refreshCasts(browser)
      this.broadcastState(browser)
      return
    }
    if (message.t === 'closeTab') {
      // The last tab stays: closing it would leave nothing to show or type an address into.
      const visible = this.visibleTabs(browser, scope)
      if (visible.length <= 1 || !visible.includes(message.targetId)) return
      await browser.cdp.send('Target.closeTarget', { targetId: message.targetId })
      return
    }
    // A popup can take focus between a click and its arrival, or while the tab attaches.
    const targetId = viewer.watching
    if (message.watching !== undefined && message.watching !== targetId) return
    const pending = targetId && browser.castQueues.get(targetId)
    if (pending) await pending
    if (viewer.watching !== targetId || !browser.viewers.has(viewer)) return
    const cast = targetId ? browser.casts.get(targetId) : undefined
    if (message.t === 'viewport') {
      if (!cast || !targetId) return
      const size = message.size
      if (cast.viewport?.width === size?.width && cast.viewport?.height === size?.height && cast.viewport?.scale === size?.scale) return
      cast.viewport = size
      cast.revision++
      if (!browser.crashed.has(targetId)) await this.redraw(browser, targetId, cast)
      return
    }
    if (!cast || !targetId) throw new Error('No tab to act on.')
    // Nothing answers in a crashed page: only loading one brings it back.
    if (browser.crashed.has(targetId) && !LOADS.has(message.t)) return
    // A conversation's tab, from the profile's screen: its agent works there, and the hand is
    // taken from its panel. Driven from here, the agent never knew (audit of card #234, n°10).
    if (scope === PROFILE_SCREEN && browser.owners.has(targetId)) {
      throw new BrowserViewRefusal('tab_of_conversation', 'This tab belongs to a conversation: drive it from its panel.')
    }
    // Pointing and scrolling to look do not take the hand: clicks, keys and navigations do.
    if (message.t !== 'wheel' && !(message.t === 'mouse' && message.type === 'mouseMoved')) this.takeControl(browser, viewer)
    const send = (method: string, params: Record<string, unknown> = {}) => browser.cdp.send(method, params, cast.sessionId)
    // Answered once the site responds, which a development server compiling a page may take a minute to do.
    const navigate = (url: string) => browser.cdp.send<{ errorText?: string } | undefined>('Page.navigate', { url }, cast.sessionId, 0)
    // Input is acknowledged once the page handled it, and a click that opens a popup window was
    // never acknowledged (probed on Chromium 155): bounded, and a late answer is no failure.
    const input = (method: string, params: Record<string, unknown>) => withTimeout(send(method, params), INPUT_MS).catch((err: unknown) => {
      if (!(err instanceof Error && err.message === 'timeout')) throw err
    })
    switch (message.t) {
      case 'mouse':
        await input('Input.dispatchMouseEvent', { type: message.type, x: message.x, y: message.y, button: message.button, clickCount: message.clickCount, modifiers: message.modifiers })
        if (message.type === 'mouseReleased') this.reportEditable(browser, cast.sessionId, viewer).catch(ignore)
        return
      case 'wheel':
        await input('Input.dispatchMouseEvent', { type: 'mouseWheel', x: message.x, y: message.y, deltaX: message.deltaX, deltaY: message.deltaY, modifiers: message.modifiers })
        return
      case 'key':
        await input('Input.dispatchKeyEvent', {
          type: message.type,
          key: message.key,
          code: message.code,
          ...(message.text ? { text: message.text, unmodifiedText: message.text } : {}),
          ...(message.keyCode !== undefined ? { windowsVirtualKeyCode: message.keyCode, nativeVirtualKeyCode: message.keyCode } : {}),
          modifiers: message.modifiers,
        })
        return
      case 'text':
        await input('Input.insertText', { text: message.text })
        return
      case 'navigate': {
        // A page that cannot load (refused, unknown host) answers with an error rather than
        // failing: said to the person, who otherwise saw nothing happen.
        const url = addressWithScheme(message.url)
        const result = await navigate(url)
        if (scope !== PROFILE_SCREEN) this.notePrepared(scope, targetId, url)
        if (result?.errorText) throw new BrowserNavigationError(result.errorText)
        return
      }
      case 'home': {
        const home = this.homeOf(browser)
        if (home) await navigate(home)
        return
      }
      case 'history': {
        if (message.action === 'reload') {
          await send('Page.reload')
          return
        }
        if (message.action === 'stop') {
          await send('Page.stopLoading')
          return
        }
        const history = await send('Page.getNavigationHistory') as { currentIndex: number; entries: { id: number }[] }
        const entry = history.entries[history.currentIndex + (message.action === 'back' ? -1 : 1)]
        if (entry) await send('Page.navigateToHistoryEntry', { entryId: entry.id })
        return
      }
    }
  }

  /** A page a person opened in a conversation's browser, for its agent to learn with the next message. */
  private notePrepared(conversationId: string, targetId: string, url: string): void {
    this.note(conversationId, `tab:${targetId}`, `The user opened ${url} in your browser, in a tab of its own: call \`browser_tabs\` to find it and select it before acting there.`)
  }

  private async refusePasskeys(browser: RunningBrowser, sessionId: string, waiting: boolean): Promise<void> {
    try {
      // Every document of the page from now on, and the one already open. Without the Page domain
      // on, a page already open when attached kept loading new documents without it.
      await browser.cdp.send('Page.enable', {}, sessionId)
      await browser.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: REFUSE_PASSKEYS, runImmediately: true }, sessionId)
    } finally {
      if (waiting) await browser.cdp.send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(ignore)
    }
  }

  /** A tab of an agent working in a profile's browser, or a popup one of its tabs opened. */
  private agentTab(browser: RunningBrowser, targetId: string, openerId?: string): boolean {
    for (const filter of browser.filters) {
      if (filter.owned.has(targetId) || (openerId && filter.owned.has(openerId))) return true
    }
    return false
  }

  /** The page a profile's new tabs open on; none for a conversation's own browser. */
  private homeOf(browser: RunningBrowser): string | null {
    if (browser.owner.kind !== 'profile') return null
    return this.db.select({ homeUrl: browserProfiles.homeUrl }).from(browserProfiles).where(eq(browserProfiles.id, browser.owner.profileId)).get()?.homeUrl ?? null
  }

  /**
   * Someone opened the browser to use it. On a profile's screen, a browser showing only the blank
   * tab a launch leaves (`settleTabs`) goes to its home page, as a browser opens. From a
   * conversation's panel, the conversation gets a tab of its own when it has none, on the home
   * page: a shared profile's other tabs are not its own (card #234). Never while an agent works on
   * a profile's screen tab, whose tab that may be.
   */
  private async openIn(browser: RunningBrowser, scope: string, url?: string): Promise<void> {
    const home = this.homeOf(browser)
    // A page for a conversation's own browser (a sign-in its agent asks for): a tab of its own.
    if (browser.owner.kind === 'conversation' && url) {
      const { targetId } = await browser.cdp.send<{ targetId: string }>('Target.createTarget', { url, newWindow: true })
      this.scope(browser, scope).active = targetId
      await this.refreshCasts(browser)
      this.broadcastState(browser)
      return
    }
    if (browser.owner.kind === 'profile' && scope !== PROFILE_SCREEN) {
      // A page to carry over (the one a person kept the sign-ins of) opens whatever tabs exist.
      if (!url && this.visibleTabs(browser, scope).length > 0) return
      const { targetId } = await browser.cdp.send<{ targetId: string }>('Target.createTarget', { url: url ?? home ?? 'about:blank', newWindow: true })
      this.giveTab(browser, targetId, scope)
      this.scope(browser, scope).active = targetId
      await this.refreshCasts(browser)
      this.broadcastState(browser)
      return
    }
    // Conversations' tabs left open, and none of its own: a tab for the person, as a browser opens.
    if (browser.owner.kind === 'profile' && [...browser.tabs.keys()].every((id) => browser.owners.has(id))) {
      await browser.cdp.send('Target.createTarget', { url: home ?? 'about:blank', newWindow: true })
      return
    }
    const tabs = [...browser.tabs.values()]
    const blank = tabs[0]
    if (!home || browser.agents > 0 || tabs.length !== 1 || blank?.url !== 'about:blank' || browser.owners.has(blank.targetId)) return
    const cast = browser.casts.get(blank.targetId)
    if (cast) {
      await browser.cdp.send('Page.navigate', { url: home }, cast.sessionId)
      return
    }
    // Nobody watches it yet: a session of its own for the navigation.
    const { sessionId } = await browser.cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId: blank.targetId, flatten: true })
    try {
      await browser.cdp.send('Page.navigate', { url: home }, sessionId)
    } finally {
      await browser.cdp.send('Target.detachFromTarget', { sessionId }).catch(ignore)
    }
  }

  /**
   * Starts a browser for a person, as the panel's open button does after choosing a profile: from
   * a conversation, with a tab of the conversation's own; else on its home page when it is a
   * profile's showing only its blank launch tab.
   */
  async openFor(owner: BrowserOwner, conversationId?: string, url?: string): Promise<void> {
    const browser = await this.ensure(owner)
    browser.lastActivity = Date.now()
    await this.openIn(browser, conversationId ?? PROFILE_SCREEN, url)
  }

  /**
   * The cookies of a conversation's own browser, values included, for a person keeping its
   * sign-ins in a profile (card #234); null when it does not run.
   */
  async conversationCookies(conversationId: string): Promise<CdpCookie[] | null> {
    const browser = this.running.get(keyOf({ kind: 'conversation', conversationId }))
    if (!browser) return null
    return (await browser.cdp.send<{ cookies: CdpCookie[] }>('Storage.getCookies')).cookies
  }

  /** The page a conversation's own browser shows its views, to open again elsewhere; null when blank or closed. */
  watchedUrl(conversationId: string): string | null {
    const browser = this.running.get(keyOf({ kind: 'conversation', conversationId }))
    if (!browser) return null
    const targetId = this.watchedTarget(browser, conversationId)
    const url = targetId ? browser.tabs.get(targetId)?.url : undefined
    return url && /^https?:/.test(url) ? url : null
  }

  /**
   * The text selected in the page a viewer watches, for their own clipboard: a field's selection
   * when one is focused (never a password's), else the page's.
   */
  private async selectedText(browser: RunningBrowser, viewer: Viewer): Promise<string> {
    const cast = viewer.watching ? browser.casts.get(viewer.watching) : undefined
    if (!cast || !viewer.watching || browser.crashed.has(viewer.watching)) return ''
    const result = await browser.cdp.send<{ result: { value?: unknown } }>('Runtime.evaluate', { expression: SELECTION, returnByValue: true }, cast.sessionId)
    return typeof result.result.value === 'string' ? result.result.value.slice(0, 100_000) : ''
  }

  /**
   * Every cookie of a profile with its value, for an export its owner asked for. Launches the
   * browser if needed; one started only for this closes again.
   */
  async exportCookies(profileId: string): Promise<CdpCookie[]> {
    const owner: BrowserOwner = { kind: 'profile', profileId }
    const started = !this.isRunning(owner)
    const browser = await this.ensure(owner)
    browser.lastActivity = Date.now()
    try {
      return (await browser.cdp.send<{ cookies: CdpCookie[] }>('Storage.getCookies')).cookies
    } finally {
      if (started && browser.viewers.size === 0 && browser.agents === 0) await this.close(owner)
    }
  }

  /**
   * Adds cookies to a profile (an import), by batches; a batch the browser refuses is retried one
   * cookie at a time, to keep the valid ones and count the others. The browser stays open: the
   * sites signed in to are followed from it, and closing it writes the cookies to disk.
   */
  async importCookies(profileId: string, cookies: CdpCookieParam[]): Promise<{ imported: number; skipped: number }> {
    const browser = await this.ensure({ kind: 'profile', profileId })
    browser.lastActivity = Date.now()
    let imported = 0
    for (let start = 0; start < cookies.length; start += 100) {
      const batch = cookies.slice(start, start + 100)
      const whole = await browser.cdp.send('Storage.setCookies', { cookies: batch }).then(() => true, () => false)
      if (whole) {
        imported += batch.length
        continue
      }
      for (const cookie of batch) {
        if (await browser.cdp.send('Storage.setCookies', { cookies: [cookie] }).then(() => true, () => false)) imported++
      }
    }
    return { imported, skipped: cookies.length - imported }
  }

  private broadcastState(browser: RunningBrowser): void {
    // A browser closing, or replaced since: its state is nobody's any more.
    if (browser.viewers.size === 0 || this.running.get(browser.key) !== browser) return
    for (const viewer of browser.viewers) this.sendState(browser, viewer)
  }

  /** What a viewer sees: its scope's tabs, who has the hand there, whether its agent is at work. */
  private sendState(browser: RunningBrowser, viewer: Viewer): void {
    viewer.send({ t: 'state', browser: this.toDto(browser, viewer), watching: viewer.watching })
  }

  /**
   * A browser as a viewer sees it, or with no viewer as lists show it: every tab, each with the
   * conversation it belongs to in a profile's shared browser.
   */
  private toDto(browser: RunningBrowser, viewer: Viewer | null): BrowserDto {
    const scope = viewer?.scope ?? PROFILE_SCREEN
    const conversation = scope === PROFILE_SCREEN ? null : scope
    const view = viewer ? browser.scopes.get(scope) : undefined
    const visible = new Set(this.visibleTabs(browser, scope))
    const titles = new Map<string, string>()
    const titleOf = (conversationId: string) => {
      if (!titles.has(conversationId)) titles.set(conversationId, this.db.select({ title: conversations.title }).from(conversations).where(eq(conversations.id, conversationId)).get()?.title ?? '')
      return titles.get(conversationId) ?? ''
    }
    const tabs = [...browser.tabs.values()].filter((tab) => visible.has(tab.targetId)).map((tab) => {
      if (browser.owner.kind !== 'profile') return tab
      const owner = browser.owners.get(tab.targetId) ?? null
      return { ...tab, conversationId: owner, ...(owner ? { conversationTitle: titleOf(owner) } : {}) }
    })
    const common = {
      startedAt: browser.startedAt,
      activeTargetId: view?.active && visible.has(view.active) ? view.active : null,
      tabs,
      agentConnected: conversation ? browser.agentConversations.has(conversation) : browser.agents > 0,
      agentConversationIds: [...browser.agentConversations.keys()],
      viewers: browser.viewers.size,
      control: view?.control ? (view.control === viewer ? 'mine' as const : 'other' as const) : null,
      agentActive: this.agentActive(browser, conversation),
    }
    if (browser.owner.kind === 'profile') {
      const row = this.db
        .select({ name: browserProfiles.name, projectId: browserProfiles.projectId })
        .from(browserProfiles)
        .where(eq(browserProfiles.id, browser.owner.profileId))
        .get()
      return { ...common, conversationId: null, conversationTitle: '', profile: { id: browser.owner.profileId, name: row?.name ?? '' }, projectId: row?.projectId ?? null }
    }
    const row = this.db
      .select({ title: conversations.title, projectId: conversations.projectId })
      .from(conversations)
      .where(eq(conversations.id, browser.owner.conversationId))
      .get()
    return { ...common, conversationId: browser.owner.conversationId, conversationTitle: row?.title ?? '', profile: null, projectId: row?.projectId ?? null }
  }
}

/**
 * Detached browser work (screencast switches, idle closes) must never reject unhandled: that would
 * stop the daemon.
 */
function ignore(): void {}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function labelOf(owner: BrowserOwner): string {
  return owner.kind === 'profile' ? `browser of profile ${owner.profileId}` : `browser of conversation ${owner.conversationId}`
}

/** Why a browser that did start could not be set up, once it is gone: it stopped by itself, or never answered. */
function setupFailure(engine: string, { child, output }: Chromium, err: unknown): BrowserLaunchError {
  if (err instanceof BrowserLaunchError) return err
  if (err instanceof CdpTimeout) return new BrowserLaunchError('start_timeout', `The browser started but did not answer (${engine}).`)
  return launchFailure(engine, { code: child.exitCode, signal: child.signalCode }, output())
}

/** The part of a text that fits a WebSocket close reason, 123 bytes; `ws` throws past them. */
function closeReason(text: string): string {
  let reason = text.slice(0, 123)
  while (Buffer.byteLength(reason) > 123) reason = reason.slice(0, -1)
  return reason
}

/** A site that does not answer is its own failure, as Chromium would put it, not the browser's. */
async function navigateTo(cdp: CdpConnection, url: string, sessionId: string): Promise<{ errorText?: string }> {
  return cdp.send<{ errorText?: string }>('Page.navigate', { url }, sessionId).catch((err: unknown) => {
    if (err instanceof CdpTimeout) return { errorText: 'net::ERR_TIMED_OUT' }
    throw err
  })
}

/**
 * Screencast frames as large as the page is laid out (a fitted viewport at its pixel ratio), or the
 * former 1600 by 1200 cap for a page left at its own size.
 */
function screencastOptions(cast: Cast): Record<string, unknown> {
  const size = cast.viewport
  return {
    format: 'jpeg',
    quality: 70,
    maxWidth: size ? Math.ceil(size.width * size.scale) : 1600,
    maxHeight: size ? Math.ceil(size.height * size.scale) : 1200,
  }
}

/** A CDP message read on its way through the proxy; null when it is not JSON. */
function parseMessage(text: string): { id?: number; method?: string; params?: Record<string, unknown>; sessionId?: string } | null {
  try {
    const value = JSON.parse(text) as unknown
    return value && typeof value === 'object' ? value as { id?: number; method?: string; params?: Record<string, unknown>; sessionId?: string } : null
  } catch {
    return null
  }
}

/** A DevTools call to a browser that hangs must not hold a close forever. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([promise, delay(ms).then(() => { throw new Error('timeout') })])
}

/** A 32-byte key kept in a file, created on first use; shared by token-signing services. */
export function loadKey(path: string): Buffer {
  if (existsSync(path)) {
    const key = Buffer.from(readFileSync(path, 'utf8').trim(), 'hex')
    if (key.length === 32) return key
  }
  const key = randomBytes(32)
  try {
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, key.toString('hex'), { mode: 0o600 })
  } catch {
    // Read-only data directory: keep the key in memory for this process.
  }
  return key
}
