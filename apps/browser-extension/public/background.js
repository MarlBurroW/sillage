import { serverOrigin } from './cdp.js'
import { enrollmentTarget, eligibleTab, eligiblePage, requestPagePairing } from './connection.js'
import { ClaimedTabBridge } from './fleet.js'

let device = null
let available = false
let socket = null
let online = false
let claim = null
let channel = null
let lastError = null
let enrolling = false
let retryTimer
let markerHeartbeat
let heartbeat
let inventoryTimer
let revision = 0
let barrier = Promise.resolve()
let inventory = new Map()
const port = '/api/browser-extension/devices'

function notify() { chrome.runtime.sendMessage({ type: 'changed' }).catch(() => {}) }
function send(message) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
}
function run(task) {
  barrier = barrier.then(task).catch(() => { if (claim) endClaim() })
  return barrier
}

const bridge = new ClaimedTabBridge(chrome, (message) => {
  if (claim?.ready && available && channel) send({ t: 'cdp', claimId: claim.id, channel, message })
}, () => {
  if (claim?.ready && (bridge.paused || !bridge.granted.has(claim.tabId))) endClaim()
}, null)

const initialized = (async () => {
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
  const { browserDevice } = await chrome.storage.local.get('browserDevice')
  device = browserDevice ?? null
  available = device?.available === true
  const { controlledTab, sharedTabs } = await chrome.storage.session.get(['controlledTab', 'sharedTabs'])
  // A stopped MV3 worker can leave its debugger attached, even across extension updates.
  for (const id of new Set([controlledTab, ...(sharedTabs ?? [])].filter(Number.isInteger))) {
    await bridge.releaseDebugger(id)
    await clearBadge(id)
  }
  await chrome.storage.session.remove(['controlledTab', 'sharedTabs'])
  await chrome.alarms.create('sillage-reconnect', { periodInMinutes: 0.5 })
  await defaultBadge()
  connect()
})()

async function defaultBadge() {
  await chrome.action.setBadgeText({ text: available && online ? 'ON' : '' })
  await chrome.action.setBadgeBackgroundColor({ color: '#575f79' })
}
async function clearBadge(tabId) {
  await Promise.allSettled([
    chrome.action.setBadgeText({ tabId, text: null }),
    chrome.action.setTitle({ tabId, title: '' }),
  ])
}

function scheduleInventory() {
  ++revision
  clearTimeout(inventoryTimer)
  if (online && available) inventoryTimer = setTimeout(() => { void publishInventory().catch(() => socket?.close()) }, 80)
}

async function publishInventory() {
  const turn = ++revision
  if (!available || !online) {
    inventory.clear()
    if (online) send({ t: 'inventory', available: false, tabs: [] })
    return
  }
  const tabs = await chrome.tabs.query({})
  if (turn !== revision || !available || !online) return
  const next = new Map()
  const records = []
  for (const tab of tabs) {
    if (!eligibleTab(tab, device.origin)) continue
    const previous = inventory.get(tab.id)
    // Preserve the controller's handle across ordinary navigation in its chosen tab.
    const handle = previous && (previous.url === tab.url || claim?.tabId === tab.id) ? previous.handle : crypto.randomUUID()
    next.set(tab.id, { handle, url: tab.url })
    records.push({ targetId: handle, title: (tab.title || new URL(tab.url).hostname).slice(0, 2048), url: new URL(tab.url).origin })
    if (records.length === 2000) break
  }
  inventory = next
  send({ t: 'inventory', available: true, tabs: records })
}

function endClaim(notifyServer = true) {
  const current = claim
  if (!current) return
  claim = null
  clearInterval(markerHeartbeat)
  channel = null
  bridge.paused = true
  bridge.granted.clear()
  if (notifyServer) send({ t: 'ended', claimId: current.id })
  run(async () => {
    await bridge.reset()
    await clearBadge(current.tabId)
    await chrome.storage.session.remove('controlledTab')
  })
  notify()
}

