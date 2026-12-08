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

interface Viewer {
  send: (message: BrowserServerMessage) => void
  /** Set when watching through a conversation, whose browser may change under it. */
  conversationId?: string
  /** Drops the view so it reconnects to the conversation's current browser. */
  reset?: () => void
  /** How it waits for its browser when none runs: at first, and again after a close. */
  waiting?: WaitingView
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
  /** The tab the agent touched last; the live view follows it unless a viewer picked another. */
  activeTargetId: string | null
  agents: number
  /** Tab filters of the agents in a profile's browser: what their tabs are, kept out of its history. */
  filters: Set<AgentTabFilter>
  /**
   * Tabs a person opened or drove from a conversation's panel, handed to that conversation's agent:
   * in a profile's shared browser it sees them though it did not open them (a page prepared for it,
   * signed in), and they stay open when it leaves, the person's still.
   */
  handed: Map<string, string>
  /** An agent's own tabs kept across a reconnection of its session, closed when it leaves for good. */
  carried: Map<string, string>
  /**
   * Last address the navigation events gave per tab, recorded in the history unless the tab is an
   * agent's. Kept apart from `tabs`, which the title poll also updates: a navigation event the poll
   * got ahead of must still be recorded.
   */
  recorded: Map<string, string>
  /** Agent connections per conversation: several sessions share a profile's browser. */
  agentConversations: Map<string, number>
  viewers: Set<Viewer>
  /** Viewer's explicit choice; null follows the agent. */
  pinnedTargetId: string | null
  /** Target and flat session currently screencast. */
  cast: { targetId: string; sessionId: string } | null
  /** Size a viewer driving from a narrow screen asked the watched page to be laid out at. */
  viewport: { width: number; height: number; scale: number } | null
  /** The watched tab is loading a page. */
  loading: boolean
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

/** An address as typed: `https://` added when it has no scheme. */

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
  /**
   * Live agent connections per conversation, dropped when its browser changes; `reconnect` drops
   * one keeping its tabs, for it to come back seeing a tab handed to it.
   */
  private readonly agentClients = new Map<string, Set<{ client: AgentClient; reconnect: () => void }>>()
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
    return browsers.map((browser) => this.toDto(browser))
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
   * sees only its own tabs (`AgentTabFilter`), and those close when it disconnects: nobody else
   * could see or close them.
   */
  attachAgent(conversationId: string, client: AgentClient): { receive: (text: string) => void; detach: () => void } {
    const owner = this.agentOwner(conversationId)
    let browser: RunningBrowser | null = null
    // Besides its own tabs: those handed to its session, and its own kept across a reconnection.
    const filter = owner.kind === 'profile'
      ? new AgentTabFilter((targetId) => browser?.handed.get(targetId) === conversationId || browser?.carried.get(targetId) === conversationId)
      : null
    const queued: string[] = []
    let upstream: WebSocket | null = null
    let counted = false
    let closed = false
    let keepTabs = false
    const entry = { client, reconnect: () => { keepTabs = true } }
    const clients = this.agentClients.get(conversationId) ?? new Set<{ client: AgentClient; reconnect: () => void }>()
    clients.add(entry)
    this.agentClients.set(conversationId, clients)

    const toBrowser = (text: string) => {
      if (upstream?.readyState === WebSocket.OPEN) upstream.send(text)
      else queued.push(text)
    }
    const finish = () => {
      if (closed) return
      closed = true
      clients.delete(entry)
      if (clients.size === 0) this.agentClients.delete(conversationId)
      upstream?.close()
      if (!browser) return
      if (counted) {
        browser.agents = Math.max(0, browser.agents - 1)
        const left = (browser.agentConversations.get(conversationId) ?? 1) - 1
        if (left > 0) browser.agentConversations.set(conversationId, left)
        else browser.agentConversations.delete(conversationId)
      }
      browser.lastActivity = Date.now()
      if (filter) {
        browser.filters.delete(filter)
        for (const targetId of filter.owned) {
          // Tabs handed to it stay, the person's. Its own close (nobody else sees them), unless it
          // is only reconnecting: then they wait for it.
          if (browser.handed.get(targetId) === conversationId) continue
          if (keepTabs) {
            browser.carried.set(targetId, conversationId)
            continue
          }
          browser.carried.delete(targetId)
          browser.cdp.send('Target.closeTarget', { targetId }).catch(ignore)
        }
      }
      this.broadcastState(browser)
    }

    this.ensure(owner).then((running) => {
      if (closed) return
      browser = running
      if (filter) running.filters.add(filter)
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
          client.send(text)
          return
        }
        const out = filter.fromBrowser(text)
        for (const message of out.toBrowser) remote.send(message)
        for (const message of out.toClient) client.send(message)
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
        if (!filter) {
          toBrowser(text)
          return
        }
        const out = filter.fromClient(text)
        for (const message of out.toBrowser) toBrowser(message)
        for (const message of out.toClient) client.send(message)
      },
      detach: finish,
    }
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
   * Same browser, new tab for the agent: its connection drops, keeping its tabs, and Playwright MCP
   * reconnects at its next tool call, seeing the tab handed to it besides its own.
   */
  private reconnectAgent(conversationId: string): void {
    for (const { client, reconnect } of [...(this.agentClients.get(conversationId) ?? [])]) {
      reconnect()
      client.close(1012, 'tab_handed')
    }
  }

