import { renderBadge } from './badge.js'
import { Connection } from './connection.js'
import { ENGINE } from './engine-info.js'
import { browserIdentity } from './identity.js'
import { sameLink } from './profiles.js'
import { RequestError, type Owner, type Request } from './protocol.js'
import {
  changeProfile, liveKey, readLocal, readPackagedConfig, readStates, saveLink, disableAll, usable,
  type LiveState, type Profile, type Status,
} from './storage.js'
import { TabController } from './tabs.js'
import { DEFAULT_THEME, readTheme } from './theme.js'

const peers = new Map<string, Peer>()

/** The socket, tab events and requests always travel together, even across a reconnect. */
class Peer {
  status: Status = 'connecting'
  rings: Owner[] = []
  readonly tabs = new TabController(() => this.available(), {
    released: (tabId, reason) => this.connection.emit('tab.released', { tabId, reason }),
    cdpEvent: (tabId, sessionId, method, params) => this.connection.emit('cdp.event', { tabId, sessionId, method, params }),
    changed: () => this.publish(),
  }, () => readTheme(this.profile.theme), () => peers.size > 1 ? new URL(this.profile.link.instance).host : '')

  readonly connection = new Connection({
    handle: (request) => handle(this, request),
    identity: async () => identity(this.profile.enabled),
    status: (status) => {
      if (this.status === status) return
      this.status = status
      if (status === 'connected') this.report()
      if (!usable(status)) {
        this.rings = []
        void this.tabs.releaseAll('switch_off')
        if (status === 'refused') void tryPackagedLink()
      }
      void this.publish()
    },
    named: (label) => void changeProfile(this.profile.link, { label }),
    themed: (theme) => void changeProfile(this.profile.link, { theme: readTheme(theme) }),
    enrolled: async () => {},
  })

  constructor(public profile: Profile) {}

  available(): boolean {
    return peers.get(this.profile.link.instance) === this && this.profile.enabled && usable(this.status)
  }

  report(): void {
    this.connection.emit('state', { enabled: this.profile.enabled })
  }

  async publish(): Promise<void> {
    const { instance, deviceId } = this.profile.link
    if (peers.get(instance) !== this) return
    const state: LiveState = { deviceId, status: this.status, rings: this.rings, held: this.tabs.list() }
    await chrome.storage.session.set({ [liveKey(instance)]: state })
    await refreshBadge()
  }
}

function identity(enabled: boolean) {
  return { ...browserIdentity(enabled), actions: [...ENGINE.actions, 'evaluate'] }
}

// Register synchronously so Chrome wakes the worker for these events.
chrome.runtime.onStartup.addListener(boot)
chrome.runtime.onInstalled.addListener(boot)
chrome.alarms.onAlarm.addListener(boot)
chrome.debugger.onEvent.addListener((source, method, params) => {
  for (const peer of peers.values()) peer.tabs.onDebuggerEvent(source, method, params)
})
chrome.debugger.onDetach.addListener((source, reason) => {
  // Chrome's banner is shared across windows. Cancel remains an emergency stop for all links.
  if (reason === 'canceled_by_user') void disableAll()
  else for (const peer of peers.values()) peer.tabs.onDebuggerDetach(source)
})
chrome.tabs.onRemoved.addListener((tabId) => {
  for (const peer of peers.values()) peer.tabs.onTabRemoved(tabId)
})
chrome.tabs.onUpdated.addListener((tabId, change) => {
  for (const { tabs } of peers.values()) {
    if (change.groupId !== undefined) tabs.onTabGroupChanged(tabId, change.groupId)
    if (change.status === 'complete') tabs.onTabComplete(tabId)
  }
})
chrome.windows.onBoundsChanged.addListener((window) => {
  for (const peer of peers.values()) peer.tabs.onWindowBounds(window)
})
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.profiles) boot()
})
chrome.runtime.onMessage.addListener((message: { type?: string; tabId?: number }, sender, reply) => {
  const tabId = message.tabId ?? sender.tab?.id
  if (message.type !== 'takeBack' || typeof tabId !== 'number') return false
  void pending.then(async () => {
    for (const { tabs } of peers.values()) if (tabs.isHeld(tabId)) await tabs.release(tabId, 'user')
    reply({ ok: true })
  })
  return true
})

