import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { WebSocket as ServerSocket } from 'ws'
import { z } from 'zod'
import {
  DEFAULT_USER_BROWSER_THEME,
  USER_BROWSER_LABEL_MAX,
  USER_BROWSER_PROOF_LABELS,
  USER_BROWSER_PROTOCOL_VERSION,
  userBrowserHelloSchema,
  type UserBrowserDeviceDto,
  type UserBrowserEvent,
  type UserBrowserOwner,
  type UserBrowserTab,
  type UserBrowserTheme,
} from '@sillage/protocol'
import type { DeviceStore, EnrollmentTickets } from './devices.js'
import { ExtensionLink, UserBrowserError } from './extension-link.js'
import { CdpRelay, type Lease, type RelayHost } from './relay.js'

/** A first message must arrive this fast after the challenge, or the socket is dropped. */
const HANDSHAKE_TIMEOUT_MS = 10_000

const enrollSchema = z.object({
  event: z.literal('enroll'),
  params: z.object({
    protocol: z.number().int(),
    ticket: z.string().min(16).max(200),
    label: z.string().max(80),
    userAgent: z.string().max(500),
    version: z.string().max(40),
    enabled: z.boolean(),
  }),
})

/** One of the account's browsers as the tab tools show it; tabs only for an available one. */
export interface BrowserView {
  deviceId: string
  label: string
  /** `on`: available. `off`: the user's switch is off. `offline`: not connected. */
  state: 'on' | 'off' | 'offline'
  /** Where new tabs open when the agent names no browser. */
  isDefault: boolean
  /** Its extension is older than the one this Sillage hands out, or too old to connect. */
  outdated: boolean
  tabs: UserBrowserTab[]
}

/** What the hub learns from the rest of Sillage; tests and the hub-level check leave it out. */
export interface HubOptions {
  /** The account's look in Sillage, which the extension follows. */
  themeOf?: (userId: string) => UserBrowserTheme
  /**
   * Whether the account lets agents into its browsers (feature `userBrowser`, card 285). Read on
   * every call: a session started before the switch went off keeps its tools, not the access.
   */
  allowed?: (userId: string) => boolean
}

/** Told to an agent whose owner switched their browser off in Sillage. */
const SWITCHED_OFF_IN_SILLAGE = 'The person turned off "Your browser" in Sillage, so you cannot reach their browser. Do not try again unless they turn it back on, or ask you to.'

/** Who a conversation belongs to, and what its tab group shows. */
export interface ConversationInfo {
  userId: string
  title: string
  agent: string
}

/**
 * Close codes the extension acts on: 4401 and 4403 stop its retries until it is linked again,
 * 4426 asks for a newer extension (protocol 1 extensions show “update required” for it).
 */
export const CLOSE = { unauthorized: 4401, forbidden: 4403, outdated: 4426, replaced: 4409 } as const

/**
 * Linked browsers of every account, the tabs conversations hold in them, and the relays that let
 * Playwright drive those tabs. A conversation reaches only its owner's browsers, like any personal
 * setting: a member of a shared project never drives someone else's browser.
 */
export class UserBrowserHub implements RelayHost {
  private readonly links = new Map<string, ExtensionLink>()
  /** Keyed `${deviceId}:${tabId}`. */
  private readonly leases = new Map<string, Lease>()
  private readonly relays = new Map<string, Set<CdpRelay>>()
  /** The tab each conversation's browser tools act on, among those it holds. */
  private readonly current = new Map<string, number>()
  /**
   * Devices whose extension proved itself but speaks an older protocol, with its version: the
   * settings page asks for an update rather than showing a browser that merely seems offline.
   */
  private readonly tooOld = new Map<string, string>()

  constructor(
    private readonly devices: DeviceStore,
    private readonly tickets: EnrollmentTickets,
    private readonly conversations: (conversationId: string) => ConversationInfo | null,
    private readonly key: Buffer,
    private readonly options: HubOptions = {},
  ) {}

  private themeOf(userId: string): UserBrowserTheme {
    return this.options.themeOf?.(userId) ?? DEFAULT_USER_BROWSER_THEME
  }

  // Extension side.

