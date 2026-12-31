import { oklchHex } from './color.js'
import { ENGINE } from './engine-info.js'
import { DEFAULT_GROUP_COLOR, GROUP_COLORS } from './groups.js'
import { actInPage, overlayInPage, type PageAction, type PageResult } from './page.js'
import { RequestError, type Owner, type ReleaseReason, type TabInfo, type Theme } from './protocol.js'
import type { HeldTab } from './storage.js'

// One controller per link, but only one owner per Chrome tab, including during attach and detach.
const claims = new Set<number>()

const DEBUGGER_VERSION = '1.3'

/** Points the debugger's evaluation at the element a snapshot reference names (see `evaluate`). */
const EVALUATE_MARK = 'data-sillage-evaluate'

/**
 * How long an evaluation keeps the debugger on a tab driven from the page. While any debugger is
 * on, Chrome shows its banner in every window, and removes it 5 s after the last one leaves: each
 * time it comes or goes, every page of the user's browser changes height, which is enough to move
 * a YouTube Shorts feed to another video (measured on Chrome 160). Kept between an agent's calls,
 * the banner comes and goes once per burst of work instead of with every call.
 */
const DEBUGGER_KEPT_MS = 60_000

/** Tab group labels stay short in the tab strip. */
const GROUP_TITLE_MAX = 28

/** Pages Chrome never lets an extension debug; refusing early gives a clearer reason. */
const RESTRICTED = /^(chrome|chrome-extension|chrome-untrusted|devtools|edge|brave|view-source):|^https:\/\/(chrome\.google\.com\/webstore|chromewebstore\.google\.com)/

interface Events {
  /** A held tab went back to the user without the daemon asking. */
  released: (tabId: number, reason: ReleaseReason) => void
  cdpEvent: (tabId: number, sessionId: string | undefined, method: string, params: Record<string, unknown> | undefined) => void
  changed: () => Promise<void>
}

/** The debugger an evaluation put on a tab driven from the page, kept for the next one. */
interface KeptDebugger {
  attached: Promise<void>
  /** Evaluations running through it: the countdown starts when the last one ends. */
  calls: number
  timer: ReturnType<typeof setTimeout> | null
}

/**
 * Tabs under agents' control. Only these ever get the debugger, and only while the switch is on:
 * the checks live here rather than in the daemon so the user's switch holds whatever the server
 * asks.
 */
export class TabController {
  private readonly held = new Map<number, HeldTab>()
  /** Group operations in flight: their own `groupId` change events are not the user's doing. */
  private readonly grouping = new Set<number>()
  /** Tabs driven from the page that still have the debugger of their last evaluation. */
  private readonly kept = new Map<number, KeptDebugger>()
  /** Kept debuggers being taken off, which a new evaluation waits for before attaching again. */
  private readonly detaching = new Map<number, Promise<void>>()
  private lastForward = 0

  constructor(
    private readonly isEnabled: () => boolean,
    private readonly events: Events,
    private readonly look: () => Theme,
    private readonly instanceName: () => string,
  ) {}

  /**
   * After a worker restart: keep page tabs still open and debugger tabs still attached. A page tab
   * still attached kept the debugger of an evaluation, whose countdown died with the old worker:
   * it comes off now rather than leave Chrome's banner up.
   */
  async restore(held: HeldTab[]): Promise<void> {
    if (!held.length) return
    const targets = await chrome.debugger.getTargets()
    const attached = new Set(targets.filter((target) => target.attached && target.tabId !== undefined).map((target) => target.tabId))
    const open = new Set((await chrome.tabs.query({})).map((tab) => tab.id))
    for (const tab of held) {
      const mode = tab.mode ?? 'debugger'
      if (claims.has(tab.tabId)) continue
      if (mode === 'page' ? open.has(tab.tabId) : attached.has(tab.tabId)) {
        claims.add(tab.tabId)
        this.held.set(tab.tabId, { ...tab, mode })
      }
      // Fails harmlessly when the debugger on it is someone else's (DevTools).
      if (mode === 'page' && attached.has(tab.tabId)) await chrome.debugger.detach({ tabId: tab.tabId }).catch(() => {})
    }
  }

