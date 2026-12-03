import { renderBadge } from './badge.js'
import { Connection, type Credentials, type Identity } from './connection.js'
import { RequestError, type Owner, type Request } from './protocol.js'
import { readLocal, readPackagedConfig, readSession, writeLocal, writeSession, type Link, type Status } from './storage.js'
import { TabController } from './tabs.js'
import { DEFAULT_THEME, readTheme } from './theme.js'

/**
 * Service worker: keeps the connection to the instance, serves the daemon's requests within what
 * the user's switch allows, and reflects the state on the toolbar icon.
 */

let enabled = false
let rings: Owner[] = []
/** The account's look, for the icon and the frame drawn in held tabs. */
let theme = DEFAULT_THEME
/** Last “Allow User Scripts” state the daemon heard: the user turns it on after linking. */
let reportedScripts: boolean | null = null
/** Held tabs are reloaded once per worker life; later wake-ups only reconnect. */
let restored: Promise<void> | null = null

const tabs = new TabController(() => enabled, {
  released: (tabId, reason) => connection.emit('tab.released', { tabId, reason }),
  cdpEvent: (tabId, sessionId, method, params) => connection.emit('cdp.event', { tabId, sessionId, method, params }),
  changed: () => void refreshBadge(),
}, () => theme)

const connection = new Connection({
  handle,
  status: (status: Status) => {
    void writeSession({ status })
    if (status === 'refused') void relinkFromTicket()
  },
  identity,
  enrolled: async (link: Link) => {
    const { spentTicket } = await readLocal()
    const config = await readPackagedConfig()
    await writeLocal({ link, spentTicket: config.ticket ?? spentTicket })
    connection.ensure({ kind: 'link', link })
  },
  named: (label: string) => void writeLocal({ label }),
  themed: (next) => void writeLocal({ theme: readTheme(next) }),
  latest: (version) => void (version ? writeSession({ latest: version }) : chrome.storage.session.remove('latest')),
})

// Listeners registered synchronously at top level, so each of these events wakes the worker.
chrome.runtime.onStartup.addListener(() => void boot())
chrome.runtime.onInstalled.addListener(() => void boot())
chrome.alarms.onAlarm.addListener(() => void boot())
chrome.debugger.onEvent.addListener((source, method, params) => tabs.onDebuggerEvent(source, method, params))
chrome.debugger.onDetach.addListener((source, reason) => {
  // “Cancel” on Chrome's debugging banner is the emergency stop: it turns the switch off.
  if (reason === 'canceled_by_user') void setEnabled(false)
  else tabs.onDebuggerDetach(source)
})
chrome.tabs.onRemoved.addListener((tabId) => tabs.onTabRemoved(tabId))
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.groupId !== undefined) tabs.onTabGroupChanged(tabId, change.groupId)
  if (change.status === 'complete') tabs.onTabComplete(tabId)
})
chrome.windows.onBoundsChanged.addListener((window) => tabs.onWindowBounds(window))
chrome.storage.onChanged.addListener((changes, area) => {
  // The popup writes the switch; this worker applies it.
  if (area === 'local' && changes.enabled && Boolean(changes.enabled.newValue) !== enabled) void applySwitch(Boolean(changes.enabled.newValue))
  if (area === 'local' && changes.link) void boot()
  if (area === 'local' && changes.theme) {
    theme = readTheme(changes.theme.newValue)
    void refreshBadge()
  }
})
chrome.runtime.onMessage.addListener((message: { type?: string; tabId?: number }, sender, reply) => {
  // From the popup (names the tab) or from the frame drawn in the page (its own tab).
  const tabId = message.tabId ?? sender.tab?.id
  if (message.type === 'takeBack' && typeof tabId === 'number') {
    void tabs.release(tabId, 'user').then(() => reply({ ok: true }))
    return true
  }
  return false
})

void boot()

async function boot(): Promise<void> {
  const local = await readLocal()
  enabled = local.enabled ?? false
  theme = readTheme(local.theme)
  rings = (await readSession()).rings ?? []
  restored ??= tabs.restore()
  await restored
  // Wakes the worker to reconnect after Chrome stopped it, for example while Sillage was down.
  if (!(await chrome.alarms.get('reconnect'))) await chrome.alarms.create('reconnect', { periodInMinutes: 0.5 })
  connection.ensure(await credentials(local.link, local.spentTicket))
  reportState()
  await refreshBadge()
}

/** The switch and user scripts, sent whenever either may have changed (switch, wake-up). */
function reportState(): void {
  const userScripts = typeof chrome.userScripts !== 'undefined'
  if (userScripts !== reportedScripts) void writeSession({ userScripts })
  reportedScripts = userScripts
  connection.emit('state', { enabled, userScripts })
}