  /** Runs the handshake on a fresh extension socket (enrollment or mutual proof), then registers it. */
  acceptExtension(socket: ServerSocket): void {
    const nonce = randomBytes(24).toString('hex')
    const timer = setTimeout(() => socket.close(CLOSE.unauthorized, 'handshake_timeout'), HANDSHAKE_TIMEOUT_MS)
    socket.once('message', (raw: Buffer) => {
      clearTimeout(timer)
      let message: unknown
      try {
        message = JSON.parse(raw.toString())
      } catch {
        socket.close(CLOSE.unauthorized, 'bad_message')
        return
      }
      const enroll = enrollSchema.safeParse(message)
      if (enroll.success) {
        this.enroll(socket, enroll.data.params)
        return
      }
      const hello = userBrowserHelloSchema.safeParse(message)
      if (!hello.success) {
        socket.close(CLOSE.unauthorized, 'bad_message')
        return
      }
      const params = hello.data.params
      const device = this.devices.get(params.deviceId)
      if (!device || !sameHex(sign(device.secret, USER_BROWSER_PROOF_LABELS.extension + nonce), params.proof)) {
        socket.close(CLOSE.unauthorized, 'unknown_device')
        return
      }
      if (params.protocol !== USER_BROWSER_PROTOCOL_VERSION) {
        // Known and proven, so worth naming in the settings: it needs a newer extension.
        if (params.protocol < USER_BROWSER_PROTOCOL_VERSION) this.tooOld.set(device.id, params.version)
        socket.close(CLOSE.outdated, 'protocol')
        return
      }
      this.tooOld.delete(device.id)
      // Name and look ride along for the popup. The Chrome Web Store keeps the extension up to date,
      // so Sillage names no newer version (0.7.0 showed one when given `latest`).
      socket.send(JSON.stringify({ event: 'welcome', params: { proof: sign(device.secret, USER_BROWSER_PROOF_LABELS.daemon + params.nonce), label: device.label, theme: this.themeOf(device.userId) } }))
      this.devices.touch(device.id, Date.now())
      this.register(new ExtensionLink(socket, device.id, device.userId, device.label, params.userAgent, params.version, params.enabled, params.actions ?? []))
    })
    // The protocol lets an extension newer than this Sillage say so instead of looking broken.
    socket.send(JSON.stringify({ event: 'challenge', params: { nonce, protocol: USER_BROWSER_PROTOCOL_VERSION } }))
  }

  /** Account that issued the ticket gets a new device; the extension reconnects with it. */
  private enroll(socket: ServerSocket, params: z.infer<typeof enrollSchema>['params']): void {
    if (params.protocol !== USER_BROWSER_PROTOCOL_VERSION) {
      socket.close(CLOSE.outdated, 'protocol')
      return
    }
    const userId = this.tickets.consume(params.ticket)
    if (!userId) {
      socket.close(CLOSE.unauthorized, 'ticket')
      return
    }
    const device = this.devices.create(userId, this.freeLabel(userId, params.label))
    socket.send(JSON.stringify({ event: 'enrolled', params: { deviceId: device.id, secret: device.secret } }))
    this.onLinked?.(userId, device.label)
    // The extension reconnects with its new credentials and closes this socket; this is a backstop.
    setTimeout(() => socket.close(1000, 'enrolled'), HANDSHAKE_TIMEOUT_MS).unref()
  }

  private register(link: ExtensionLink): void {
    this.links.get(link.deviceId)?.close(CLOSE.replaced, 'replaced')
    this.links.set(link.deviceId, link)
    link.onEvent((event) => this.onExtensionEvent(link, event))
    link.onClose(() => {
      if (this.links.get(link.deviceId) === link) this.links.delete(link.deviceId)
      for (const lease of this.leasesOf(link.deviceId)) this.dropLease(lease)
    })
  }

  private onExtensionEvent(link: ExtensionLink, event: UserBrowserEvent): void {
    switch (event.event) {
      case 'state':
        if (!event.params.enabled) for (const lease of this.leasesOf(link.deviceId)) this.dropLease(lease)
        return
      case 'tab.released': {
        const lease = this.leases.get(leaseKey(link.deviceId, event.params.tabId))
        if (lease) this.dropLease(lease)
        return
      }
      case 'cdp.event': {
        const lease = this.leases.get(leaseKey(link.deviceId, event.params.tabId))
        if (!lease) return
        for (const relay of this.relays.get(lease.conversationId) ?? []) relay.cdpEvent(lease.tabId, event.params.sessionId, event.params.method, event.params.params)
      }
    }
  }

