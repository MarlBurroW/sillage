import type { WebSocket as ServerSocket } from 'ws'
import type { CdpTargetInfo } from '@sillage/protocol'

/** A tab a conversation holds, as the hub tracks it. */
export interface Lease {
  deviceId: string
  tabId: number
  conversationId: string
  openedByAgent: boolean
  /** `page` tabs are driven from inside the page and never shown to Playwright. */
  mode: 'debugger' | 'page'
  targetInfo: CdpTargetInfo | null
}

/** What a relay needs from the hub, scoped to its conversation. */
export interface RelayHost {
  held(conversationId: string): Lease[]
  open(conversationId: string, url: string | undefined): Promise<Lease>
  /** Closes a tab the agent opened, releases one it took. */
  letGo(conversationId: string, tabId: number): Promise<void>
  /** Makes a tab the agent opened the visible one of its window; ignored for taken tabs. */
  show(conversationId: string, tabId: number): Promise<void>
  send(conversationId: string, tabId: number, sessionId: string | undefined, method: string, params: Record<string, unknown> | undefined): Promise<unknown>
  userAgent(conversationId: string): string | null
}

/**
 * Commands the relay refuses on the user's own browser: they would export or change state that
 * spans the whole profile (every site's cookies, site permissions, the browser itself). Agents
 * still see what the page shows; this keeps a misled agent from dumping the profile in one call.
 */
const REFUSED: Record<string, string> = {
  'Storage.getCookies': 'Reading every cookie of the user\'s browser is not allowed.',
  'Storage.setCookies': 'Writing cookies into the user\'s browser is not allowed.',
  'Storage.clearCookies': 'Clearing the user\'s cookies is not allowed.',
  'Network.getAllCookies': 'Reading every cookie of the user\'s browser is not allowed.',
  'Network.getCookies': 'Reading cookies is not allowed in the user\'s browser.',
  'Network.setCookie': 'Writing cookies into the user\'s browser is not allowed.',
  'Network.setCookies': 'Writing cookies into the user\'s browser is not allowed.',
  'Network.deleteCookies': 'Deleting the user\'s cookies is not allowed.',
  'Network.clearBrowserCookies': 'Clearing the user\'s cookies is not allowed.',
  'Network.clearBrowserCache': 'Clearing the user\'s cache is not allowed.',
  'Browser.grantPermissions': 'Changing the user\'s site permissions is not allowed.',
  'Browser.setPermission': 'Changing the user\'s site permissions is not allowed.',
  'Browser.resetPermissions': 'Changing the user\'s site permissions is not allowed.',
  'Target.createBrowserContext': 'Isolated contexts do not exist in the user\'s browser: use its tabs.',
  'Target.disposeBrowserContext': 'Isolated contexts do not exist in the user\'s browser.',
}

/** Answered here: closing or crashing the user's browser never reaches it. */
const NO_OPS = new Set(['Browser.close', 'Browser.crash', 'Browser.setDownloadBehavior', 'Target.setDiscoverTargets'])

/**
 * Chrome neither paints a hidden tab nor delivers input to it: measured on Chrome 159, a click
 * sent to a background tab waits forever for Playwright's two-frame stability check, and even
 * with frames emulated the page receives no event at all. So an agent's tabs live in a window of
 * their own where the tab it works in is the active one, and bringing a tab forward is honoured
 * there. A tab taken from the user stays in their window and is never brought forward for them.
 */
const BRING_FORWARD = new Set(['Page.bringToFront', 'Target.activateTarget'])


interface Announced {
  sessionId: string
  targetInfo: CdpTargetInfo
  /** Worker and frame sessions Chrome opened inside this tab, routed back to it. */
  children: Set<string>
}

/**
 * One Playwright connection of one conversation. Playwright expects a whole browser; the relay
 * answers the browser-level commands itself and shows only the tabs this conversation holds, as
 * Playwright's own extension relay does (`playwright-core` `tools/mcp/browserModel.ts`), then
 * forwards page commands to the extension.
 */
export class CdpRelay {
  private autoAttach = false
  private readonly announced = new Map<number, Announced>()

  constructor(
    private readonly socket: ServerSocket,
    readonly conversationId: string,
    private readonly host: RelayHost,
  ) {
    socket.on('message', (raw: Buffer) => {
      let message: { id?: number; sessionId?: string; method?: string; params?: Record<string, unknown> }
      try {
        message = JSON.parse(raw.toString())
      } catch {
        return
      }
      if (typeof message.id !== 'number' || typeof message.method !== 'string') return
      const { id, sessionId } = message
      this.command(message.method, message.params, sessionId).then(
        (result) => this.write({ id, sessionId, result: result ?? {} }),
        (err: unknown) => this.write({ id, sessionId, error: { code: -32000, message: err instanceof Error ? err.message : String(err) } }),
      )
    })
  }