/** The stored link, else what the download carried: credentials, or a ticket not yet spent. */
async function credentials(link: Link | undefined, spentTicket: string | undefined): Promise<Credentials | null> {
  if (link) return { kind: 'link', link }
  const config = await readPackagedConfig()
  if (!config.instance) return null
  if (config.deviceId && config.secret) return { kind: 'link', link: { instance: config.instance, deviceId: config.deviceId, secret: config.secret } }
  if (config.ticket && config.ticket !== spentTicket) return { kind: 'ticket', instance: config.instance, ticket: config.ticket }
  return null
}

/**
 * A refused link (device revoked, instance reset) with a fresh download in the folder: drop the
 * link so the next boot enrolls with the new ticket. Re-downloading always links again.
 */
async function relinkFromTicket(): Promise<void> {
  const local = await readLocal()
  if (!local.link) return
  const config = await readPackagedConfig()
  if (!config.instance || !config.ticket || config.ticket === local.spentTicket) return
  // The storage listener reboots the worker's connection with the ticket; the new link brings its
  // name and its account's look.
  await chrome.storage.local.remove(['link', 'label', 'theme'])
}

async function handle(request: Request): Promise<unknown> {
  switch (request.method) {
    case 'tabs.list':
      return { tabs: await tabs.allTabs() }
    case 'tabs.open':
      return tabs.open(request.params.owner, request.params.url, request.params.background ?? false)
    case 'page.run':
      return tabs.run(request.params.tabId, request.params.action, request.params.selector ?? null, request.params.text ?? null)
    case 'tabs.take':
      return tabs.take(request.params.owner, request.params.tabId, request.params.mode ?? 'page')
    case 'tabs.navigate':
      return tabs.navigate(request.params.tabId, request.params.url)
    case 'tabs.back':
      return tabs.back(request.params.tabId)
    case 'tabs.capture':
      return tabs.capture(request.params.tabId)
    case 'engine.set':
      tabs.setEngine({ version: request.params.version, code: request.params.code })
      return {}
    case 'engine.call':
      return tabs.engineCall(request.params.tabId, request.params.version, request.params.name, request.params.args)
    case 'tabs.release':
      await tabs.release(request.params.tabId, null)
      return {}
    case 'tabs.show':
      await tabs.show(request.params.tabId)
      return {}
    case 'tabs.close':
      await tabs.close(request.params.tabId)
      return {}
    case 'cdp.send':
      return tabs.send(request.params.tabId, request.params.sessionId, request.params.method, request.params.params)
    case 'ring':
      await ring(request.params.owner)
      return {}
    case 'device.label':
      await writeLocal({ label: request.params.label })
      return {}
    case 'device.theme':
      await writeLocal({ theme: readTheme(request.params) })
      return {}
    default:
      throw new RequestError('unknown_method', `Unknown method ${(request as { method: string }).method}.`)
  }
}

/** A session needs the browser while it is off: the icon shows “!”, the popup names the session. */
async function ring(owner: Owner): Promise<void> {
  if (enabled) return
  rings = [...rings.filter((other) => other.conversationId !== owner.conversationId), owner].slice(-5)
  await writeSession({ rings })
  await refreshBadge()
}

async function setEnabled(next: boolean): Promise<void> {
  await writeLocal({ enabled: next })
  if (next !== enabled) await applySwitch(next)
}

async function applySwitch(next: boolean): Promise<void> {
  enabled = next
  if (!next) await tabs.releaseAll('switch_off')
  else {
    rings = []
    await writeSession({ rings })
  }
  reportState()
  await refreshBadge()
}

async function refreshBadge(): Promise<void> {
  await renderBadge({ enabled, held: tabs.list().length, ringing: rings.length > 0, hue: theme.hue })
}

async function identity(): Promise<Identity> {
  // `chrome.userScripts` only exists while Chrome's “Allow User Scripts” switch is on for us.
  const userScripts = typeof chrome.userScripts !== 'undefined'
  await writeSession({ userScripts })
  return {
    enabled,
    userAgent: navigator.userAgent,
    version: chrome.runtime.getManifest().version,
    label: browserLabel(),
    userScripts,
  }
}

/** “Chrome · macOS”, shown in Sillage's list of linked browsers. */
function browserLabel(): string {
  const data = (navigator as Navigator & { userAgentData?: { brands?: { brand: string }[]; platform?: string } }).userAgentData
  const known = ['Microsoft Edge', 'Brave', 'Opera', 'Vivaldi', 'Google Chrome', 'Chromium']
  const brand = known.find((name) => data?.brands?.some((entry) => entry.brand === name)) ?? 'Chromium'
  const name = brand.replace(/^(Google|Microsoft) /, '')
  return data?.platform ? `${name} · ${data.platform}` : name
}