  /** Called when an account links a new browser: conversations waiting on an offer go on. */
  onLinked: ((userId: string, label: string) => void) | null = null

  /** An account's connected browsers. */
  browsers(userId: string): { deviceId: string; label: string; version: string; enabled: boolean; held: number }[] {
    return [...this.links.values()]
      .filter((link) => link.userId === userId)
      .map((link) => ({ deviceId: link.deviceId, label: link.label, version: link.version, enabled: link.enabled, held: this.leasesOf(link.deviceId).length }))
  }

  /** Every linked browser of an account with its live state, for the settings page. */
  devicesOf(userId: string): UserBrowserDeviceDto[] {
    return this.devices.list(userId).map((device) => {
      const link = this.links.get(device.id)
      return {
        id: device.id,
        label: device.label,
        createdAt: device.createdAt,
        lastSeenAt: link ? Date.now() : device.lastSeenAt,
        online: Boolean(link),
        enabled: link?.enabled ?? false,
        version: link?.version ?? this.tooOld.get(device.id) ?? null,
        outdated: !link && this.tooOld.has(device.id),
        heldTabs: this.leasesOf(device.id).length,
      }
    })
  }

  /** Whether an account has linked at least one browser: its sessions then get the browser tools. */
  hasDevices(userId: string): boolean {
    return this.devices.list(userId).length > 0
  }

  /**
   * Renames one of the account's browsers. Agents pick a browser by name, so two browsers of an
   * account never share one; the extension shows the new name in its popup.
   */
  rename(userId: string, deviceId: string, label: string): 'renamed' | 'not_found' | 'taken' {
    const device = this.devices.get(deviceId)
    if (!device || device.userId !== userId) return 'not_found'
    if (this.devices.list(userId).some((other) => other.id !== deviceId && sameLabel(other.label, label))) return 'taken'
    this.devices.rename(deviceId, label)
    const link = this.links.get(deviceId)
    if (link) {
      link.label = label
      link.send('device.label', { label }).catch(() => {})
    }
    return 'renamed'
  }

  /** The account changed its look in Sillage: its connected browsers follow at once. */
  themeChanged(userId: string): void {
    const theme = this.themeOf(userId)
    for (const link of this.links.values()) {
      if (link.userId === userId) link.send('device.theme', theme).catch(() => {})
    }
  }

  /**
   * The account switched "Your browser" off in Sillage: every tab its agents hold goes back to it,
   * open as it is, and their next call is refused (`allowed`).
   */
  switchedOff(userId: string): void {
    for (const link of this.links.values()) {
      if (link.userId !== userId) continue
      for (const lease of this.leasesOf(link.deviceId)) {
        link.send('tabs.release', { tabId: lease.tabId }).catch(() => {})
        this.dropLease(lease)
      }
    }
  }

  /** Unlinks a browser: its credentials stop working and its live connection is cut. */
  revoke(userId: string, deviceId: string): boolean {
    if (!this.devices.remove(deviceId, userId)) return false
    this.links.get(deviceId)?.close(CLOSE.unauthorized, 'revoked')
    return true
  }

  /** A ticket for the account's next download: loading that extension links it with no typing. */
  issueTicket(userId: string): string {
    return this.tickets.issue(userId)
  }

  // Agent side.

  /** The owner's browser an agent acts in: the one it names, else the default one. */
  browserFor(conversationId: string, name?: string): ExtensionLink {
    const info = this.ownerOf(conversationId)
    if (name !== undefined) return this.namedBrowser(info.userId, name)
    const link = this.defaultBrowser(info.userId)
    if (!link) throw new UserBrowserError('offline', 'The user\'s browser is not connected to Sillage: the extension is missing, signed out or the browser is closed.')
    return link
  }

