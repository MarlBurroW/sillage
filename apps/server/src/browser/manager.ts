import { spawn, type ChildProcess } from 'node:child_process'
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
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
import { resolveBinary } from '../agents/cli-binary.js'
import type { Config } from '../config.js'
import { processOrigins } from '../services/origins.js'
import { AgentTabFilter } from './agent-filter.js'
import { CdpConnection } from './cdp.js'
import { BrowserInstall, type BrowserEngine } from './engine.js'
import { FaviconStore } from './favicons.js'
import { BrowserHistory } from './history.js'
import { profileReachable } from './profile-agents.js'
import { BrowserSiteKeeper } from './sites.js'
import type { BrowserSigninRequests } from './signin-requests.js'

/** Each browser costs a few hundred MB; past this, a new one is refused with an explanation. */
const MAX_BROWSERS = 6
/** Closed after this long with neither the agent connected nor anyone watching. */
const IDLE_MS = 10 * 60_000
const LAUNCH_TIMEOUT_MS = 20_000
/** Path prefix of the agent's CDP proxy; authenticated by its token, not a session cookie. */
export const BROWSER_CDP_PREFIX = '/api/browser-cdp/'

/**
 * A launch refused or failed, with a code the interface words in its own language; the English
 * message reaches agents, through Playwright's error.
 */
export class BrowserLaunchError extends Error {
  constructor(readonly code: 'too_many_browsers' | 'no_engine' | 'engine_exited' | 'start_timeout', message: string) {
    super(message)
  }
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

async function readCookies(browser: RunningBrowser): Promise<BrowserCookie[]> {
  const { cookies } = await browser.cdp.send<{ cookies: BrowserCookie[] }>('Storage.getCookies')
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
  /** Size a viewer driving it from a narrow view asked it to be laid out at. */
  viewport: { width: number; height: number; scale: number } | null
}

/** An agent's live connection, which a tab can join without it reconnecting. */
interface AgentLink {
  conversationId: string
  /** Announces a tab of its conversation to the agent: Playwright MCP adds it to its list. */
  adopt: (targetId: string) => void
}

/** A view waiting for a browser of its key to run, joined as soon as one starts. */
interface WaitingView {
  conversationId?: string
  reset?: () => void
  attach: (browser: RunningBrowser) => void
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
  /** Cast changes run one after the other: concurrent ones started two screencasts of one tab. */
  castQueue: Promise<void>
  /**
   * While auto-attach is being turned on at launch: the pages it attaches then (already open, so
   * not held) are told apart from the daemon's own later attaches, which register nothing.
   */
  attachingExisting: boolean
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
  /** Sites followed in profiles: their scheduled visits and checks. Started by `main.ts`. */
  readonly sites: BrowserSiteKeeper
  /** Pages people opened in profiles, for the address bar's suggestions. */
  readonly history: BrowserHistory
  /** Site icons for tabs and lists. */
  readonly favicons: FaviconStore
  private readonly running = new Map<string, RunningBrowser>()
  private readonly launching = new Map<string, Promise<RunningBrowser>>()
  /** Live agent connections per conversation, dropped when its browser changes. */
  private readonly agentClients = new Map<string, Set<{ client: AgentClient }>>()
  /** What each conversation's agent should learn with its next message, by kind and tab (card #234). */
  private readonly notes = new Map<string, Map<string, string>>()
  /** Per browser and conversation: shows the agent idle again once its commands stop. */
  private readonly idleTimers = new Map<string, NodeJS.Timeout>()
  /** Views of a browser not running yet, joined to it as soon as it starts, whoever starts it. */
  private readonly waiting = new Map<string, Set<WaitingView>>()
  private readonly key: Buffer
  /** Desktop user agent per engine binary, learnt once from the engine itself. */
  private readonly userAgents = new Map<string, Promise<string>>()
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
  /** Whether some project or the instance has the family on; set by `main.ts`, absent in tests. */
  familyWanted: (() => boolean) | null = null
  /** Agents' requests that the user sign in to a site; set by `main.ts`, absent in tests. */
  signins: BrowserSigninRequests | null = null