  list(): HeldTab[] {
    return [...this.held.values()]
  }

  isHeld(tabId: number): boolean {
    return this.held.has(tabId)
  }

  async allTabs(): Promise<TabInfo[]> {
    this.assertEnabled()
    const tabs = await chrome.tabs.query({})
    return tabs
      .filter((tab) => tab.id !== undefined && (!claims.has(tab.id) || this.held.has(tab.id)) && !(tab.url ?? '').startsWith(`chrome-extension://${chrome.runtime.id}/`))
      .map((tab) => {
        const held = this.held.get(tab.id!)
        return {
          tabId: tab.id!,
          windowId: tab.windowId,
          title: tab.title ?? '',
          url: tab.url ?? tab.pendingUrl ?? '',
          active: tab.active,
          heldBy: held?.owner.conversationId ?? null,
          openedByAgent: held?.openedByAgent ?? false,
        }
      })
  }

  async take(owner: Owner, tabId: number, mode: HeldTab['mode'] = 'page'): Promise<{ tabId: number; targetInfo: unknown }> {
    this.assertEnabled()
    const existing = this.held.get(tabId)
    if (existing && existing.owner.conversationId !== owner.conversationId) {
      throw new RequestError('held_by_other', `Tab ${tabId} is already held by another session (“${existing.owner.title}”).`)
    }
    if (existing) return { tabId, targetInfo: existing.mode === 'debugger' ? await this.targetInfo(tabId) : null }
    this.assertFree(tabId)
    const tab = await chrome.tabs.get(tabId).catch(() => null)
    if (!tab) throw new RequestError('no_tab', `No tab ${tabId} in this browser.`)
    if (RESTRICTED.test(tab.url ?? '')) throw new RequestError('restricted', 'Chrome does not let extensions control this page (browser settings, extensions, the Web Store).')
    return this.adopt(owner, tab, false, mode)
  }

  /**
   * In the session's own window, the agent's tab being the active one: Chrome only paints and
   * feeds input to a tab that is on screen. A background tab of the user's window drops every
   * click (measured on Chrome 159), and so does a window macOS opened unfocused, which it puts
   * behind the active one (measured on the user's Mac). So the window opens in front, beside the
   * user's own, and comes back in front while the agent acts (`send`).
   */
  async open(owner: Owner, url: string | undefined, background = false): Promise<{ tabId: number; targetInfo: unknown }> {
    this.assertEnabled()
    const target = url || 'about:blank'
    if (background) {
      // Driven from inside the page: a background tab of the user's window is enough, nothing
      // pops up and nothing takes the focus.
      const tab = await chrome.tabs.create({ url: target, active: false })
      return this.adopt(owner, tab, true, 'page')
    }
    const windowId = this.list().find((held) => held.openedByAgent && held.owner.conversationId === owner.conversationId)?.windowId
    const existing = windowId === undefined ? null : await chrome.windows.get(windowId).catch(() => null)
    let tab: chrome.tabs.Tab | undefined
    if (existing) tab = await chrome.tabs.create({ windowId: existing.id!, url: target, active: true })
    else {
      const bounds = await this.windowBounds()
      const created = await chrome.windows.create({ url: target, focused: true, state: 'normal', ...bounds })
      // Chrome on Linux ignores creation bounds (measured with Chrome 159); an update applies them.
      if (created?.id !== undefined && bounds.width) await chrome.windows.update(created.id, bounds).catch(() => {})
      tab = created?.tabs?.[0]
    }
    if (!tab?.id) throw new RequestError('open_failed', 'Chrome did not open the tab.')
    return this.adopt(owner, tab, true)
  }

  /** Where the user last put a session window, else the right half of their current window. */
  private async windowBounds(): Promise<chrome.windows.CreateData> {
    const { agentWindow } = (await chrome.storage.local.get('agentWindow')) as { agentWindow?: chrome.windows.CreateData }
    if (agentWindow) return agentWindow
    const current = await chrome.windows.getLastFocused().catch(() => null)
    if (!current || current.left === undefined || current.top === undefined || !current.width || !current.height) return {}
    const width = Math.max(520, Math.round(current.width / 2))
    return { left: current.left + current.width - width, top: current.top, width, height: current.height }
  }

