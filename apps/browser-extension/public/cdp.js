/**
 * chrome.debugger exposes page sessions rather than a browser socket. This adapter supplies the
 * browser-level handshake Playwright needs, and resolves every command against explicit grants.
 * There is intentionally no pass-through for browser-wide storage or arbitrary targets.
 */
export class TabBridge {
  constructor(browser, send, changed = () => {}, userAgent = globalThis.navigator?.userAgent ?? '') {
    this.chrome = browser
    this.send = send
    this.changed = changed
    this.granted = new Set()
    this.sessions = new Map()
    this.attaching = new Map()
    this.intentionalDetaches = new Set()
    this.nextSession = 0
    this.epoch = 0
    this.autoAttach = false
    this.discover = false
    this.paused = true
    this.creating = 0
    this.userAgent = userAgent
  }

  async select(tabId, selected) {
    if (selected) {
      const tab = await this.chrome.tabs.get(tabId)
      if (!allowedUrl(tab.url)) throw new Error('unsupportedTab')
      if (this.granted.size >= 20 && !this.granted.has(tabId)) throw new Error('tooManyTabs')
      this.granted.add(tabId)
      if (this.autoAttach && !this.paused) await this.attach(tabId)
    } else {
      this.granted.delete(tabId)
      await this.detach(tabId)
      if (this.granted.size === 0) await this.setPaused(true)
    }
    await this.changed()
  }

  async tabs() {
    const tabs = await Promise.all([...this.granted].map(async (tabId) => {
      try {
        const tab = await this.chrome.tabs.get(tabId)
        return { id: tabId, targetId: this.sessions.get(tabId)?.targetInfo.targetId ?? `tab-${tabId}`, url: tab.url ?? '', title: tab.title ?? '' }
      } catch { return null }
    }))
    return tabs.filter(Boolean)
  }

  async setPaused(paused) {
    this.paused = paused
    if (paused) await this.reset()
    await this.changed()
  }

  async reset() {
    this.epoch++
    this.autoAttach = false
    this.discover = false
    const ids = [...this.sessions.keys()]
    this.sessions.clear()
    await Promise.all([
      ...ids.map((tabId) => this.releaseDebugger(tabId)),
      ...[...this.attaching.values()].map((pending) => pending.catch(() => {})),
    ])
  }

  async revoke() {
    this.paused = true
    this.granted.clear()
    await this.reset()
    await this.changed()
  }

  async receive(message, respond = this.send) {
    if (!message || !Number.isSafeInteger(message.id) || typeof message.method !== 'string') return
    const epoch = this.epoch
    try {
      if (this.paused) throw new Error('Browser control is paused. Resume it in the Sillage extension.')
      const result = await this.command(message.method, message.params ?? {}, message.sessionId)
      if (epoch === this.epoch) respond({ id: message.id, ...(message.sessionId ? { sessionId: message.sessionId } : {}), result })
    } catch (error) {
      if (epoch === this.epoch) respond({ id: message.id, ...(message.sessionId ? { sessionId: message.sessionId } : {}), error: { code: -32000, message: error.message } })
    }
  }