// Serialize wake-ups: an old device must finish releasing its tabs before its replacement starts.
let pending = Promise.resolve()
function boot(): void {
  pending = pending.then(sync).catch((error) => console.error('Browser link sync failed', error))
}
boot()

async function sync(): Promise<void> {
  const { profiles } = await readLocal()
  // Apply every switch before awaiting Chrome cleanup, including a global emergency stop.
  const retired: Peer[] = []
  for (const [instance, peer] of peers) {
    const next = profiles.find((p) => sameLink(p.link, peer.profile.link))
    if (next) {
      peer.profile = next
      continue
    }
    peers.delete(instance)
    peer.connection.close()
    retired.push(peer)
  }
  for (const peer of retired) {
    await peer.tabs.releaseAll('switch_off')
    await chrome.storage.session.remove(liveKey(peer.profile.link.instance))
  }
  // Restore every reservation before the first daemon can ask for a list of tabs.
  const added = profiles.filter(({ link }) => !peers.has(link.instance))
  if (added.length) {
    const states = await readStates(added)
    for (const [i, profile] of added.entries()) {
      const peer = new Peer(profile)
      peers.set(profile.link.instance, peer)
      peer.rings = states[i]!.rings
      await peer.tabs.restore(states[i]!.held)
    }
  }
  for (const peer of peers.values()) {
    const { link, enabled } = peer.profile
    if (!enabled) await peer.tabs.releaseAll('switch_off')
    else peer.rings = []
    peer.connection.ensure({ kind: 'link', link })
    peer.report()
    await peer.publish()
  }
  if (!profiles.length) await refreshBadge()
  if (!(await chrome.alarms.get('reconnect'))) await chrome.alarms.create('reconnect', { periodInMinutes: 0.5 })
  await tryPackagedLink()
}

const config = readPackagedConfig()
let enrollment: Connection | undefined

/** Only development builds carry credentials. Never displace a working link with a packaged ticket. */
async function tryPackagedLink(): Promise<void> {
  const { instance, deviceId, secret, ticket } = await config
  if (!instance) return
  const { profiles, spentTicket } = await readLocal()
  const existing = profiles.find((p) => p.link.instance === instance)
  if (existing && peers.get(instance)?.status !== 'refused') return
  if (deviceId && secret) {
    if (!existing) await saveLink({ instance, deviceId, secret })
    return
  }
  if (!ticket || spentTicket === ticket) return
  enrollment ??= new Connection({
    identity: async () => identity(false),
    enrolled: async (link) => {
      enrollment?.close()
      await saveLink(link, ticket)
    },
    handle: async () => ({}),
    status: () => {},
    named: () => {},
    themed: () => {},
  })
  enrollment.ensure({ kind: 'ticket', instance, ticket })
}

async function refreshBadge(): Promise<void> {
  const all = [...peers.values()]
  const active = all.find((peer) => peer.available())
  await renderBadge({
    enabled: Boolean(active),
    held: all.reduce((sum, peer) => sum + peer.tabs.list().length, 0),
    ringing: all.some((peer) => peer.rings.length > 0),
    hue: active?.profile.theme?.hue ?? DEFAULT_THEME.hue,
  })
}

async function handle(peer: Peer, request: Request): Promise<unknown> {
  const { tabs, profile } = peer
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
    case 'engine.call':
      return tabs.engineCall(request.params.tabId, request.params.name, request.params.args)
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
    case 'ring': {
      if (profile.enabled) return {}
      const { owner } = request.params
      peer.rings = [...peer.rings.filter((other) => other.conversationId !== owner.conversationId), owner].slice(-5)
      await peer.publish()
      return {}
    }
    case 'device.label':
      await changeProfile(profile.link, { label: request.params.label })
      return {}
    case 'device.theme':
      await changeProfile(profile.link, { theme: readTheme(request.params) })
      return {}
    default:
      throw new RequestError('unknown_method', `Unknown method ${(request as { method: string }).method}.`)
  }
}