  /**
   * Every browser of the conversation's owner, with the tabs of the available ones. Listing never
   * rings: a browser whose switch is off is only named, so the agent can ask for the one it needs.
   */
  async browserViews(conversationId: string): Promise<BrowserView[]> {
    const info = this.ownerOf(conversationId)
    const fallback = this.defaultBrowser(info.userId)
    return Promise.all(this.devices.list(info.userId).map(async (device): Promise<BrowserView> => {
      const link = this.links.get(device.id)
      if (!link) return { deviceId: device.id, label: device.label, state: 'offline', isDefault: false, outdated: this.tooOld.has(device.id), tabs: [] }
      const tabs = link.enabled ? await link.send('tabs.list', {}).then((result) => result.tabs, () => null) : null
      return { deviceId: device.id, label: link.label, state: tabs ? 'on' : 'off', isDefault: link === fallback, outdated: false, tabs: tabs ?? [] }
    }))
  }

  async listTabs(conversationId: string): Promise<UserBrowserTab[]> {
    const link = this.browserFor(conversationId)
    return (await this.guard(conversationId, link, () => link.send('tabs.list', {}))).tabs
  }

  /**
   * `page` (default) drives the tab from inside, like the browser tools; `debugger` serves
   * Playwright. `browser` names one of the user's browsers, else the default one.
   */
  async take(conversationId: string, tabId: number, mode: 'debugger' | 'page' = 'page', browser?: string): Promise<Lease> {
    const link = this.browserFor(conversationId, browser)
    const result = await this.guard(conversationId, link, () => link.send('tabs.take', { owner: this.owner(conversationId), tabId, mode }))
    return this.addLease({ deviceId: link.deviceId, tabId: result.tabId, conversationId, openedByAgent: false, mode, targetInfo: result.targetInfo })
  }

  currentTab(conversationId: string): number | null {
    const tabId = this.current.get(conversationId)
    return tabId !== undefined && this.held(conversationId).some((lease) => lease.tabId === tabId) ? tabId : null
  }

  selectTab(conversationId: string, tabId: number): void {
    this.leaseOf(conversationId, tabId)
    this.current.set(conversationId, tabId)
  }

  navigate(conversationId: string, tabId: number, url: string): Promise<{ url: string; title: string }> {
    return this.onTab(conversationId, tabId, (link) => link.send('tabs.navigate', { tabId, url }))
  }

  back(conversationId: string, tabId: number): Promise<{ url: string; title: string }> {
    return this.onTab(conversationId, tabId, (link) => link.send('tabs.back', { tabId }))
  }

  capture(conversationId: string, tabId: number): Promise<{ data: string }> {
    return this.onTab(conversationId, tabId, (link) => link.send('tabs.capture', { tabId }))
  }

  /** One action of the extension's page engine; `{ error }` is a page-level refusal the agent can act on. */
  engineCall(conversationId: string, tabId: number, name: string, args: Record<string, unknown> = {}): Promise<{ value?: unknown; error?: string }> {
    return this.onTab(conversationId, tabId, (link) => {
      // The store updates extensions on its own schedule: one may predate an action this Sillage uses.
      if (!link.actions.includes(name)) {
        throw new UserBrowserError('extension_outdated', `The Sillage extension in "${link.label}" (${link.version}) cannot do this yet: it needs a newer version. Chrome updates it from the Chrome Web Store on its own; the user can also update it from chrome://extensions.`)
      }
      return link.send('engine.call', { tabId, name, args })
    })
  }

  /** `background`: a hidden tab driven from inside the page (no banner, untrusted events). */
  async open(conversationId: string, url: string | undefined, background = false, browser?: string): Promise<Lease> {
    const link = this.browserFor(conversationId, browser)
    const result = await this.guard(conversationId, link, () => link.send('tabs.open', { owner: this.owner(conversationId), ...(url ? { url } : {}), ...(background ? { background } : {}) }))
    return this.addLease({ deviceId: link.deviceId, tabId: result.tabId, conversationId, openedByAgent: true, mode: background ? 'page' : 'debugger', targetInfo: result.targetInfo })
  }

  private onTab<T>(conversationId: string, tabId: number, run: (link: ExtensionLink) => Promise<T>): Promise<T> {
    const lease = this.leaseOf(conversationId, tabId)
    const link = this.links.get(lease.deviceId)
    if (!link) return Promise.reject(new UserBrowserError('offline', 'The user\'s browser disconnected from Sillage.'))
    return this.guard(conversationId, link, () => run(link))
  }