  async command(method, params, sessionId) {
    // These commands would affect the personal profile or interpret server paths as Mac paths.
    if (/^(Storage\.|Browser\.(setPermission|grantPermissions|resetPermissions|crash)|Network\.(getAllCookies|getCookies|setCookie|deleteCookies|clearBrowserCookies|clearBrowserCache)|DOM\.setFileInputFiles|Page\.setDownloadBehavior|Target\.(createBrowserContext|disposeBrowserContext|attachToBrowserTarget|exposeDevToolsProtocol|sendMessageToTarget))/.test(method)) {
      throw new Error('This command is unavailable for a personal browser. Use the Sillage browser for profile-wide operations or server files.')
    }
    if (!sessionId) {
      switch (method) {
        case 'Browser.getVersion': return { protocolVersion: '1.3', product: /(?:Chrome|Chromium)\/[\d.]+/.exec(this.userAgent)?.[0] ?? 'Chrome/Extension', userAgent: this.userAgent, jsVersion: '0' }
        case 'Browser.setDownloadBehavior': return {}
        case 'Browser.close': setTimeout(() => { void this.setPaused(true) }, 0); return {}
        case 'Target.getBrowserContexts': return { browserContextIds: [] }
        case 'Target.setDiscoverTargets': {
          this.discover = !!params.discover
          if (this.discover) for (const session of this.sessions.values()) this.send({ method: 'Target.targetCreated', params: { targetInfo: session.targetInfo } })
          return {}
        }
        case 'Target.setAutoAttach': {
          this.autoAttach = !!params.autoAttach
          if (this.autoAttach) await Promise.all([...this.granted].map((id) => this.attach(id)))
          return {}
        }
        case 'Target.getTargets': return { targetInfos: [...this.sessions.values()].map((s) => s.targetInfo) }
        case 'Target.getTargetInfo': return { targetInfo: params.targetId ? this.target(params.targetId).targetInfo : { targetId: 'sillage-browser', type: 'browser', title: 'Sillage', url: '', attached: true } }
        case 'Target.attachToTarget': return { sessionId: this.target(params.targetId).sessionId }
        case 'Target.detachFromTarget': {
          const entry = this.session(params.sessionId)
          await this.detach(entry.tabId)
          return {}
        }
        case 'Target.createTarget': {
          if (params.browserContextId || !allowedUrl(params.url ?? 'about:blank')) throw new Error('Only regular web pages can be opened in the personal browser.')
          if (this.granted.size + this.creating >= 20) throw new Error('Twenty tabs are already shared. Release a tab before opening another.')
          const epoch = this.epoch
          this.creating++
          let tab
          try { tab = await this.chrome.tabs.create({ url: params.url ?? 'about:blank', active: false }) } finally { this.creating-- }
          if (epoch !== this.epoch || this.paused) throw new Error('Browser control ended while opening the tab.')
          this.granted.add(tab.id)
          const session = await this.attach(tab.id)
          await this.changed()
          return { targetId: session.targetInfo.targetId }
        }
        case 'Target.closeTarget': {
          const session = this.target(params.targetId)
          await this.chrome.tabs.remove(session.tabId)
          return { success: true }
        }
        case 'Target.activateTarget': {
          await this.chrome.tabs.update(this.target(params.targetId).tabId, { active: true })
          return {}
        }
        default: throw new Error(`Browser-wide command is unavailable: ${method}`)
      }
    }
    const entry = this.session(sessionId)
    if (method === 'Target.getTargetInfo' && !params.targetId && entry.sessionId === sessionId) return { targetInfo: entry.targetInfo }
    if (method === 'Target.getTargets') return { targetInfos: [...this.sessions.values()].map((s) => s.targetInfo) }
    if (method.startsWith('Browser.')) throw new Error('Browser-wide commands are unavailable.')
    if (method === 'Target.setDiscoverTargets') return {}
    if (method === 'Target.attachToTarget' && !entry.childrenTargets.has(params.targetId)) throw new Error('This target is not shared with this conversation.')
    if (method === 'Target.getTargetInfo' && params.targetId && params.targetId !== entry.targetInfo.targetId && !entry.childrenTargets.has(params.targetId)) throw new Error('This target is not shared with this conversation.')
    if (method.startsWith('Target.') && !['Target.setAutoAttach', 'Target.getTargetInfo', 'Target.attachToTarget', 'Target.detachFromTarget', 'Target.setDiscoverTargets'].includes(method)) throw new Error('This target command is unavailable.')
    if (method === 'Page.navigate' && !allowedUrl(params.url)) throw new Error('Only regular web pages can be opened in the personal browser.')
    const target = { tabId: entry.tabId, ...(sessionId === entry.sessionId ? {} : { sessionId }) }
    return (await this.chrome.debugger.sendCommand(target, method, params)) ?? {}
  }

