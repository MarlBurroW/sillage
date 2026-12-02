import { showIndicator } from './indicator.js'
import { TabBridge } from './cdp.js'
import { eligiblePage, eligibleTab } from './connection.js'

// The Playwright relay needs page navigation, inspection and input. Only these page
// operations can reach Chrome, even when CDP gains new filesystem or profile commands.
const pageCommands = new Set([
  'Target.getTargetInfo', 'Target.getTargets', 'Target.setAutoAttach', 'Target.setDiscoverTargets',
  'Target.attachToTarget', 'Target.detachFromTarget',
  'Page.addScriptToEvaluateOnNewDocument', 'Page.removeScriptToEvaluateOnNewDocument', 'Page.enable',
  'Page.getFrameTree', 'Page.createIsolatedWorld', 'Page.getLayoutMetrics', 'Page.getNavigationHistory',
  'Page.getResourceTree', 'Page.setLifecycleEventsEnabled', 'Page.setInterceptFileChooserDialog',
  'Page.handleJavaScriptDialog', 'Page.navigate', 'Page.reload', 'Page.bringToFront', 'Page.captureScreenshot',
  'DOM.describeNode', 'DOM.enable', 'DOM.getBoxModel', 'DOM.getContentQuads', 'DOM.getDocument',
  'DOM.getFrameOwner', 'DOM.requestNode', 'DOM.resolveNode', 'DOM.scrollIntoViewIfNeeded',
  'Runtime.enable', 'Runtime.addBinding', 'Runtime.callFunctionOn', 'Runtime.evaluate', 'Runtime.getProperties',
  'Runtime.releaseObject', 'Runtime.releaseObjectGroup', 'Runtime.runIfWaitingForDebugger',
  'Network.enable', 'Network.getResponseBody', 'Network.setCacheDisabled', 'Log.enable',
  'Input.dispatchKeyEvent', 'Input.dispatchMouseEvent', 'Input.dispatchDragEvent', 'Input.dispatchTouchEvent',
  'Input.insertText', 'Input.setInterceptDrags', 'Emulation.setFocusEmulationEnabled',
  'Emulation.setEmulatedMedia', 'Emulation.setDefaultBackgroundColorOverride', 'Performance.enable',
  'Accessibility.enable', 'Accessibility.getFullAXTree', 'Accessibility.getPartialAXTree',
])

/** One browser socket may operate only the tab claimed through the account's inventory. */
export class ClaimedTabBridge extends TabBridge {
  constructor(browser, send, changed, origin) {
    super(browser, send, changed)
    this.origin = origin
    this.markers = new Map()
  }

  async mark(tabId) {
    const target = { tabId }
    const send = (method, params = {}) => this.chrome.debugger.sendCommand(target, method, params)
    // The inspector overlay is outside the page DOM, survives page scripts, and goes away
    // with the debugger. The badge identifies the agent as Sillage in the Chrome toolbar.
    await send('DOM.enable')
    await send('Overlay.enable')
    await send('Overlay.setShowHinge', {
      hingeConfig: { rect: { x: 0, y: 0, width: 16384, height: 6 }, contentColor: { r: 118, g: 96, b: 255, a: 1 } },
    })
    await this.refreshIndicator(tabId)
    await this.chrome.action.setBadgeText({ tabId, text: 'LIVE' })
    await this.chrome.action.setBadgeBackgroundColor({ tabId, color: '#6248ce' })
    await this.chrome.action.setTitle({ tabId, title: this.chrome.i18n.getMessage('controlledTab') })
  }

  async refreshIndicator(tabId) {
    const epoch = this.epoch
    const marker = await showIndicator(this.chrome, tabId)
    if (this.paused || epoch !== this.epoch || !this.granted.has(tabId)) { await marker.clear(); return }
    this.markers.set(tabId, marker)
  }

  async releaseDebugger(tabId) {
    const marker = this.markers.get(tabId)
    this.markers.delete(tabId)
    if (marker) await marker.clear()
    await super.releaseDebugger(tabId)
  }

  async attach(tabId) {
    const entry = await super.attach(tabId)
    if (!eligiblePage(entry.targetInfo.url, this.origin) || !eligibleTab(await this.chrome.tabs.get(tabId), this.origin)) throw new Error('unsupportedTab')
    await this.mark(tabId)
    return entry
  }

  async command(method, params, sessionId) {
    const epoch = this.epoch
    const [tabId] = this.granted
    if (!tabId || !eligibleTab(await this.chrome.tabs.get(tabId), this.origin) ||
      this.paused || epoch !== this.epoch || !this.granted.has(tabId)) throw new Error('unsupportedTab')
    // Keep creation, filesystem access, inspector overlays and profile settings out of a tab claim.
    if ((sessionId && !pageCommands.has(method)) || method === 'Target.createTarget') throw new Error('This command is unavailable for a claimed tab.')
    if (method === 'Page.navigate' && !eligiblePage(params.url, this.origin)) throw new Error('unsupportedTab')
    if (!sessionId && method === 'Target.setAutoAttach' && params.autoAttach && !this.autoAttach) {
      // The debugger is already attached so its visible indicator precedes any agent command.
      const attached = this.sessions.get(tabId)
      if (attached) {
        this.autoAttach = true
        this.send({ method: 'Target.attachedToTarget', params: { sessionId: attached.sessionId, targetInfo: attached.targetInfo, waitingForDebugger: false } })
        return {}
      }
    }
    return super.command(method, params, sessionId)
  }

  event(source, method, params = {}) {
    // Exclude workers, extension targets and unknown child sessions from the tab transport.
    if (method === 'Target.attachedToTarget' && (params.targetInfo?.type !== 'iframe' ||
      (params.targetInfo.url && !eligiblePage(params.targetInfo.url, this.origin)))) return
    const entry = this.sessions.get(source.tabId)
    if (!entry || (source.sessionId && !entry.children.has(source.sessionId))) return
    if (['Target.targetCreated', 'Target.targetInfoChanged', 'Target.targetDestroyed'].includes(method)) {
      const targetId = params.targetId ?? params.targetInfo?.targetId
      if (targetId !== entry.targetInfo.targetId && !entry.childrenTargets.has(targetId)) return
      if (params.targetInfo?.url && !eligiblePage(params.targetInfo.url, this.origin)) return
    }
    if (method.startsWith('Network.')) {
      // Inspecting a page does not require the profile's raw cookies or HTTP credentials.
      if (method.endsWith('ExtraInfo') || method.startsWith('Network.webSocket') || method === 'Network.requestWillBeSentEarlyHints') return
      params = { ...params }
      for (const key of ['request', 'response', 'redirectResponse']) {
        if (!params[key]?.headers) continue
        const { headersText: _raw, ...rest } = params[key]
        const headers = Object.fromEntries(Object.entries(rest.headers).filter(([key]) =>
          !['cookie', 'set-cookie', 'authorization', 'proxy-authorization'].includes(key.toLowerCase())))
        params[key] = { ...rest, headers }
      }
    }
    super.event(source, method, params)
  }
}