  /**
   * A tab a person opened or drove from a conversation's panel goes to that conversation's agent.
   * In a profile's browser, where each agent sees only its own tabs, it would otherwise never see
   * the page prepared for it; a conversation's own browser shows it every tab already. Never a tab
   * an agent holds (another session's, or this one's own).
   */
  private handOver(browser: RunningBrowser, targetId: string | undefined, conversationId: string): void {
    if (!targetId || browser.owner.kind !== 'profile' || browser.internal.has(targetId) || !browser.tabs.has(targetId)) return
    if (browser.handed.get(targetId) === conversationId) return
    for (const filter of browser.filters) if (filter.owned.has(targetId)) return
    browser.handed.set(targetId, conversationId)
    if (this.agentClients.get(conversationId)?.size) this.reconnectAgent(conversationId)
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
   * conversation whose agent acts in a profile shows that profile's browser.
   */
  addViewer(owner: BrowserOwner, send: Viewer['send'], reset?: () => void): { handle: (message: BrowserClientMessage) => Promise<void>; detach: () => void } {
    const target = owner.kind === 'conversation' ? this.agentOwner(owner.conversationId) : owner
    const key = keyOf(target)
    const viewer: Viewer = { send, reset, ...(owner.kind === 'conversation' ? { conversationId: owner.conversationId } : {}) }
    let detached = false
    // Asked for by this person: opened on its home page like a profile's own screen.
    let opening = owner.kind === 'profile'
    const launchFailed = (err: unknown) => send({ t: 'error', code: err instanceof BrowserLaunchError ? err.code : 'browser_launch_failed', message: err instanceof Error ? err.message : String(err) })
    const attach = (browser: RunningBrowser) => {
      if (detached || browser.viewers.has(viewer)) return
      browser.viewers.add(viewer)
      browser.lastActivity = Date.now()
      send({ t: 'state', browser: this.toDto(browser), watching: this.watchedTarget(browser) })
      this.refreshCast(browser).then(() => (opening ? this.openHome(browser) : undefined)).catch(ignore)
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
        if (message.t === 'open') return
        browser.viewers.add(viewer)
        browser.lastActivity = Date.now()
        if (message.t === 'copy') {
          send({ t: 'clipboard', text: await this.selectedText(browser).catch(() => '') })
          return
        }
        await this.handle(browser, message, viewer.conversationId).catch((err: unknown) => {
          send({ t: 'error', code: err instanceof BrowserNavigationError ? 'navigation_failed' : 'browser_command_failed', message: err instanceof Error ? err.message : String(err) })
        })
      },
      detach: () => {
        detached = true
        if (viewer.waiting) this.unwait(key, viewer.waiting)
        const browser = this.running.get(key)
        if (!browser) return
        browser.viewers.delete(viewer)
        browser.lastActivity = Date.now()
        if (browser.viewers.size === 0) {
          // Nobody left driving from a phone: the page goes back to its own size.
          this.stopCast(browser).catch(ignore)
          browser.viewport = null
        }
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
    if (!blank) await browser.cdp.send('Target.createTarget', { url: 'about:blank' })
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
      activeTargetId: null,
      agents: 0,
      filters: new Set(),
      handed: new Map(),
      carried: new Map(),
      recorded: new Map(),
      agentConversations: new Map(),
      viewers: new Set(),
      pinnedTargetId: null,
      cast: null,
      viewport: null,
      loading: false,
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
        // A popup opened from the watched tab (a sign-in window) is followed even when the viewer
        // picked that tab: otherwise the person would keep looking at a page waiting for it.
        if (browser.pinnedTargetId === info.openerId) browser.pinnedTargetId = info.targetId
      }
      // A new tab or a navigation is the agent at work: follow it.
      if (!known || known.url !== info.url) browser.activeTargetId = info.targetId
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
      this.refreshCast(browser).catch(ignore)
      this.broadcastState(browser)
      return
    }
    if (method === 'Target.targetDestroyed') {
      const targetId = params.targetId as string
      browser.recorded.delete(targetId)
      browser.handed.delete(targetId)
      browser.carried.delete(targetId)
      if (browser.internal.delete(targetId)) return
      if (!browser.tabs.delete(targetId)) return
      const opener = browser.openers.get(targetId)
      browser.openers.delete(targetId)
      const fallback = opener && browser.tabs.has(opener) ? opener : [...browser.tabs.keys()].at(-1) ?? null
      if (browser.activeTargetId === targetId) browser.activeTargetId = fallback
      if (browser.pinnedTargetId === targetId) browser.pinnedTargetId = opener && browser.tabs.has(opener) ? opener : null
      if (browser.cast?.targetId === targetId) browser.cast = null
      this.refreshCast(browser).catch(ignore)
      this.broadcastState(browser)
      return
    }
    // The watched tab's main frame (its id is the target's) starts or stops loading.
    if ((method === 'Page.frameStartedLoading' || method === 'Page.frameStoppedLoading') && sessionId && browser.cast?.sessionId === sessionId && params.frameId === browser.cast.targetId) {
      this.setLoading(browser, method === 'Page.frameStartedLoading')
      // A page loaded in a fitted tab came out drawn at its former scale, like a tab just
      // attached (`refreshCast`): the same size, set again, redraws it.
      if (method === 'Page.frameStoppedLoading' && browser.viewport) this.applyViewport(browser, sessionId).catch(ignore)
      return
    }
    if (method === 'Page.screencastFrame' && sessionId && browser.cast?.sessionId === sessionId) {
      const frame = params as { data: string; sessionId: number; metadata: { deviceWidth: number; deviceHeight: number } }
      browser.cdp.send('Page.screencastFrameAck', { sessionId: frame.sessionId }, sessionId).catch(ignore)
      for (const viewer of browser.viewers) viewer.send({ t: 'frame', data: frame.data, width: frame.metadata.deviceWidth, height: frame.metadata.deviceHeight })
    }
  }