  session(sessionId) {
    const entry = [...this.sessions.values()].find((s) => s.sessionId === sessionId || s.children.has(sessionId))
    if (!entry || !this.granted.has(entry.tabId)) throw new Error('This tab is no longer shared with this conversation.')
    return entry
  }

  target(targetId) {
    const entry = [...this.sessions.values()].find((s) => s.targetInfo.targetId === targetId)
    if (!entry || !this.granted.has(entry.tabId)) throw new Error('This tab is not shared with this conversation.')
    return entry
  }

  async attach(tabId) {
    if (this.sessions.has(tabId)) return this.sessions.get(tabId)
    if (this.attaching.has(tabId)) return this.attaching.get(tabId)
    const epoch = this.epoch
    const pending = (async () => {
      if (!this.granted.has(tabId) || this.paused) throw new Error('This tab is no longer shared.')
      await this.chrome.debugger.attach({ tabId }, '1.3')
      if (epoch !== this.epoch || !this.granted.has(tabId) || this.paused) {
        await this.releaseDebugger(tabId)
        throw new Error('Browser control ended while attaching.')
      }
      const { targetInfo } = await this.chrome.debugger.sendCommand({ tabId }, 'Target.getTargetInfo')
      if (epoch !== this.epoch || !this.granted.has(tabId) || this.paused) {
        await this.releaseDebugger(tabId)
        throw new Error('Browser control ended while attaching.')
      }
      const entry = { tabId, targetInfo: { ...targetInfo, attached: true }, sessionId: `sillage-${++this.nextSession}`, children: new Set(), childrenTargets: new Set() }
      this.sessions.set(tabId, entry)
      if (this.discover) this.send({ method: 'Target.targetCreated', params: { targetInfo: entry.targetInfo } })
      this.send({ method: 'Target.attachedToTarget', params: { sessionId: entry.sessionId, targetInfo: entry.targetInfo, waitingForDebugger: false } })
      await this.changed()
      return entry
    })()
    this.attaching.set(tabId, pending)
    try { return await pending } finally { if (this.attaching.get(tabId) === pending) this.attaching.delete(tabId) }
  }

  async detach(tabId) {
    this.detached({ tabId }, false)
    await this.releaseDebugger(tabId)
  }

  async releaseDebugger(tabId) {
    this.intentionalDetaches.add(tabId)
    try { await this.chrome.debugger.detach({ tabId }).catch(() => {}) }
    finally { this.intentionalDetaches.delete(tabId) }
  }

  detached(source, removeGrant = true) {
    if (removeGrant) this.granted.delete(source.tabId)
    if (removeGrant && this.granted.size === 0) this.paused = true
    const entry = this.sessions.get(source.tabId)
    if (entry) {
      this.sessions.delete(source.tabId)
      this.send({ method: 'Target.detachedFromTarget', params: { sessionId: entry.sessionId, targetId: entry.targetInfo.targetId } })
      this.send({ method: 'Target.targetDestroyed', params: { targetId: entry.targetInfo.targetId } })
    }
    void this.changed()
  }

  event(source, method, params = {}) {
    const entry = this.sessions.get(source.tabId)
    if (!entry || this.paused || !this.granted.has(source.tabId)) return
    if (method === 'Target.attachedToTarget') {
      // Popups are granted by tabs.onCreated, never by a browser-wide auto-attach event.
      if (params.targetInfo?.type === 'page') return
      entry.children.add(params.sessionId)
      entry.childrenTargets.add(params.targetInfo?.targetId)
    }
    if (method === 'Target.detachedFromTarget') entry.children.delete(params.sessionId)
    this.send({ method, params, sessionId: source.sessionId ?? entry.sessionId })
  }
}

export function allowedUrl(value) {
  if (value === 'about:blank') return true
  try { return ['http:', 'https:'].includes(new URL(value).protocol) } catch { return false }
}

export function serverOrigin(value) {
  const url = new URL(value)
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))) throw new Error('invalidServer')
  if (url.pathname !== '/' || url.search || url.hash) throw new Error('invalidServer')
  return url.origin
}