  /** One action inside a held tab, from the page itself. */
  pageRun(conversationId: string, tabId: number, action: 'ready' | 'type' | 'click' | 'text', selector?: string, text?: string): Promise<{ ok: boolean; value?: string; error?: string }> {
    const lease = this.leaseOf(conversationId, tabId)
    const link = this.links.get(lease.deviceId)
    if (!link) return Promise.reject(new UserBrowserError('offline', 'The user\'s browser disconnected from Sillage.'))
    return this.guard(conversationId, link, () => link.send('page.run', { tabId, action, ...(selector ? { selector } : {}), ...(text !== undefined ? { text } : {}) }))
  }

  async release(conversationId: string, tabId: number): Promise<void> {
    const lease = this.leaseOf(conversationId, tabId)
    await this.links.get(lease.deviceId)?.send('tabs.release', { tabId })
    this.dropLease(lease)
  }

  async letGo(conversationId: string, tabId: number): Promise<void> {
    const lease = this.leaseOf(conversationId, tabId)
    const link = this.links.get(lease.deviceId)
    if (lease.openedByAgent) await link?.send('tabs.close', { tabId })
    else await link?.send('tabs.release', { tabId })
    this.dropLease(lease)
  }

  async show(conversationId: string, tabId: number): Promise<void> {
    const lease = this.leaseOf(conversationId, tabId)
    if (lease.openedByAgent) await this.links.get(lease.deviceId)?.send('tabs.show', { tabId })
  }

  held(conversationId: string): Lease[] {
    return [...this.leases.values()].filter((lease) => lease.conversationId === conversationId)
  }

  /** Name of the browser a lease is in, for the agent's list of its tabs. */
  labelOf(deviceId: string): string {
    return this.links.get(deviceId)?.label ?? this.devices.get(deviceId)?.label ?? ''
  }

  send(conversationId: string, tabId: number, sessionId: string | undefined, method: string, params: Record<string, unknown> | undefined): Promise<unknown> {
    const lease = this.leaseOf(conversationId, tabId)
    const link = this.links.get(lease.deviceId)
    if (!link) return Promise.reject(new UserBrowserError('offline', 'The user\'s browser disconnected from Sillage.'))
    return this.guard(conversationId, link, () => link.send('cdp.send', { tabId, ...(sessionId ? { sessionId } : {}), method, ...(params ? { params } : {}) }))
  }

  userAgent(conversationId: string): string | null {
    try {
      return this.browserFor(conversationId).userAgent
    } catch {
      return null
    }
  }

  // Playwright side.

  /** Per-conversation secret in the MCP server's endpoint, as for the agent browser. */
  tokenFor(conversationId: string): string {
    return createHmac('sha256', this.key).update(`user-browser:${conversationId}`).digest('hex')
  }

  verify(conversationId: string, token: string): boolean {
    return sameHex(this.tokenFor(conversationId), token)
  }

  attachRelay(conversationId: string, socket: ServerSocket): void {
    const relay = new CdpRelay(socket, conversationId, this)
    const set = this.relays.get(conversationId) ?? new Set()
    set.add(relay)
    this.relays.set(conversationId, set)
    socket.on('close', () => {
      set.delete(relay)
      if (set.size === 0) this.relays.delete(conversationId)
    })
  }

  // Internals.

  /** A refusal because the switch is off rings the doorbell, so the user sees who is waiting. */
  private async guard<T>(conversationId: string, link: ExtensionLink, run: () => Promise<T>): Promise<T> {
    try {
      return await run()
    } catch (err) {
      if (err instanceof UserBrowserError && err.code === 'switched_off') {
        await link.send('ring', { owner: this.owner(conversationId) }).catch(() => {})
        throw new UserBrowserError('switched_off', `The user's browser "${link.label}" is switched off for Sillage. They now see your request on its extension icon; ask them to turn the switch on there, then try again.`)
      }
      throw err
    }
  }