  /** Remembers a session window the user moved or resized, for the next one. */
  onWindowBounds(window: chrome.windows.Window): void {
    if (!this.list().some((held) => held.openedByAgent && held.windowId === window.id)) return
    const { left, top, width, height } = window
    if (left === undefined || top === undefined || !width || !height || window.state !== 'normal') return
    void chrome.storage.local.set({ agentWindow: { left, top, width, height } })
  }

  /** Brings an agent's tab forward: the active tab of its window, and that window in front. */
  async show(tabId: number): Promise<void> {
    this.assertEnabled()
    const held = this.held.get(tabId)
    if (!held?.openedByAgent) return
    await chrome.tabs.update(tabId, { active: true })
    await this.bringForward(held, true)
  }

  /**
   * Puts the window of a tab the agent acts in back in front when the user covered it, at most
   * once a second: a single tool call sends bursts of commands. A taken tab also becomes the
   * active tab of the user's window, since the user pointed the agent at it.
   */
  private async bringForward(held: HeldTab, force = false): Promise<void> {
    const now = Date.now()
    if (!force && now - this.lastForward < 1000) return
    this.lastForward = now
    const window = await chrome.windows.get(held.windowId).catch(() => null)
    if (!window) return
    if (!held.openedByAgent) {
      const tab = await chrome.tabs.get(held.tabId).catch(() => null)
      if (tab && !tab.active) await chrome.tabs.update(held.tabId, { active: true }).catch(() => {})
    }
    if (!window.focused || window.state === 'minimized') {
      await chrome.windows.update(held.windowId, window.state === 'minimized' ? { focused: true, state: 'normal' } : { focused: true }).catch(() => {})
    }
  }

  /** Detaches and hands the tab back, still open, in the group it came from when that still exists. */
  async release(tabId: number, reason: ReleaseReason | null): Promise<void> {
    const held = this.held.get(tabId)
    if (!held) return
    this.held.delete(tabId)
    if (held.mode === 'debugger') await chrome.debugger.detach({ tabId }).catch(() => {})
    else await this.dropKeptDebugger(tabId)
    if (reason !== 'tab_closed') {
      await this.overlay(held, false)
      await this.ungroup(held)
    }
    claims.delete(tabId)
    if (reason) this.events.released(tabId, reason)
    await this.events.changed()
  }

  async releaseAll(reason: ReleaseReason): Promise<void> {
    for (const tabId of [...this.held.keys()]) await this.release(tabId, reason)
  }

  /** Only tabs an agent opened: a tab taken from the user stays theirs to close. */
  async close(tabId: number): Promise<void> {
    const held = this.held.get(tabId)
    if (!held) throw new RequestError('not_held', `Tab ${tabId} is not held.`)
    if (!held.openedByAgent) throw new RequestError('not_opened_by_agent', 'This tab belongs to the user: release it instead of closing it.')
    this.held.delete(tabId)
    // Off before closing: a tab Chrome refuses to close (a drag under way) would keep it otherwise.
    await this.dropKeptDebugger(tabId)
    await chrome.tabs.remove(tabId).catch(() => {})
    claims.delete(tabId)
    await this.events.changed()
  }

  async send(tabId: number, sessionId: string | undefined, method: string, params: Record<string, unknown> | undefined): Promise<unknown> {
    this.assertEnabled()
    const held = this.requireHeld(tabId)
    if (held.mode !== 'debugger') throw new RequestError('page_mode', `Tab ${tabId} is driven from inside the page, not through the debugger.`)
    await this.bringForward(held)
    this.assertCurrent(tabId, held)
    const target: chrome.debugger.DebuggerSession = sessionId ? { tabId, sessionId } : { tabId }
    return chrome.debugger.sendCommand(target, method, params)
  }

