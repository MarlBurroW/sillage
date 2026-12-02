// Runs in a private debugger world in the top frame. Keep the host page's styles, focus and
// pointer events intact. A short lease also clears the label if Chrome cancels the debugger.
function updateMarker(label) {
  const key = '__sillageTabIndicator'
  if (globalThis[key]) {
    clearTimeout(globalThis[key].timer)
    if (!label) { globalThis[key].element.remove(); delete globalThis[key]; return }
  } else {
    if (!label) return
    const element = document.createElement('span')
    element.setAttribute('aria-hidden', 'true')
    element.style.cssText = 'all:initial!important;position:fixed!important;z-index:2147483647!important;top:6px!important;right:12px!important;pointer-events:none!important;display:block!important;'
    const tag = document.createElement('span')
    tag.textContent = label
    tag.style.cssText = 'display:block;padding:4px 10px 6px;background:#5847a6;color:#fff;font:600 12px/1.3 system-ui,sans-serif;border-radius:0 0 5px 5px'
    element.attachShadow({ mode: 'closed' }).append(tag)
    globalThis[key] = { element }
  }
  const state = globalThis[key]
  if (!state.element.isConnected) document.documentElement.append(state.element)
  state.timer = setTimeout(() => { state.element.remove(); delete globalThis[key] }, 15000)
}

export async function showIndicator(browser, tabId) {
  const target = { tabId }
  const send = (method, params = {}) => browser.debugger.sendCommand(target, method, params)
  const { frameTree } = await send('Page.getFrameTree')
  const { executionContextId } = await send('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'sillage-tab-indicator' })
  const stamp = (label) => send('Runtime.evaluate', {
    contextId: executionContextId, expression: '(' + updateMarker.toString() + ')(' + JSON.stringify(label) + ')',
    silent: true, returnByValue: true,
  })
  const label = browser.i18n.getMessage('controlledTab')
  const shown = await stamp(label)
  if (shown.exceptionDetails) throw new Error('unsupportedTab')
  return {
    refresh: () => stamp(label),
    clear: () => stamp(null).catch(() => {}),
  }
}