function startClaim(message, ws) {
  const selected = [...inventory].find(([, entry]) => entry.handle === message.targetId)
  if (!available || !online || claim || !selected) {
    send({ t: 'claimed', claimId: message.claimId, ok: false })
    return
  }
  const [tabId, offered] = selected
  const current = { id: message.claimId, tabId, ready: false }
  claim = current
  run(async () => {
    try {
      const tab = await chrome.tabs.get(tabId)
      if (claim !== current || !available || !eligibleTab(tab, device.origin) || tab.url !== offered.url) throw new Error('unsupportedTab')
      // Record before attaching so recovery can always retire an orphaned debugger.
      await chrome.storage.session.set({ controlledTab: tabId })
      if (claim !== current) throw new Error('claimEnded')
      bridge.origin = device.origin
      bridge.granted.add(tabId)
      bridge.paused = false
      await bridge.attach(tabId)
      if (socket !== ws || claim !== current) throw new Error('claimEnded')
      current.ready = true
      markerHeartbeat = setInterval(() => {
        const marker = bridge.markers.get(tabId)
        if (marker && claim === current) void marker.refresh().catch(() => {})
      }, 5000)
      send({ t: 'claimed', claimId: current.id, ok: true })
      notify()
    } catch {
      if (socket === ws) send({ t: 'claimed', claimId: current.id, ok: false })
      if (claim === current) endClaim(false)
    }
  })
}

function connect() {
  if (!device || socket) return
  clearTimeout(retryTimer)
  const ws = new WebSocket(device.origin.replace(/^http/, 'ws') + port + '/connect')
  socket = ws
  const timeout = setTimeout(() => { if (!online && socket === ws) ws.close() }, 10000)
  ws.onopen = () => { if (socket === ws) send({ t: 'hello', token: device.token }) }
  ws.onmessage = ({ data }) => {
    if (socket !== ws) return
    let m
    try { m = JSON.parse(data) } catch { ws.close(); return }
    if (m.t === 'device' && m.deviceId === device.deviceId) {
      clearTimeout(timeout)
      online = true
      lastError = null
      clearInterval(heartbeat)
      heartbeat = setInterval(() => send({ t: 'ping' }), 20000)
      void publishInventory()
      void defaultBadge()
      notify()
    } else if (m.t === 'revoke') void forget(false)
    else if (!online) return
    else if (m.t === 'claim') startClaim(m, ws)
    else if (claim && m.claimId === claim.id) {
      const current = claim
      if (m.t === 'release') endClaim(false)
      if (m.t === 'reset') {
        channel = null
        run(async () => {
          if (claim !== current || !current.ready) return
          await bridge.reset()
          if (claim !== current) return
          await bridge.attach(current.tabId)
          if (claim === current) channel = m.channel ?? null
        })
      }
      if (m.t === 'cdp' && m.channel) {
        void barrier.then(() => {
          if (socket !== ws || claim !== current || !current.ready || !available || channel !== m.channel) return
          return bridge.receive(m.message, (response) => {
            if (claim === current && channel === m.channel && available) send({ t: 'cdp', claimId: current.id, channel, message: response })
          })
        })
      }
    }
  }
  ws.onclose = ({ code }) => {
    clearTimeout(timeout)
    if (socket !== ws) return
    socket = null
    online = false
    clearInterval(heartbeat)
    endClaim(false)
    inventory.clear()
    ++revision
    if (code === 4401 || code === 4404) {
      lastError = 'pairingExpired'
      void forget(false)
    } else {
      lastError = 'connectionLost'
      void defaultBadge()
      notify()
      retryTimer = setTimeout(connect, 5000)
    }
  }
  ws.onerror = () => ws.close()
}

async function forget(revoke) {
  if (revoke) send({ t: 'revoke' })
  endClaim(false)
  const old = socket
  socket = null
  online = available = false
  ++revision
  inventory.clear()
  device = null
  clearInterval(heartbeat)
  clearTimeout(retryTimer)
  old?.close()
  await chrome.storage.local.remove('browserDevice')
  await defaultBadge()
  notify()
}

async function state() {
  const active = device ? null : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]
  const target = active && !active.incognito && enrollmentTarget(active.url)
  return { paired: !!device, available, connected: online, connecting: !!socket && !online,
    origin: device?.origin, name: device?.name, controlling: !!claim?.ready, error: lastError,
    candidate: target ? { origin: target.origin, pathname: target.pathname, tabId: active.id, title: new URL(target.origin).host } : null }
}