  // Hub notifications.

  tabHeld(lease: Lease): void {
    if (this.autoAttach && lease.mode === 'debugger') this.announce(lease)
  }

  tabGone(tabId: number): void {
    const entry = this.announced.get(tabId)
    if (!entry) return
    this.announced.delete(tabId)
    this.write({ method: 'Target.detachedFromTarget', params: { sessionId: entry.sessionId, targetId: entry.targetInfo.targetId } })
  }

  cdpEvent(tabId: number, sessionId: string | undefined, method: string, params: Record<string, unknown> | undefined): void {
    const entry = this.announced.get(tabId)
    if (!entry) return
    const child = typeof params?.sessionId === 'string' ? params.sessionId : null
    if (child && method === 'Target.attachedToTarget') entry.children.add(child)
    if (child && method === 'Target.detachedFromTarget') entry.children.delete(child)
    if (method === 'Target.targetInfoChanged' && !sessionId) {
      const info = params?.targetInfo as CdpTargetInfo | undefined
      if (info?.targetId === entry.targetInfo.targetId) entry.targetInfo = info
    }
    this.write({ sessionId: sessionId ?? entry.sessionId, method, params })
  }

  close(reason: string): void {
    this.socket.close(1000, reason.slice(0, 120))
  }

  private async command(method: string, params: Record<string, unknown> | undefined, sessionId: string | undefined): Promise<unknown> {
    const refusal = REFUSED[method]
    if (refusal) throw new Error(refusal)
    if (NO_OPS.has(method)) return {}

    if (!sessionId) {
      if (method === 'Target.activateTarget') {
        const tab = [...this.announced.entries()].find(([, entry]) => entry.targetInfo.targetId === params?.targetId)
        if (tab) await this.host.show(this.conversationId, tab[0])
        return {}
      }
      switch (method) {
        case 'Browser.getVersion': {
          const userAgent = this.host.userAgent(this.conversationId) ?? ''
          const version = /Chrome\/([\d.]+)/.exec(userAgent)?.[1] ?? '0'
          return { protocolVersion: '1.3', product: `Chrome/${version}`, revision: '', userAgent, jsVersion: '' }
        }
        case 'Target.setAutoAttach':
          this.autoAttach = true
          for (const lease of this.host.held(this.conversationId)) if (lease.mode === 'debugger') this.announce(lease)
          return {}
        case 'Target.getTargetInfo':
          return { targetInfo: { targetId: 'browser', type: 'browser', title: '', url: '', attached: true, canAccessOpener: false } }
        case 'Target.getTargets':
          return { targetInfos: [...this.announced.values()].map((entry) => ({ ...entry.targetInfo, attached: true })) }
        case 'Target.getBrowserContexts':
          return { browserContextIds: [] }
        case 'Target.createTarget': {
          const url = typeof params?.url === 'string' ? params.url : undefined
          const lease = await this.host.open(this.conversationId, url)
          this.announce(lease)
          return { targetId: lease.targetInfo?.targetId }
        }
        case 'Target.closeTarget': {
          const tab = [...this.announced.entries()].find(([, entry]) => entry.targetInfo.targetId === params?.targetId)
          if (!tab) return { success: false }
          await this.host.letGo(this.conversationId, tab[0])
          this.tabGone(tab[0])
          return { success: true }
        }
      }
      // Other browser-level commands go through any held tab, as Chrome answers them per browser.
      const first = this.announced.keys().next()
      if (first.done) throw new Error('No tab of the user\'s browser is open for this session yet: open one with browser_navigate.')
      return this.host.send(this.conversationId, first.value, undefined, method, params)
    }

    for (const [tabId, entry] of this.announced) {
      if (entry.sessionId === sessionId) {
        if (method === 'Target.getTargetInfo') return { targetInfo: entry.targetInfo }
        if (BRING_FORWARD.has(method)) {
          await this.host.show(this.conversationId, tabId)
          return {}
        }
        return this.host.send(this.conversationId, tabId, undefined, method, params)
      }
      if (entry.children.has(sessionId)) return this.host.send(this.conversationId, tabId, sessionId, method, params)
    }
    throw new Error(`No tab of this session answers to ${sessionId}; it may have been handed back to the user.`)
  }

  private announce(lease: Lease): void {
    if (this.announced.has(lease.tabId) || !lease.targetInfo) return
    const entry: Announced = { sessionId: `user-tab-${lease.tabId}`, targetInfo: lease.targetInfo, children: new Set() }
    this.announced.set(lease.tabId, entry)
    this.write({
      method: 'Target.attachedToTarget',
      params: { sessionId: entry.sessionId, targetInfo: { ...lease.targetInfo, attached: true }, waitingForDebugger: false },
    })
  }

  private write(message: object): void {
    if (this.socket.readyState === this.socket.OPEN) this.socket.send(JSON.stringify(message))
  }
}