  constructor(private readonly db: Db, private readonly config: Config) {
    const root = join(config.paths.data, 'browser')
    this.install = new BrowserInstall(root, () => {
      for (const listener of this.toolsReadyListeners) listener()
    })
    this.sites = new BrowserSiteKeeper(db, this)
    this.history = new BrowserHistory(db)
    this.favicons = new FaviconStore(join(root, 'favicons'))
    this.key = loadKey(join(root, 'key'))
    this.sweeper = setInterval(() => this.sweep(), 60_000)
    this.sweeper.unref()
    // Watched browsers get their titles refreshed for the tab list.
    this.titles = setInterval(() => {
      for (const browser of this.running.values()) {
        if (browser.viewers.size > 0) this.refreshTabs(browser).then((changed) => { if (changed) this.broadcastState(browser) }).catch(ignore)
      }
    }, 2000)
    this.titles.unref()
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
        args: [entry, '--cdp-endpoint', endpoint, '--output-dir', join(this.root, 'output', conversationId)],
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
    this.install.install({ engine: false }).catch(() => { this.autoInstallFailedAt = Date.now() })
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
    const result = await browser.cdp.send<{ targetInfos: { targetId: string; type: string; url: string; title: string }[] }>('Target.getTargets').catch(() => null)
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

    this.ensure(owner).then((running) => {
      if (closed) return
      browser = running
      if (filter) running.filters.add(filter)
      running.links.add(link)
      const remote = new WebSocket(running.endpoint)
      upstream = remote
      remote.addEventListener('open', () => {
        counted = true
        running.agents++
        running.agentConversations.set(conversationId, (running.agentConversations.get(conversationId) ?? 0) + 1)
        running.lastActivity = Date.now()
        this.broadcastState(running)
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
        finish()
        client.close(1000, 'browser_closed')
      })
      remote.addEventListener('error', () => client.close(1011, 'browser_unreachable'))
    }).catch((err: unknown) => {
      // The reason reaches Playwright's error, so the agent can relay it.
      const reason = err instanceof Error ? err.message : String(err)
      client.close(1011, reason.slice(0, 120))
      finish()
    })

    return {
      receive: (text) => {
        if (closed) return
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
    // Asked for by this person: opened on its home page like a profile's own screen.
    let opening = owner.kind === 'profile'
    const launchFailed = (err: unknown) => send({ t: 'error', code: err instanceof BrowserLaunchError ? err.code : 'browser_launch_failed', message: err instanceof Error ? err.message : String(err) })
    const attach = (browser: RunningBrowser) => {
      if (detached || browser.viewers.has(viewer)) return
      browser.viewers.add(viewer)
      browser.lastActivity = Date.now()
      this.sendState(browser, viewer)
      this.refreshCasts(browser).then(() => (opening ? this.openIn(browser, scope) : undefined)).catch(ignore)
    }
    viewer.waiting = { conversationId: viewer.conversationId, reset, attach }
    const initial = this.running.get(key)
    if (initial) {
      attach(initial)
    } else {
      send({ t: 'state', browser: null, watching: null })
      this.wait(key, viewer.waiting)
      if (owner.kind === 'profile') this.ensure(target).catch(launchFailed)
    }
    return {
      handle: async (message) => {
        const browser = this.running.get(key) ?? null
        if (!browser) {
          if (message.t === 'open') {
            opening = true
            await this.ensure(target).catch(launchFailed)
            return
          }
          send({ t: 'error', code: 'browser_closed', message: 'This browser is not open.' })
          return
        }
        browser.viewers.add(viewer)
        browser.lastActivity = Date.now()
        if (message.t === 'open') {
          await this.openIn(browser, scope).catch(launchFailed)
          return
        }
        if (message.t === 'copy') {
          send({ t: 'clipboard', text: await this.selectedText(browser, viewer).catch(() => '') })
          return
        }
        await this.handle(browser, message, viewer).catch((err: unknown) => {
          const code = err instanceof BrowserNavigationError ? 'navigation_failed' : err instanceof BrowserViewRefusal ? err.code : 'browser_command_failed'
          send({ t: 'error', code, message: err instanceof Error ? err.message : String(err) })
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

  /**
   * Closes a browser cleanly: asked to quit over DevTools before any signal. A headless Chromium
   * stopped by SIGTERM lost all its cookies, persistent ones included (card #215 probe);
   * `Browser.close` writes them first.
   */
  async close(owner: BrowserOwner): Promise<void> {
    const key = keyOf(owner)
    const browser = this.running.get(key)
    if (!browser) return
    this.running.delete(key)
    // Its views wait for the next browser of theirs: opened again, or another profile chosen.
    for (const viewer of browser.viewers) {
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
    // The sites signed in to during this run are followed from the cookies it leaves.
    if (owner.kind === 'profile') {
      const cookies = await withTimeout(readCookies(browser), 3000).catch(() => null)
      if (cookies) await this.sites.discover(owner.profileId, cookies).catch(ignore)
    }
    await withTimeout(browser.cdp.send('Browser.close'), 3000).catch(ignore)
    browser.cdp.close()
    // Wait for Chromium to exit before removing a profile: it writes there until the end.
    await stopProcess(browser.process)
    if (owner.kind === 'conversation') await rm(browser.profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  }

  /**
   * Closed by a person, from a panel, a profile's screen or Services: the agents that worked there
   * learn it with their next message, rather than finding a fresh, empty browser without a word
   * (audit of card #234, n°4).
   */
  async closeByPerson(owner: BrowserOwner): Promise<void> {
    const browser = this.running.get(keyOf(owner))
    if (browser) {
      const profile = owner.kind === 'profile'
      for (const conversationId of new Set([...browser.agentSeen.keys(), ...browser.agentConversations.keys()])) {
        this.note(conversationId, 'closed', profile
          ? 'The user closed the browser of the profile you were working in: your tabs there are gone. Your next `sillage-browser` call opens it again, still signed in.'
          : 'The user closed your browser: its tabs, and any sign-in made in it, are gone. Your next `sillage-browser` call starts a fresh one.')
      }
    }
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
      const navigation = await browser.cdp.send<{ errorText?: string }>('Page.navigate', { url }, sessionId)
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
      const navigation = await browser.cdp.send<{ errorText?: string }>('Page.navigate', { url }, sessionId)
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

  async shutdown(): Promise<void> {
    this.sites.stop()
    if (this.sweeper) clearInterval(this.sweeper)
    if (this.titles) clearInterval(this.titles)
    await Promise.all([...this.running.values()].map((browser) => this.close(browser.owner)))
  }

  private sweep(): void {
    const now = Date.now()
    for (const browser of this.running.values()) {
      if (browser.agents === 0 && browser.viewers.size === 0 && now - browser.lastActivity > IDLE_MS) this.close(browser.owner).catch(ignore)
    }
    this.sweepProfiles().catch(ignore)
    // A family switched on in settings gets its MCP server within a minute, before any session asks.
    if (!this.install.mcpEntry() && this.install.engine() && this.familyWanted?.()) this.ensureTools()
  }

  /**
   * Profiles whose row is gone, deleted with their project or account: close their browser and
   * remove their directory. Rows cascade in the database; nothing else would reach the disk.
   */
  async sweepProfiles(): Promise<void> {
    const known = new Set(this.db.select({ id: browserProfiles.id }).from(browserProfiles).all().map((row) => row.id))
    for (const browser of [...this.running.values()]) {
      if (browser.owner.kind === 'profile' && !known.has(browser.owner.profileId)) await this.close(browser.owner)
    }
    const dir = join(this.root, 'persistent')
    const entries = await readdir(dir).catch(() => [] as string[])
    for (const name of entries) {
      if (!known.has(name) && !this.launching.has(`profile:${name}`)) await rm(join(dir, name), { recursive: true, force: true, maxRetries: 3 }).catch(ignore)
    }
  }

  private ensure(owner: BrowserOwner): Promise<RunningBrowser> {
    const key = keyOf(owner)
    const running = this.running.get(key)
    if (running) return Promise.resolve(running)
    const pending = this.launching.get(key)
    if (pending) return pending
    const launch = this.launch(owner).finally(() => this.launching.delete(key))
    this.launching.set(key, launch)
    return launch
  }

  private async launch(owner: BrowserOwner): Promise<RunningBrowser> {
    if (this.running.size >= MAX_BROWSERS) {
      throw new BrowserLaunchError('too_many_browsers', `Too many browsers are open (${MAX_BROWSERS}). Close one from Services before opening another.`)
    }
    const engine = this.install.engine()
    if (!engine) throw new BrowserLaunchError('no_engine', 'No browser engine is installed. An administrator can install one under Settings › Agent tools.')

    let projectId: string | null
    let profile: string
    let extra: string[] = []
    let origin: string | null = null
    if (owner.kind === 'conversation') {
      const conversation = this.db.select({ projectId: conversations.projectId }).from(conversations).where(eq(conversations.id, owner.conversationId)).get()
      if (!conversation) throw new Error('Unknown conversation.')
      projectId = conversation.projectId
      origin = owner.conversationId
      profile = join(this.root, 'profiles', owner.conversationId)
      await rm(profile, { recursive: true, force: true })
      await mkdir(profile, { recursive: true })
      extra = profileArgs(await this.desktopUserAgent(engine))
    } else {
      const row = this.db.select({ projectId: browserProfiles.projectId }).from(browserProfiles).where(eq(browserProfiles.id, owner.profileId)).get()
      if (!row) throw new Error('Unknown browser profile.')
      projectId = row.projectId
      profile = await this.prepareProfile(owner.profileId)
      extra = profileArgs(await this.desktopUserAgent(engine))
    }

    const env = { ...process.env, ...processOrigins(this.config.paths.data).environment(projectId, origin) }
    const key = keyOf(owner)
    const started = await startEngine(engine, profile, extra, env, `sillage-browser-${key.replace(/[^a-z0-9]/gi, '').slice(0, 15)}`)
    const { child, endpoint } = started
    const cdp = await CdpConnection.open(endpoint)
    const browser: RunningBrowser = {
      owner,
      key,
      process: child,
      profile,
      endpoint,
      cdp,
      startedAt: Date.now(),
      tabs: new Map(),
      openers: new Map(),
      internal: new Set(),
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
      castQueue: Promise.resolve(),
      attachingExisting: false,
      lastActivity: Date.now(),
    }
    cdp.on('event', (method: string, params: Record<string, unknown>, sessionId: string | null) => this.onEvent(browser, method, params, sessionId))
    cdp.on('close', () => { if (this.running.get(key) === browser) this.close(owner).catch(ignore) })
    child.once('exit', () => { if (this.running.get(key) === browser) this.close(owner).catch(ignore) })
    this.running.set(key, browser)
    await cdp.send('Target.setDiscoverTargets', { discover: true })
    // Every page, existing or new, held at its start until its passkey requests are refused.
    browser.attachingExisting = true
    await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true })
    browser.attachingExisting = false
    if (owner.kind === 'profile') {
      this.db.update(browserProfiles).set({ lastUsedAt: Date.now() }).where(eq(browserProfiles.id, owner.profileId)).run()
      await this.settleTabs(browser).catch(ignore)
    }
    for (const entry of [...(this.waiting.get(key) ?? [])]) entry.attach(browser)
    this.waiting.delete(key)
    return browser
  }

  /**
   * The engine's own user agent without `HeadlessChrome`, read once from a throwaway headless
   * launch rather than composed: the platform part differs per OS and Windows engines do not
   * report their version on the command line. Cached per binary and modification time, so an
   * engine update is picked up.
   */
  private desktopUserAgent(engine: BrowserEngine): Promise<string> {
    let stamp = 0
    try {
      stamp = statSync(engine.path).mtimeMs
    } catch {
      // Unreadable: fall back to the path alone.
    }
    const cacheKey = `${engine.path}:${stamp}`
    const cached = this.userAgents.get(cacheKey)
    if (cached) return cached
    const learn = (async () => {
      const dir = await mkdtemp(join(this.root, 'ua-'))
      try {
        const { child, endpoint } = await startEngine(engine, dir, [], process.env, `sillage-browser-ua-${randomBytes(3).toString('hex')}`)
        const cdp = await CdpConnection.open(endpoint)
        try {
          const version = await cdp.send<{ userAgent: string }>('Browser.getVersion')
          return version.userAgent.replace('HeadlessChrome/', 'Chrome/')
        } finally {
          await withTimeout(cdp.send('Browser.close'), 3000).catch(ignore)
          cdp.close()
          await stopProcess(child)
        }
      } finally {
        await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(ignore)
      }
    })()
    this.userAgents.set(cacheKey, learn)
    learn.catch(() => this.userAgents.delete(cacheKey))
    return learn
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
      if (!known && info.openerId) {
        browser.openers.set(info.targetId, info.openerId)
        // A popup belongs where its opener does: a sign-in window opened from a conversation's tab
        // is that conversation's, its agent's too.
        const conversationId = browser.owners.get(info.openerId)
        if (conversationId) this.giveTab(browser, info.targetId, conversationId)
        // Followed even where a person picked the opener: they would keep looking at a page waiting for it.
        for (const view of browser.scopes.values()) if (view.pinned === info.openerId) view.pinned = info.targetId
      }
      // A new tab or a navigation: the views of the tab's conversation follow it.
      if (!known || known.url !== info.url) this.scope(browser, this.scopeOfTab(browser, info.targetId)).active = info.targetId
      // Agents' tabs are tracked too, though never recorded: a later event at the same address (its
      // session detaching as the agent leaves, its filter gone) must not record it then.
      if (browser.owner.kind === 'profile' && browser.recorded.get(info.targetId) !== info.url) {
        browser.recorded.set(info.targetId, info.url)
        // A title unchanged since the previous address is still that page's: the new one's comes
        // later, through the poll. Unless the poll already saw this address, and its title with it.
        const stale = known !== undefined && known.url !== info.url && info.title === known.title
        if (!this.agentTab(browser, info.targetId, info.openerId)) this.history.record(browser.owner.profileId, info.url, stale ? '' : info.title)
      }
      browser.lastActivity = Date.now()
      this.refreshCasts(browser).catch(ignore)
      this.broadcastState(browser)
      return
    }
    if (method === 'Target.targetDestroyed') {
      const targetId = params.targetId as string
      browser.recorded.delete(targetId)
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
      if (method === 'Page.frameStoppedLoading' && found.cast.viewport) this.applyViewport(browser, found.cast).catch(ignore)
      return
    }
    if (method === 'Page.screencastFrame' && sessionId) {
      const found = this.castOfSession(browser, sessionId)
      if (!found) return
      const frame = params as { data: string; sessionId: number; metadata: { deviceWidth: number; deviceHeight: number } }
      browser.cdp.send('Page.screencastFrameAck', { sessionId: frame.sessionId }, sessionId).catch(ignore)
      for (const viewer of browser.viewers) {
        if (viewer.watching === found.targetId) viewer.send({ t: 'frame', data: frame.data, width: frame.metadata.deviceWidth, height: frame.metadata.deviceHeight })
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

  /**
   * Screencasts the tabs viewers watch, one cast per tab whoever watches it, and stops the others.
   * A viewer whose tab changed gets the new state and the page as it is. Queued per browser: run
   * concurrently, two events started two screencasts of one tab.
   */
  private refreshCasts(browser: RunningBrowser): Promise<void> {
    browser.castQueue = browser.castQueue.then(() => this.syncCasts(browser)).catch(ignore)
    return browser.castQueue
  }

  private async syncCasts(browser: RunningBrowser): Promise<void> {
    if (this.running.get(browser.key) !== browser) return
    const wanted = new Set<string>()
    const moved: Viewer[] = []
    for (const viewer of browser.viewers) {
      const target = this.watchedTarget(browser, viewer.scope)
      if (target) wanted.add(target)
      if (viewer.watching !== target) {
        viewer.watching = target
        moved.push(viewer)
      }
    }
    for (const targetId of [...browser.casts.keys()]) if (!wanted.has(targetId)) await this.stopCast(browser, targetId)
    for (const targetId of wanted) if (!browser.casts.has(targetId)) await this.startCast(browser, targetId).catch(ignore)
    for (const viewer of moved) {
      this.sendState(browser, viewer)
      const cast = viewer.watching ? browser.casts.get(viewer.watching) : undefined
      if (!cast || !viewer.watching) continue
      viewer.send({ t: 'loading', value: cast.loading })
      await this.sendStill(browser, viewer.watching, [viewer]).catch(ignore)
    }
  }

  /**
   * Each step is bounded: casts run one after the other, and a command a page never answers (a
   * screenshot of a tab that stopped drawing) held every later view change behind it.
   */
  private async startCast(browser: RunningBrowser, targetId: string): Promise<void> {
    // To the front, as a click on a tab does: a tab behind another in its window draws nothing.
    // Sillage opens tabs in windows of their own, but a page's `target=_blank` shares its opener's.
    await withTimeout(browser.cdp.send('Target.activateTarget', { targetId }), CAST_STEP_MS).catch(ignore)
    const { sessionId } = await withTimeout(browser.cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true }), CAST_STEP_MS)
    // A new tab starts idle; page events say when it loads.
    const cast: Cast = { sessionId, loading: false, viewport: null }
    browser.casts.set(targetId, cast)
    await withTimeout(browser.cdp.send('Page.enable', {}, sessionId), CAST_STEP_MS).catch(ignore)
    await withTimeout(browser.cdp.send('Page.startScreencast', screencastOptions(cast), sessionId), CAST_STEP_MS).catch(ignore)
  }

  /**
   * A still page sends no frame until it repaints: its current state, captured once the size it
   * was just given has taken effect, with the page's own size (scrollbar included, as captured):
   * the layout metrics give device pixels for a moment after an emulated scale.
   */
  private async sendStill(browser: RunningBrowser, targetId: string, viewers: Iterable<Viewer>): Promise<void> {
    const cast = browser.casts.get(targetId)
    if (!cast) return
    const { sessionId } = cast
    await withTimeout(browser.cdp.send('Runtime.evaluate', { expression: NEXT_FRAMES, awaitPromise: true }, sessionId), 1000).catch(ignore)
    const shot = await withTimeout(browser.cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'jpeg', quality: 70 }, sessionId), CAST_STEP_MS)
    const size = await withTimeout(browser.cdp.send<{ result: { value?: unknown } }>('Runtime.evaluate', { expression: '[innerWidth, innerHeight]', returnByValue: true }, sessionId), CAST_STEP_MS)
    const [width, height] = Array.isArray(size.result.value) ? size.result.value as [number, number] : [cast.viewport?.width ?? 1280, cast.viewport?.height ?? 800]
    if (browser.casts.get(targetId) !== cast) return
    for (const viewer of viewers) if (viewer.watching === targetId) viewer.send({ t: 'frame', data: shot.data, width, height })
  }

  private async stopCast(browser: RunningBrowser, targetId: string): Promise<void> {
    const cast = browser.casts.get(targetId)
    if (!cast) return
    browser.casts.delete(targetId)
    // A narrowed page would stay narrow for the agent once nobody watches it.
    if (cast.viewport) await withTimeout(browser.cdp.send('Emulation.clearDeviceMetricsOverride', {}, cast.sessionId), CAST_STEP_MS).catch(ignore)
    await withTimeout(browser.cdp.send('Page.stopScreencast', {}, cast.sessionId), CAST_STEP_MS).catch(ignore)
    await withTimeout(browser.cdp.send('Target.detachFromTarget', { sessionId: cast.sessionId }), CAST_STEP_MS).catch(ignore)
  }

  /**
   * Lays a watched page out at the size a viewer driving it asked for, or back at its own. A narrow
   * desktop window to the site (`mobile: false`), consistent with the desktop user agent:
   * responsive sites adapt. Set again once the screencast runs: frames of a tab attached with the
   * size already set kept the page drawn at its former scale in a corner, until something
   * repainted (probed on Chromium 159 with a fractional scale).
   */
  private async applyViewport(browser: RunningBrowser, cast: Cast): Promise<void> {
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
  private async handle(browser: RunningBrowser, message: BrowserClientMessage, viewer: Viewer): Promise<void> {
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
      this.broadcastState(browser)
      return
    }
    if (message.t === 'viewport') {
      const targetId = viewer.watching
      const cast = targetId ? browser.casts.get(targetId) : undefined
      if (!cast || !targetId) return
      cast.viewport = message.size
      await this.applyViewport(browser, cast)
      // Frames at the new size: a page fitted to a large view must not arrive shrunk to 1600 pixels.
      await browser.cdp.send('Page.stopScreencast', {}, cast.sessionId).catch(() => {})
      await browser.cdp.send('Page.startScreencast', screencastOptions(cast), cast.sessionId)
      await this.sendStill(browser, targetId, browser.viewers)
      return
    }
    if (message.t === 'newTab') {
      const url = message.url ? addressWithScheme(message.url) : this.homeOf(browser) ?? 'about:blank'
      const { targetId } = await browser.cdp.send<{ targetId: string }>('Target.createTarget', { url, newWindow: true })
      // The conversation's from the start: its agent sees the page being prepared for it.
      if (scope !== PROFILE_SCREEN) this.giveTab(browser, targetId, scope)
      if (message.url && scope !== PROFILE_SCREEN) this.notePrepared(scope, targetId, url)
      view.pinned = targetId
      this.takeControl(browser, viewer)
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
    await this.refreshCasts(browser)
    const targetId = viewer.watching
    const cast = targetId ? browser.casts.get(targetId) : undefined
    if (!cast || !targetId) throw new Error('No tab to act on.')
    // A conversation's tab, from the profile's screen: its agent works there, and the hand is
    // taken from its panel. Driven from here, the agent never knew (audit of card #234, n°10).
    if (scope === PROFILE_SCREEN && browser.owners.has(targetId)) {
      throw new BrowserViewRefusal('tab_of_conversation', 'This tab belongs to a conversation: drive it from its panel.')
    }
    // Pointing and scrolling to look do not take the hand: clicks, keys and navigations do.
    if (message.t !== 'wheel' && !(message.t === 'mouse' && message.type === 'mouseMoved')) this.takeControl(browser, viewer)
    const send = (method: string, params: Record<string, unknown> = {}) => browser.cdp.send(method, params, cast.sessionId)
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
        const result = await send('Page.navigate', { url }) as { errorText?: string } | undefined
        if (scope !== PROFILE_SCREEN) this.notePrepared(scope, targetId, url)
        if (result?.errorText) throw new BrowserNavigationError(result.errorText)
        return
      }
      case 'home': {
        const home = this.homeOf(browser)
        if (home) await send('Page.navigate', { url: home })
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
    await this.refreshCasts(browser)
    const cast = viewer.watching ? browser.casts.get(viewer.watching) : undefined
    if (!cast) return ''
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
    viewer.send({ t: 'state', browser: this.toDto(browser, viewer), watching: this.watchedTarget(browser, viewer.scope) })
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
 * Starts Chromium on a user data directory and waits for its DevTools endpoint. Outside Sillage's
 * cgroup on Linux, like other heavy jobs: Chromium's memory must not count against the daemon's
 * limit and throttle every session. `--scope` execs the command, so the child is Chromium itself.
 */
async function startEngine(engine: BrowserEngine, profile: string, extra: string[], env: NodeJS.ProcessEnv, unit: string): Promise<{ child: ChildProcess; endpoint: string }> {
  const args = [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=Translate,MediaRouter,OptimizationHints',
    '--window-size=1280,800',
    '--password-store=basic',
    '--use-mock-keychain',
    ...extra,
    'about:blank',
  ]
  // A previous run of a kept profile leaves its port file behind: never read a stale endpoint.
  const portFile = join(profile, 'DevToolsActivePort')
  await rm(portFile, { force: true })
  const systemdRun = process.platform === 'linux' && process.env.XDG_RUNTIME_DIR ? resolveBinary('systemd-run') : null
  const child = systemdRun
    ? spawn(systemdRun, ['--user', '--scope', '--quiet', '--collect', `--unit=${unit}-${randomBytes(3).toString('hex')}`, '--', engine.path, ...args], { env, stdio: 'ignore' })
    : spawn(engine.path, args, { env, stdio: 'ignore', windowsHide: true })
  let exited = false
  child.once('exit', () => { exited = true })
  child.once('error', () => { exited = true })

  for (const started = Date.now(); Date.now() - started < LAUNCH_TIMEOUT_MS && !exited; await delay(100)) {
    const content = await readFile(portFile, 'utf8').catch(() => '')
    const [port, path] = content.trim().split('\n')
    if (port && path) return { child, endpoint: `ws://127.0.0.1:${port}${path}` }
  }
  child.kill()
  throw exited
    ? new BrowserLaunchError('engine_exited', `The browser engine exited at launch (${engine.path}).`)
    : new BrowserLaunchError('start_timeout', 'The browser did not start in time.')
}

/**
 * Detached browser work (screencast switches, idle closes) must never reject unhandled: that would
 * stop the daemon. A failed switch only leaves the view on its previous frame.
 */
function ignore(): void {}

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

async function stopProcess(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
  // Usually already quitting after `Browser.close`; give it the time to write its profile.
  const quit = await Promise.race([exited.then(() => true), delay(5000).then(() => false)])
  if (quit) return
  child.kill()
  const settled = await Promise.race([exited.then(() => true), delay(5000).then(() => false)])
  if (!settled) {
    child.kill('SIGKILL')
    await Promise.race([exited, delay(2000)])
  }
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
