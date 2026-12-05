import { UserBrowserError } from './extension-link.js'
import type { BrowserView, UserBrowserHub } from './hub.js'
import type { Lease } from './relay.js'

/**
 * Browser tools of the user's own browser, served by `mcp/user-browser-mcp.mjs`. Same names and
 * the same snapshot format as Playwright MCP's (the agent browser), so agents need nothing new;
 * underneath, the in-page engine acts from inside hidden tabs, without the debugger.
 */

export type ToolContent = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
export interface ToolResult {
  content: ToolContent[]
  isError?: boolean
}

/** Lets handlers run and renders start before the snapshot that reports an action's effect. */
const SETTLE_MS = 400
/** How long the page an action loads may take to arrive; past this, the tools read what is there. */
const NAVIGATION_TIMEOUT_MS = 15_000
/** Refusals that waiting would not change. */
const LASTING = new Set(['not_held', 'offline', 'switched_off', 'extension_outdated', 'no_conversation'])
/** Agents read snapshots whole; past this, the rest of the page is cut with a note. */
const MAX_SNAPSHOT_CHARS = 60_000

type Args = Record<string, unknown>

export async function callUserBrowserTool(hub: UserBrowserHub, conversationId: string, name: string, args: Args): Promise<ToolResult> {
  const tools = new Tools(hub, conversationId)
  try {
    switch (name) {
      case 'browser_tabs': return await tools.tabs(args)
      case 'browser_navigate': return await tools.navigate(text(args.url, 'url'))
      case 'browser_navigate_back': return await tools.back()
      case 'browser_snapshot': return tools.result(await tools.snapshot(typeof args.depth === 'number' ? args.depth : undefined))
      case 'browser_click': return await tools.act('click', { target: args.target, doubleClick: args.doubleClick === true, button: args.button })
      case 'browser_hover': return await tools.act('hover', { target: args.target })
      case 'browser_select_option': return await tools.act('select', { target: args.target, values: Array.isArray(args.values) ? args.values : [] })
      case 'browser_press_key': return await tools.act('press', { key: text(args.key, 'key') })
      case 'browser_type': return await tools.type(args)
      case 'browser_file_upload': return await tools.act('files', { target: args.target, files: Array.isArray(args.files) ? args.files : [] })
      case 'browser_wait_for': return await tools.waitFor(args)
      case 'browser_evaluate': return await tools.evaluate(args)
      case 'browser_take_screenshot': return await tools.screenshot()
      default: return failure(`Unknown tool ${name}.`)
    }
  } catch (err) {
    return failure(err instanceof Error ? err.message : String(err))
  }
}

class Tools {
  constructor(private readonly hub: UserBrowserHub, private readonly conversationId: string) {}

  result(...parts: string[]): ToolResult {
    return { content: [{ type: 'text', text: parts.join('\n') }] }
  }

  /** The tab the tools act on; agents open or take one first. */
  tab(): number {
    const tabId = this.hub.currentTab(this.conversationId)
    if (tabId === null) throw new Error('No tab of the user\'s browser is open for you yet: open one with browser_navigate, or take one of theirs with browser_tabs (action "list", then "take").')
    return tabId
  }

  async engine(name: string, args: Args = {}, tabId = this.tab()): Promise<unknown> {
    const answer = await this.hub.engineCall(this.conversationId, tabId, name, args)
    if (answer.error) throw new Error(answer.error)
    return answer.value
  }