  /**
   * One action of the page engine this extension carries, in its isolated world. A new document
   * has no engine yet: it is installed from the packaged file, then the call is replayed.
   * `evaluate`, the agent's own function, goes through the debugger instead.
   */
  async engineCall(tabId: number, name: string, args: Record<string, unknown> | undefined): Promise<unknown> {
    this.assertEnabled()
    const held = this.requireHeld(tabId)
    return name === 'evaluate' ? this.evaluate(held, args ?? {}) : this.inPage(held, name, args ?? {})
  }

  private async inPage(held: HeldTab, name: string, args: Record<string, unknown>): Promise<unknown> {
    const { tabId } = held
    const call = async (): Promise<unknown> => (await chrome.scripting.executeScript({ target: { tabId }, func: callEngine, args: [ENGINE.version, name, args], injectImmediately: true }))[0]?.result
    let result = await call()
    if (result && typeof result === 'object' && 'needsEngine' in result) {
      this.assertCurrent(tabId, held)
      await chrome.scripting.executeScript({ target: { tabId }, files: ['engine.js'], injectImmediately: true })
      this.assertCurrent(tabId, held)
      result = await call()
    }
    return result ?? { error: 'The page did not answer: it may still be loading, or Chrome protects it.' }
  }

  /**
   * The agent's own function, in the page's main world through the debugger: the Chrome Web Store
   * only lets an extension run code it did not ship that way. Chrome shows its debugging banner in
   * every window while the debugger is on, and a tab driven from the page keeps it for the next
   * call (`DEBUGGER_KEPT_MS`). A snapshot reference reaches the function as its argument through
   * an attribute the engine sets and the evaluation removes.
   */
  private async evaluate(held: HeldTab, args: Record<string, unknown>): Promise<unknown> {
    const { tabId } = held
    const source = typeof args.function === 'string' ? args.function.trim() : ''
    if (!source) return { error: 'A `function` to evaluate is required.' }
    let mark: string | null = null
    if (typeof args.target === 'string' && args.target) {
      mark = crypto.randomUUID()
      const marked = (await this.inPage(held, 'mark', { target: args.target, name: EVALUATE_MARK, value: mark })) as { error?: string } | null
      if (marked?.error) return marked
    }
    // A tab held through the debugger already has it; any other borrows it.
    let kept: KeptDebugger | null = null
    if (held.mode !== 'debugger') {
      try {
        kept = await this.keepDebugger(held)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        return { error: /already attached/i.test(message) ? 'Another debugger (DevTools or another extension) controls this tab, so the function cannot run there now.' : message }
      }
    }
    try {
      this.assertCurrent(tabId, held)
      const reply = (await chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', { expression: evaluation(source, mark), awaitPromise: true, returnByValue: true })) as
        { result?: { value?: unknown }; exceptionDetails?: { text?: string; exception?: { description?: string } } } | undefined
      if (reply?.exceptionDetails) return { error: reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text ?? 'The function threw.' }
      return { value: reply?.result?.value }
    } finally {
      if (kept) this.doneWithDebugger(tabId, kept)
    }
  }

  /** The debugger for an evaluation in a tab driven from the page: the one kept there, or a new one. */
  private async keepDebugger(held: HeldTab): Promise<KeptDebugger> {
    // A countdown that just ran out may still be taking the previous one off.
    const { tabId } = held
    await this.detaching.get(tabId)
    this.assertCurrent(tabId, held)
    let kept = this.kept.get(tabId)
    if (!kept) {
      kept = { attached: chrome.debugger.attach({ tabId }, DEBUGGER_VERSION), calls: 0, timer: null }
      this.kept.set(tabId, kept)
    }
    kept.calls++
    if (kept.timer) clearTimeout(kept.timer)
    kept.timer = null
    try {
      await kept.attached
    } catch (err) {
      if (this.kept.get(tabId) === kept) this.kept.delete(tabId)
      throw err
    }
    return kept
  }

  /** An evaluation ended: once none runs, the debugger stays `DEBUGGER_KEPT_MS`, then comes off. */
  private doneWithDebugger(tabId: number, kept: KeptDebugger): void {
    if (this.kept.get(tabId) !== kept || --kept.calls > 0) return
    kept.timer = setTimeout(() => void this.dropKeptDebugger(tabId), DEBUGGER_KEPT_MS)
  }

  /** Takes a kept debugger off at once: its time is up, or the tab leaves the agent. */
  private async dropKeptDebugger(tabId: number): Promise<void> {
    if (!this.kept.has(tabId)) return
    this.forgetKeptDebugger(tabId)
    const detached = chrome.debugger.detach({ tabId }).catch(() => {})
    this.detaching.set(tabId, detached)
    await detached
    if (this.detaching.get(tabId) === detached) this.detaching.delete(tabId)
  }

  /** A kept debugger that left on its own: the tab closed, or the user cancelled Chrome's banner. */
  private forgetKeptDebugger(tabId: number): void {
    const kept = this.kept.get(tabId)
    if (kept?.timer) clearTimeout(kept.timer)
    this.kept.delete(tabId)
  }

  /** Loads a URL in a held tab and returns once it finished loading (or after 30 s). */
  async navigate(tabId: number, url: string): Promise<{ url: string; title: string }> {
    this.assertEnabled()
    const held = this.requireHeld(tabId)
    const loaded = waitForLoad(tabId)
    await chrome.tabs.update(tabId, { url })
    await loaded
    const tab = await chrome.tabs.get(tabId)
    this.assertCurrent(tabId, held)
    return { url: tab.url ?? url, title: tab.title ?? '' }
  }

  async back(tabId: number): Promise<{ url: string; title: string }> {
    this.assertEnabled()
    const held = this.requireHeld(tabId)
    const loaded = waitForLoad(tabId)
    await chrome.tabs.goBack(tabId)
    await loaded
    const tab = await chrome.tabs.get(tabId)
    this.assertCurrent(tabId, held)
    return { url: tab.url ?? '', title: tab.title ?? '' }
  }

  /** Chrome only captures what a window shows: a hidden tab gets a clear refusal instead. */
  async capture(tabId: number): Promise<{ data: string }> {
    this.assertEnabled()
    const held = this.requireHeld(tabId)
    const tab = await chrome.tabs.get(tabId)
    const window = await chrome.windows.get(tab.windowId)
    if (!tab.active || window.state === 'minimized') {
      throw new RequestError('hidden', 'The tab is not on screen and Chrome only captures what it shows: read the page with browser_snapshot instead.')
    }
    this.assertCurrent(tabId, held)
    const url = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' })
    this.assertCurrent(tabId, held)
    return { data: url.replace(/^data:image\/png;base64,/, '') }
  }

  /** One action inside a held tab, hidden or not. */
  async run(tabId: number, action: PageAction, selector: string | null, text: string | null): Promise<PageResult> {
    this.assertEnabled()
    this.requireHeld(tabId)
    const [frame] = await chrome.scripting.executeScript({ target: { tabId }, func: actInPage, args: [action, selector, text] })
    return (frame?.result as PageResult | undefined) ?? { ok: false, error: 'The page did not answer.' }
  }

  /** A held tab finished loading a page: the new document needs its frame again. */
  onTabComplete(tabId: number): void {
    const held = this.held.get(tabId)
    if (held) void this.overlay(held, true)
  }

  private async overlay(held: HeldTab, show: boolean): Promise<void> {
    const session = [this.instanceName(), held.owner.title || chrome.i18n.getMessage('untitledSession')].filter(Boolean).join(' · ')
    const { hue } = this.look()
    // The account's wake, as hex: the page's CSS may not know the colour spaces Sillage uses.
    const colors = { from: oklchHex(0.66, 0.18, hue), to: oklchHex(0.66, 0.18, hue + 40), ground: oklchHex(0.2, 0.02, hue) }
    // Pages Chrome protects, or a tab still loading, refuse scripts: the frame comes on completion.
    await chrome.scripting.executeScript({ target: { tabId: held.tabId }, func: overlayInPage, args: [show, session, chrome.i18n.getMessage('takeBack'), colors] }).catch(() => {})
  }

  // Chrome events, wired by the worker at top level.

  onDebuggerEvent(source: chrome.debugger.DebuggerSession, method: string, params: object | undefined): void {
    if (source.tabId === undefined || !this.held.has(source.tabId)) return
    this.events.cdpEvent(source.tabId, source.sessionId, method, params as Record<string, unknown> | undefined)
  }

  onDebuggerDetach(source: chrome.debugger.Debuggee): void {
    if (source.tabId === undefined) return
    // A tab driven from the page only had the debugger for evaluations: it stays held, and the
    // next evaluation attaches again.
    this.forgetKeptDebugger(source.tabId)
    if (this.held.get(source.tabId)?.mode !== 'debugger') return
    void this.release(source.tabId, 'debugger_detached')
  }

  onTabRemoved(tabId: number): void {
    this.forgetKeptDebugger(tabId)
    if (!this.held.has(tabId)) return
    void this.release(tabId, 'tab_closed')
  }

  /** Dragging a tab out of its agent group hands it back. */
  onTabGroupChanged(tabId: number, groupId: number): void {
    const held = this.held.get(tabId)
    if (!held || this.grouping.has(tabId) || held.groupId === null || groupId === held.groupId) return
    held.groupId = null
    void this.release(tabId, 'user')
  }

  private async adopt(owner: Owner, tab: chrome.tabs.Tab, openedByAgent: boolean, mode: HeldTab['mode'] = 'debugger'): Promise<{ tabId: number; targetInfo: unknown }> {
    const tabId = tab.id!
    this.assertEnabled()
    this.assertFree(tabId)
    claims.add(tabId)
    if (mode === 'debugger') {
      try {
        await chrome.debugger.attach({ tabId }, DEBUGGER_VERSION)
      } catch (err) {
        claims.delete(tabId)
        if (openedByAgent) await chrome.tabs.remove(tabId).catch(() => {})
        const message = err instanceof Error ? err.message : String(err)
        throw new RequestError('attach_failed', /already attached/i.test(message)
          ? 'Another debugger (DevTools or another extension) already controls this tab.'
          : message)
      }
    }
    if (!this.isEnabled()) {
      if (mode === 'debugger') await chrome.debugger.detach({ tabId }).catch(() => {})
      claims.delete(tabId)
      throw new RequestError('switched_off', 'Access ended while taking the tab.')
    }
    const held: HeldTab = {
      tabId,
      windowId: tab.windowId,
      owner,
      openedByAgent,
      mode,
      groupId: null,
      previousGroupId: tab.groupId !== undefined && tab.groupId >= 0 ? tab.groupId : null,
    }
    this.held.set(tabId, held)
    await this.group(held)
    this.assertCurrent(tabId, held)
    await this.overlay(held, true)
    this.assertCurrent(tabId, held)
    await this.events.changed()
    this.assertCurrent(tabId, held)
    return { tabId, targetInfo: mode === 'debugger' ? await this.targetInfo(tabId) : null }
  }

  private async targetInfo(tabId: number): Promise<unknown> {
    const result = (await chrome.debugger.sendCommand({ tabId }, 'Target.getTargetInfo')) as { targetInfo?: unknown } | undefined
    return result?.targetInfo
  }

  /** One group per session and window, titled after the session: the visible sign of control. */
  private async group(held: HeldTab): Promise<void> {
    const sibling = this.list().find((other) => other !== held && other.owner.conversationId === held.owner.conversationId
      && other.windowId === held.windowId && other.groupId !== null)
    this.grouping.add(held.tabId)
    try {
      const groupId = await chrome.tabs.group(sibling?.groupId != null
        ? { tabIds: [held.tabId], groupId: sibling.groupId }
        : { tabIds: [held.tabId], createProperties: { windowId: held.windowId } })
      held.groupId = groupId
      if (!sibling) {
        await chrome.tabGroups.update(groupId, {
          title: shorten(held.owner.title || chrome.i18n.getMessage('untitledSession')),
          color: GROUP_COLORS[held.owner.agent ?? ''] ?? DEFAULT_GROUP_COLOR,
          collapsed: false,
        })
      }
    } catch {
      // Groups are a courtesy: some Chromium browsers lack them, control works without.
      held.groupId = null
    } finally {
      this.grouping.delete(held.tabId)
    }
  }

  private async ungroup(held: HeldTab): Promise<void> {
    const tab = await chrome.tabs.get(held.tabId).catch(() => null)
    if (!tab || held.groupId === null || tab.groupId !== held.groupId) return
    this.grouping.add(held.tabId)
    try {
      const previous = held.previousGroupId === null ? null : await chrome.tabGroups.get(held.previousGroupId).catch(() => null)
      if (previous && previous.windowId === tab.windowId) await chrome.tabs.group({ tabIds: [held.tabId], groupId: previous.id })
      else await chrome.tabs.ungroup(held.tabId)
    } catch {
      // The tab or its window may be closing.
    } finally {
      this.grouping.delete(held.tabId)
    }
  }

  private assertEnabled(): void {
    if (!this.isEnabled()) throw new RequestError('switched_off', 'The user has turned off Sillage access in this browser.')
  }

  private requireHeld(tabId: number): HeldTab {
    const held = this.held.get(tabId)
    if (!held) throw new RequestError('not_held', `Tab ${tabId} is not held by an agent.`)
    return held
  }

  private assertFree(tabId: number): void {
    if (claims.has(tabId)) throw new RequestError('held_by_other', 'This tab is already held by another session.')
  }

  private assertCurrent(tabId: number, held: HeldTab): void {
    this.assertEnabled()
    if (this.held.get(tabId) !== held) throw new RequestError('not_held', 'This tab has been released.')
  }
}

/**
 * Runs in the page's isolated world, where `engine.js` installed the engine: Chrome serializes this
 * function, so it must stand alone. A missing or older engine asks for the packaged one.
 */
function callEngine(version: string, name: string, args: Record<string, unknown>): unknown {
  const engine = (globalThis as { __sillageEngine?: { version: string; call(name: string, args: Record<string, unknown>): unknown } }).__sillageEngine
  return engine && engine.version === version ? engine.call(name, args) : { needsEngine: true }
}

/** The expression the debugger evaluates: the agent's function, its element if any, a JSON-safe result. */
function evaluation(source: string, mark: string | null): string {
  const element = mark
    ? `(() => { const node = document.querySelector('[${EVALUATE_MARK}="${mark}"]'); node?.removeAttribute('${EVALUATE_MARK}'); return node })()`
    : 'null'
  return `(async () => { const fn = (${source}); const element = ${element}; return (${serializable.toString()})(await (element ? fn(element) : fn())) })()`
}

/** Results travel back as JSON: elements and cycles become descriptions. Sent as source: standalone. */
function serializable(value: unknown): unknown {
  if (value === undefined) return 'undefined'
  if (value instanceof Element) return `<${value.tagName.toLowerCase()}${value.id ? `#${value.id}` : ''}> ${(value.textContent || '').trim().slice(0, 200)}`
  try {
    const json = JSON.stringify(value)
    return json === undefined ? String(value) : JSON.parse(json)
  } catch {
    return String(value)
  }
}

/**
 * Resolves when the tab finished loading the navigation started after this call, after 30 s, or
 * after 3 s without any loading (a same-document navigation never reports one).
 */
function waitForLoad(tabId: number, timeoutMs = 30_000): Promise<void> {
  return new Promise((resolve) => {
    let started = false
    const finish = () => {
      clearTimeout(timer)
      clearTimeout(idle)
      chrome.tabs.onUpdated.removeListener(listener)
      resolve()
    }
    const listener = (id: number, change: { status?: string }) => {
      if (id !== tabId) return
      if (change.status === 'loading') started = true
      if (change.status === 'complete' && started) finish()
    }
    const timer = setTimeout(finish, timeoutMs)
    const idle = setTimeout(() => { if (!started) finish() }, 3000)
    chrome.tabs.onUpdated.addListener(listener)
  })
}

function shorten(title: string): string {
  return title.length > GROUP_TITLE_MAX ? `${title.slice(0, GROUP_TITLE_MAX - 1)}…` : title
}

export type { HeldTab }