  private watchedTarget(browser: RunningBrowser): string | null {
    if (browser.pinnedTargetId && browser.tabs.has(browser.pinnedTargetId)) return browser.pinnedTargetId
    return browser.activeTargetId ?? [...browser.tabs.keys()].at(-1) ?? null
  }

  /** Screencasts the watched tab while someone watches; switches when the agent moves on. */
  private async refreshCast(browser: RunningBrowser): Promise<void> {
    if (browser.viewers.size === 0) return
    const target = this.watchedTarget(browser)
    if (browser.cast?.targetId === target) return
    await this.stopCast(browser)
    if (!target) return
    // To the front, as a click on a tab does: a tab behind another draws nothing, and its screencast
    // kept the last frame it drew, at its former scale, after the tab in front closed.
    await browser.cdp.send('Target.activateTarget', { targetId: target }).catch(ignore)
    const { sessionId } = await browser.cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId: target, flatten: true })
    browser.cast = { targetId: target, sessionId }
    // Page events say when the watched tab loads; a new tab starts idle.
    this.setLoading(browser, false)
    await browser.cdp.send('Page.enable', {}, sessionId)
    if (browser.viewport) await this.applyViewport(browser, sessionId)
    await browser.cdp.send('Page.startScreencast', screencastOptions(browser), sessionId)
    await this.sendStill(browser, sessionId)
    // Set again once the screencast runs: frames of a tab attached with the size already set
    // (a new tab, the one shown after another closes) kept the page drawn at its former scale in a
    // corner, until something repainted. Setting the same size again redraws it right (probed on
    // Chromium 159 with a fractional scale).
    if (browser.viewport) await this.applyViewport(browser, sessionId)
    this.broadcastState(browser)
  }

  /**
   * A still page sends no frame until it repaints: its current state, captured once the size it
   * was just given has taken effect, with the page's own size (scrollbar included, as captured):
   * the layout metrics give device pixels for a moment after an emulated scale.
   */
  private async sendStill(browser: RunningBrowser, sessionId: string): Promise<void> {
    await withTimeout(browser.cdp.send('Runtime.evaluate', { expression: NEXT_FRAMES, awaitPromise: true }, sessionId), 1000).catch(ignore)
    const shot = await browser.cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'jpeg', quality: 70 }, sessionId)
    const size = await browser.cdp.send<{ result: { value?: unknown } }>('Runtime.evaluate', { expression: '[innerWidth, innerHeight]', returnByValue: true }, sessionId)
    const [width, height] = Array.isArray(size.result.value) ? size.result.value as [number, number] : [browser.viewport?.width ?? 1280, browser.viewport?.height ?? 800]
    if (browser.cast?.sessionId !== sessionId) return
    for (const viewer of browser.viewers) viewer.send({ t: 'frame', data: shot.data, width, height })
  }

  private async stopCast(browser: RunningBrowser): Promise<void> {
    const cast = browser.cast
    if (!cast) return
    browser.cast = null
    // A narrowed page would stay narrow for the agent once nobody watches it.
    if (browser.viewport) await browser.cdp.send('Emulation.clearDeviceMetricsOverride', {}, cast.sessionId).catch(() => {})
    await browser.cdp.send('Page.stopScreencast', {}, cast.sessionId).catch(() => {})
    await browser.cdp.send('Target.detachFromTarget', { sessionId: cast.sessionId }).catch(() => {})
  }

  /**
   * Lays the watched page out at the viewer's size, or back at its own. A narrow desktop window to
   * the site (`mobile: false`), consistent with the desktop user agent: responsive sites adapt.
   */
  private async applyViewport(browser: RunningBrowser, sessionId: string): Promise<void> {
    const size = browser.viewport
    if (size) await browser.cdp.send('Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: size.scale, mobile: false }, sessionId)
    else await browser.cdp.send('Emulation.clearDeviceMetricsOverride', {}, sessionId)
  }

  private setLoading(browser: RunningBrowser, loading: boolean): void {
    if (browser.loading === loading) return
    browser.loading = loading
    for (const viewer of browser.viewers) viewer.send({ t: 'loading', value: loading })
  }

  /** Tells viewers whether the click left a text field focused, so a phone opens its keyboard. */
  private async reportEditable(browser: RunningBrowser, sessionId: string): Promise<void> {
    await delay(60)
    const result = await browser.cdp.send<{ result: { value?: unknown } }>('Runtime.evaluate', { expression: EDITABLE_FOCUS, returnByValue: true }, sessionId)
    for (const viewer of browser.viewers) viewer.send({ t: 'editable', value: result.result.value === true })
  }

  /** `conversationId`: the conversation whose panel the person acts from, whose agent gets the tabs they prepare. */
  private async handle(browser: RunningBrowser, message: BrowserClientMessage, conversationId?: string): Promise<void> {
    if (message.t === 'watch') {
      browser.pinnedTargetId = message.targetId
      await this.refreshCast(browser)
      this.broadcastState(browser)
      return
    }
    if (message.t === 'viewport') {
      browser.viewport = message.size
      if (browser.cast) {
        const { sessionId } = browser.cast
        await this.applyViewport(browser, sessionId)
        // Frames at the new size: a page fitted to a large view must not arrive shrunk to 1600 pixels.
        await browser.cdp.send('Page.stopScreencast', {}, sessionId).catch(() => {})
        await browser.cdp.send('Page.startScreencast', screencastOptions(browser), sessionId)
        await this.sendStill(browser, sessionId)
      }
      return
    }
    if (message.t === 'newTab') {
      const url = message.url ? addressWithScheme(message.url) : this.homeOf(browser) ?? 'about:blank'
      const { targetId } = await browser.cdp.send<{ targetId: string }>('Target.createTarget', { url })
      browser.pinnedTargetId = targetId
      if (conversationId) this.handOver(browser, targetId, conversationId)
      await this.refreshCast(browser)
      this.broadcastState(browser)
      return
    }
    if (message.t === 'closeTab') {
      // The last tab stays: closing it would leave nothing to show or type an address into.
      if (browser.tabs.size <= 1 || !browser.tabs.has(message.targetId)) return
      await browser.cdp.send('Target.closeTarget', { targetId: message.targetId })
      return
    }
    await this.refreshCast(browser)
    const session = browser.cast?.sessionId
    if (!session) throw new Error('No tab to act on.')
    const send = (method: string, params: Record<string, unknown> = {}) => browser.cdp.send(method, params, session)
    switch (message.t) {
      case 'mouse':
        await send('Input.dispatchMouseEvent', { type: message.type, x: message.x, y: message.y, button: message.button, clickCount: message.clickCount, modifiers: message.modifiers })
        if (message.type === 'mouseReleased') this.reportEditable(browser, session).catch(ignore)
        return
      case 'wheel':
        await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: message.x, y: message.y, deltaX: message.deltaX, deltaY: message.deltaY, modifiers: message.modifiers })
        return
      case 'key':
        await send('Input.dispatchKeyEvent', {
          type: message.type === 'keyDown' && message.text ? 'keyDown' : message.type === 'keyDown' ? 'rawKeyDown' : 'keyUp',
          key: message.key,
          code: message.code,
          ...(message.text ? { text: message.text, unmodifiedText: message.text } : {}),
          ...(message.keyCode !== undefined ? { windowsVirtualKeyCode: message.keyCode, nativeVirtualKeyCode: message.keyCode } : {}),
          modifiers: message.modifiers,
        })
        return
      case 'text':
        await send('Input.insertText', { text: message.text })
        return
      case 'navigate': {
        // A page that cannot load (refused, unknown host) answers with an error rather than
        // failing: said to the person, who otherwise saw nothing happen.
        const result = await send('Page.navigate', { url: addressWithScheme(message.url) }) as { errorText?: string } | undefined
        if (conversationId) this.handOver(browser, browser.cast?.targetId, conversationId)
        if (result?.errorText) throw new BrowserNavigationError(result.errorText)
        return
      }
      case 'home': {
        const home = this.homeOf(browser)
        if (home) await send('Page.navigate', { url: home })
        if (conversationId) this.handOver(browser, browser.cast?.targetId, conversationId)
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

  /** Makes a page refuse passkey requests (`REFUSE_PASSKEYS`), then lets it start if it was held for that. */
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
   * Someone opened a profile whose browser shows only the blank tab a launch leaves (`settleTabs`):
   * its home page instead, as a browser opens. Never while an agent works in it, whose tab that may be.
   */
  private async openHome(browser: RunningBrowser): Promise<void> {
    const tabs = [...browser.tabs.values()]
    const home = this.homeOf(browser)
    const blank = tabs[0]
    if (!home || browser.agents > 0 || tabs.length !== 1 || blank?.url !== 'about:blank') return
    if (browser.cast?.targetId === blank.targetId) {
      await browser.cdp.send('Page.navigate', { url: home }, browser.cast.sessionId)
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
   * Starts a browser for a person, as the panel's open button does after choosing a profile: on
   * its home page when it is a profile's showing only its blank launch tab.
   */
  async openFor(owner: BrowserOwner): Promise<void> {
    const browser = await this.ensure(owner)
    browser.lastActivity = Date.now()
    await this.openHome(browser)
  }

  /**
   * The text selected in the watched page, for the viewer's own clipboard: a field's selection when
   * one is focused (never a password's), else the page's.
   */
  private async selectedText(browser: RunningBrowser): Promise<string> {
    await this.refreshCast(browser)
    if (!browser.cast) return ''
    const result = await browser.cdp.send<{ result: { value?: unknown } }>('Runtime.evaluate', { expression: SELECTION, returnByValue: true }, browser.cast.sessionId)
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
    const dto = this.toDto(browser)
    const watching = this.watchedTarget(browser)
    for (const viewer of browser.viewers) viewer.send({ t: 'state', browser: dto, watching })
  }

  private toDto(browser: RunningBrowser): BrowserDto {
    const common = {
      startedAt: browser.startedAt,
      activeTargetId: browser.activeTargetId,
      tabs: [...browser.tabs.values()],
      agentConnected: browser.agents > 0,
      agentConversationIds: [...browser.agentConversations.keys()],
      viewers: browser.viewers.size,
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
function screencastOptions(browser: RunningBrowser): Record<string, unknown> {
  const size = browser.viewport
  return {
    format: 'jpeg',
    quality: 70,
    maxWidth: size ? Math.ceil(size.width * size.scale) : 1600,
    maxHeight: size ? Math.ceil(size.height * size.scale) : 1200,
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