async function enroll(message) {
  if (device || enrolling) throw new Error('alreadyPaired')
  enrolling = true
  try {
    const origin = serverOrigin(message.origin)
    if (!await chrome.permissions.contains({ origins: [origin + '/*'] })) throw new Error('permissionDenied')
    let code = message.code
    let target
    if (message.type === 'pair-tab') {
      const tab = await chrome.tabs.get(message.tabId)
      target = !tab.incognito && enrollmentTarget(tab.url)
      if (!target || target.origin !== origin || target.pathname !== message.pathname) throw new Error('conversationChanged')
      code = target.code
      if (!code) {
        const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'ISOLATED',
          func: requestPagePairing, args: [origin, target.pathname] })
        if (!result?.result?.code) throw new Error(result?.result?.error ?? 'conversationUnavailable')
        code = result.result.code
      }
    }
    const platform = await chrome.runtime.getPlatformInfo()
    const platformNames = { mac: 'macOS', win: 'Windows', linux: 'Linux', cros: 'ChromeOS' }
    const name = String(message.name || ('Chrome · ' + (platformNames[platform.os] || platform.os))).trim().slice(0, 80)
    const res = await fetch(origin + port + '/redeem', { method: 'POST', credentials: 'omit', redirect: 'error',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: String(code).trim(), name }), signal: AbortSignal.timeout(10000) })
    if (!res.ok) throw new Error(res.status === 429 ? 'rateLimited' : 'invalidCode')
    const data = await res.json()
    if (typeof data.deviceId !== 'string' || typeof data.token !== 'string') throw new Error('connectionFailed')
    const saved = { deviceId: data.deviceId, token: data.token, name: data.name || name, origin, available: false }
    await chrome.storage.local.set({ browserDevice: saved })
    device = saved
    available = false
    lastError = null
    if (target?.code) {
      await chrome.scripting.executeScript({ target: { tabId: message.tabId }, world: 'ISOLATED', args: [origin, target.code],
        func: (host, usedCode) => {
          if (location.origin === host && location.pathname === '/browser-enrollment' && new URLSearchParams(location.hash.slice(1)).get('code') === usedCode) {
            history.replaceState(history.state, '', location.pathname + location.search)
          }
        } }).catch(() => {})
    }
    connect()
  } finally { enrolling = false }
}

let availabilityWrites = Promise.resolve()
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('popup.html') || message.type === 'changed') return false
  const handle = async () => {
    await initialized
    if (message.type === 'pair' || message.type === 'pair-tab') await enroll(message)
    else if (message.type === 'availability' && device) {
      available = message.available === true
      if (!available) endClaim()
      device.available = available
      const saved = { ...device }
      availabilityWrites = availabilityWrites.catch(() => {}).then(() => chrome.storage.local.set({ browserDevice: saved }))
      await publishInventory()
      await availabilityWrites
      await defaultBadge()
      notify()
    } else if (message.type === 'forget') { await availabilityWrites; await forget(true) }
    else if (message.type !== 'state') throw new Error('unknownAction')
    return state()
  }
  handle().then((result) => respond({ ok: true, state: result }), (error) => respond({ ok: false, error: error.message }))
  return true
})

chrome.debugger.onEvent.addListener((source, method, params) => {
  if (!claim || source.tabId !== claim.tabId) return
  if (method === 'Page.frameNavigated' && !source.sessionId && !params.frame.parentId && !eligiblePage(params.frame.url, device.origin)) { endClaim(); return }
  bridge.event(source, method, params)
})
chrome.debugger.onDetach.addListener(({ tabId }) => {
  if (claim?.tabId === tabId && !bridge.intentionalDetaches.has(tabId)) {
    lastError = 'tabDetached'
    endClaim()
  }
})
chrome.tabs.onRemoved.addListener((tabId) => { if (claim?.tabId === tabId) endClaim(); scheduleInventory() })
chrome.tabs.onUpdated.addListener((tabId, delta, tab) => {
  if (claim?.tabId === tabId && !eligibleTab(tab, device.origin)) endClaim()
  if (claim?.tabId === tabId && claim.ready && delta.status === 'complete') {
    const current = claim
    run(async () => { if (claim === current) await bridge.refreshIndicator(tabId) })
  }
  if (delta.title || delta.url || delta.status) scheduleInventory()
})
chrome.tabs.onCreated.addListener(scheduleInventory)
chrome.tabs.onReplaced.addListener((_added, removed) => { if (claim?.tabId === removed) endClaim(); scheduleInventory() })
chrome.alarms.onAlarm.addListener(({ name }) => { if (name === 'sillage-reconnect') void initialized.then(connect) })