  /**
   * Among the account's connected browsers, the one whose switch was turned on last, since that is
   * the one the user just made available (measured: with a Mac and a PC linked, taking the first
   * connected one drove the Mac the user had left).
   */
  private defaultBrowser(userId: string): ExtensionLink | null {
    const mine = [...this.links.values()].filter((link) => link.userId === userId)
    const on = mine.filter((link) => link.enabled).sort((a, b) => b.enabledAt - a.enabledAt)
    return on[0] ?? mine[0] ?? null
  }

  /** One browser by the name the user gave it, for an agent asked to work “on the PC”. */
  private namedBrowser(userId: string, name: string): ExtensionLink {
    const devices = this.devices.list(userId)
    const device = devices.find((entry) => sameLabel(entry.label, name))
    if (!device) {
      const names = devices.map((entry) => `"${entry.label}"`).join(', ')
      throw new UserBrowserError('unknown_browser', names ? `No browser of the user is named "${name}". Their browsers: ${names}.` : 'The user has not linked a browser yet.')
    }
    const link = this.links.get(device.id)
    if (!link) throw new UserBrowserError('offline', `The browser "${device.label}" is not connected to Sillage: it is closed, or the Sillage extension is not running there.`)
    return link
  }

  /** The extension's “Chrome · macOS”, numbered when the account already has a browser by that name. */
  private freeLabel(userId: string, wanted: string): string {
    const base = wanted.trim().slice(0, USER_BROWSER_LABEL_MAX) || 'Browser'
    const taken = this.devices.list(userId).map((device) => device.label)
    let label = base
    for (let n = 2; taken.some((other) => sameLabel(other, label)); n++) label = `${base.slice(0, USER_BROWSER_LABEL_MAX - String(n).length - 1)} ${n}`
    return label
  }

  /** Who the conversation belongs to, while they let agents into their browsers. */
  private ownerOf(conversationId: string): ConversationInfo {
    const info = this.conversations(conversationId)
    if (!info) throw new UserBrowserError('no_conversation', 'Unknown conversation.')
    if (this.options.allowed && !this.options.allowed(info.userId)) throw new UserBrowserError('feature_off', SWITCHED_OFF_IN_SILLAGE)
    return info
  }

  private owner(conversationId: string): UserBrowserOwner {
    const info = this.conversations(conversationId)
    return { conversationId, title: info?.title ?? '', ...(info?.agent ? { agent: info.agent } : {}) }
  }

  private addLease(lease: Lease): Lease {
    this.leases.set(leaseKey(lease.deviceId, lease.tabId), lease)
    this.current.set(lease.conversationId, lease.tabId)
    for (const relay of this.relays.get(lease.conversationId) ?? []) relay.tabHeld(lease)
    return lease
  }

  private dropLease(lease: Lease): void {
    if (!this.leases.delete(leaseKey(lease.deviceId, lease.tabId))) return
    if (this.current.get(lease.conversationId) === lease.tabId) {
      const next = this.held(lease.conversationId).at(-1)
      if (next) this.current.set(lease.conversationId, next.tabId)
      else this.current.delete(lease.conversationId)
    }
    for (const relay of this.relays.get(lease.conversationId) ?? []) relay.tabGone(lease.tabId)
  }

  private leaseOf(conversationId: string, tabId: number): Lease {
    this.ownerOf(conversationId)
    const lease = [...this.leases.values()].find((entry) => entry.conversationId === conversationId && entry.tabId === tabId)
    if (!lease) throw new UserBrowserError('not_held', `This session does not hold tab ${tabId}.`)
    return lease
  }

  private leasesOf(deviceId: string): Lease[] {
    return [...this.leases.values()].filter((lease) => lease.deviceId === deviceId)
  }
}

/** Names compare as people read them, whatever the case and surrounding spaces. */
function sameLabel(a: string, b: string): boolean {
  return a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase()
}

function leaseKey(deviceId: string, tabId: number): string {
  return `${deviceId}:${tabId}`
}

function sign(secretHex: string, message: string): string {
  return createHmac('sha256', Buffer.from(secretHex, 'hex')).update(message).digest('hex')
}

function sameHex(expected: string, given: string): boolean {
  const a = Buffer.from(expected)
  const b = Buffer.from(given)
  return a.length === b.length && timingSafeEqual(a, b)
}