  async snapshot(depth?: number, tabId = this.tab()): Promise<string> {
    // A page mid-navigation has no document to answer: give it a moment, then retry.
    let last: unknown
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const page = await this.engine('snapshot', depth ? { depth } : {}, tabId) as { url: string; title: string; yaml: string }
        const yaml = page.yaml.length > MAX_SNAPSHOT_CHARS ? `${page.yaml.slice(0, MAX_SNAPSHOT_CHARS)}\n# … snapshot cut: pass a smaller depth to see the structure first.` : page.yaml
        return `### Page\n- Page URL: ${page.url}\n- Page Title: ${page.title}\n### Snapshot\n\`\`\`yaml\n${yaml}\n\`\`\``
      } catch (err) {
        last = err
        await delay(700)
      }
    }
    throw last
  }

  async act(name: string, args: Args): Promise<ToolResult> {
    const tabId = this.tab()
    await this.engine(name, args, tabId)
    await this.settle(tabId)
    return this.result(await this.snapshot(undefined, tabId))
  }

  async type(args: Args): Promise<ToolResult> {
    const tabId = this.tab()
    await this.engine('type', { target: args.target, text: typeof args.text === 'string' ? args.text : '', submit: args.submit === true }, tabId)
    if (args.submit !== true) return this.result(`Typed into ${typeof args.element === 'string' ? args.element : args.target}.`)
    await this.settle(tabId)
    return this.result(await this.snapshot(undefined, tabId))
  }

  /**
   * Waits for what an action caused. When it loads another page, the old document keeps answering
   * until the server replies: reading it would show the page unchanged, and an agent could submit
   * twice. So wait until a new document has replaced it; between the two, nothing answers.
   */
  private async settle(tabId: number): Promise<void> {
    await delay(SETTLE_MS)
    const deadline = Date.now() + NAVIGATION_TIMEOUT_MS
    while (Date.now() < deadline) {
      try {
        const page = await this.engine('page', {}, tabId) as { leaving: boolean; readyState: string }
        if (!page.leaving && page.readyState !== 'loading') return
      } catch (err) {
        if (err instanceof UserBrowserError && LASTING.has(err.code)) return
      }
      await delay(250)
    }
  }

  async navigate(url: string): Promise<ToolResult> {
    const current = this.hub.currentTab(this.conversationId)
    if (current === null) {
      // First page: a hidden tab of the user's window, so they keep what they are doing.
      const lease = await this.hub.open(this.conversationId, url, true)
      await this.waitReady(lease.tabId)
      return this.result(await this.snapshot(undefined, lease.tabId))
    }
    await this.hub.navigate(this.conversationId, current, url)
    return this.result(await this.snapshot(undefined, current))
  }

  async back(): Promise<ToolResult> {
    const tabId = this.tab()
    await this.hub.back(this.conversationId, tabId)
    return this.result(await this.snapshot(undefined, tabId))
  }

  async waitFor(args: Args): Promise<ToolResult> {
    const tabId = this.tab()
    if (typeof args.time === 'number') await delay(Math.min(args.time, 60) * 1000)
    const wanted = typeof args.text === 'string' ? args.text : null
    const gone = typeof args.textGone === 'string' ? args.textGone : null
    if (wanted !== null || gone !== null) {
      const deadline = Date.now() + 30_000
      for (;;) {
        const present = wanted === null || await this.engine('hasText', { text: wanted }, tabId).catch(() => false)
        const absent = gone === null || !(await this.engine('hasText', { text: gone }, tabId).catch(() => true))
        if (present && absent) break
        if (Date.now() > deadline) throw new Error(wanted !== null ? `“${wanted}” did not appear within 30 s.` : `“${gone}” did not disappear within 30 s.`)
        await delay(500)
      }
    }
    return this.result(await this.snapshot(undefined, tabId))
  }

  async evaluate(args: Args): Promise<ToolResult> {
    const value = await this.engine('evaluate', { function: text(args.function, 'function'), ...(typeof args.target === 'string' ? { target: args.target } : {}) })
    return this.result(`### Result\n${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}`)
  }

  async screenshot(): Promise<ToolResult> {
    const { data } = await this.hub.capture(this.conversationId, this.tab())
    return { content: [{ type: 'image', data, mimeType: 'image/png' }] }
  }

  async tabs(args: Args): Promise<ToolResult> {
    const action = text(args.action, 'action')
    const mine = this.hub.held(this.conversationId)
    const pick = () => {
      const index = typeof args.index === 'number' ? args.index : mine.findIndex((lease) => lease.tabId === this.hub.currentTab(this.conversationId))
      const lease = mine[index]
      if (!lease) throw new Error(`No tab at index ${args.index ?? '(current)'}: list them with action "list".`)
      return lease
    }
    switch (action) {
      case 'list': {
        let browsers = await this.hub.browserViews(this.conversationId)
        if (!browsers.some((browser) => browser.state === 'on')) {
          // Nothing to list: the default browser's refusal rings its doorbell and says what to ask.
          await this.hub.listTabs(this.conversationId)
          browsers = await this.hub.browserViews(this.conversationId)
        }
        return this.result(...this.listing(browsers, mine))
      }
      case 'new': {
        const url = typeof args.url === 'string' && args.url ? args.url : 'about:blank'
        const lease = await this.hub.open(this.conversationId, url, true, browserArg(args))
        await this.waitReady(lease.tabId)
        return this.result(await this.snapshot(undefined, lease.tabId))
      }
      case 'select': {
        const lease = pick()
        this.hub.selectTab(this.conversationId, lease.tabId)
        return this.result(await this.snapshot(undefined, lease.tabId))
      }
      case 'take': {
        if (typeof args.tabId !== 'number') throw new Error('Give the tabId of one of the user\'s tabs, from action "list".')
        const lease = await this.hub.take(this.conversationId, args.tabId, 'page', browserArg(args))
        return this.result(await this.snapshot(undefined, lease.tabId))
      }
      case 'close': {
        const lease = pick()
        await this.hub.letGo(this.conversationId, lease.tabId)
        return this.result(lease.openedByAgent ? 'Tab closed.' : 'This tab was the user\'s: handed back to them, still open.')
      }
      case 'release': {
        const lease = pick()
        await this.hub.release(this.conversationId, lease.tabId)
        return this.result('Tab handed back to the user, still open.')
      }
      default:
        throw new Error(`Unknown action "${action}": use list, new, select, take, close or release.`)
    }
  }

  /** One browser: the format agents know from the agent browser. Several: tabs grouped under each name. */
  private listing(browsers: BrowserView[], mine: Lease[]): string[] {
    const current = this.hub.currentTab(this.conversationId)
    const several = browsers.length > 1
    const lines = ['### Your tabs', ...(mine.length ? mine.map((lease, index) => {
      const tab = browsers.find((browser) => browser.deviceId === lease.deviceId)?.tabs.find((entry) => entry.tabId === lease.tabId)
      const where = several ? ` in "${this.hub.labelOf(lease.deviceId)}"` : ''
      return `- ${index}:${lease.tabId === current ? ' (current)' : ''} [${tab?.title ?? ''}](${tab?.url ?? ''})${lease.openedByAgent ? '' : ' (taken from the user)'}${where}`
    }) : ['(none)'])]
    const free = (browser: BrowserView | undefined) => {
      const tabs = (browser?.tabs ?? []).filter((tab) => tab.heldBy === null)
      return tabs.length ? tabs.map((tab) => `- tabId ${tab.tabId}: [${tab.title}](${tab.url})`) : ['(none)']
    }
    const stale = browsers.filter((browser) => browser.outdated && browser.state !== 'offline').map((browser) => `"${browser.label}"`)
    const update = stale.length ? [`The Sillage extension in ${stale.join(', ')} is older than this Sillage's: if something fails there, suggest the user download it again from Settings › Your browser.`] : []
    if (!several) {
      lines.push('### Other tabs of the user\'s browser (action "take" with their tabId)', ...free(browsers[0]), ...update)
      return lines
    }
    for (const browser of browsers.filter((entry) => entry.state === 'on')) {
      const how = browser.isDefault ? 'default browser: new tabs open here; action "take" with a tabId' : `action "new" or "take" with browser "${browser.label}"`
      lines.push(`### Tabs in "${browser.label}" (${how})`, ...free(browser))
    }
    const away = browsers.filter((entry) => entry.state !== 'on')
    if (away.length) {
      lines.push('### Unavailable browsers', ...away.map((browser) => browser.state === 'off'
        ? `- "${browser.label}": its switch is off; if you need it, ask the user to turn it on there`
        : browser.outdated
          ? `- "${browser.label}": its Sillage extension is too old to connect; the user can update it from Settings › Your browser`
          : `- "${browser.label}": not connected (closed, or the Sillage extension is not running there)`))
    }
    return [...lines, ...update]
  }

  /** A freshly opened tab answers once its document exists. */
  private async waitReady(tabId: number): Promise<void> {
    const deadline = Date.now() + 15_000
    while (Date.now() < deadline) {
      const state = await this.engine('ready', {}, tabId).catch(() => null)
      if (state === 'complete' || state === 'interactive') return
      await delay(250)
    }
  }
}

function text(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value) throw new Error(`The \`${name}\` parameter is required.`)
  return value
}

/** The browser an agent names, as the list shows it; none means the default one. */
function browserArg(args: Args): string | undefined {
  return typeof args.browser === 'string' && args.browser.trim() ? args.browser.trim() : undefined
}

function failure(message: string): ToolResult {
  return { content: [{ type: 'text', text: `### Error\n${message}` }], isError: true }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
