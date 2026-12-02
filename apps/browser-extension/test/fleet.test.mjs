import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ClaimedTabBridge } from '../public/fleet.js'

function activeBridge() {
  const events = []
  const forwarded = []
  const tab = { id: 1, title: 'Docs', url: 'https://docs.example.com' }
  const browser = { tabs: { get: async () => tab }, debugger: { sendCommand: async (...args) => { forwarded.push(args); return {} } } }
  const bridge = new ClaimedTabBridge(browser, m => events.push(m), () => {}, 'https://sillage.example.com')
  bridge.granted.add(tab.id)
  bridge.paused = false
  bridge.sessions.set(tab.id, { tabId: tab.id, sessionId: 's1', targetInfo: { targetId: 'tab-one' }, children: new Set(), childrenTargets: new Set() })
  return { tab, bridge, events, forwarded }
}

test('a live claim cannot issue unrelated filesystem/profile/target commands or navigate into Sillage', async () => {
  const { tab, bridge, forwarded } = activeBridge()
  for (const method of ['Storage.getCookies', 'IO.read', 'Target.createTarget', 'Overlay.disable', 'Network.loadNetworkResource', 'Browser.crash', 'DOM.setFileInputFiles', 'NewDomain.doSomething']) {
    await assert.rejects(bridge.command(method, {}, 's1'), /unavailable/)
  }
  await assert.rejects(bridge.command('Target.createTarget', {url:'https://example.com/'}), /unavailable/)
  await assert.rejects(bridge.command('Page.navigate', {url:'https://sillage.example.com/settings'}, 's1'), /unsupported/)
  tab.pendingUrl = 'chrome://settings'
  await assert.rejects(bridge.command('Input.insertText', {text:'test'}, 's1'), /unsupported/)
  assert.equal(forwarded.length, 0)
})

test('target and network events stay scoped to the claim', () => {
  const { bridge, events } = activeBridge()
  bridge.event({tabId:1}, 'Target.targetInfoChanged', {targetInfo:{targetId:'unrelated', title:'private'}})
  bridge.event({tabId:1}, 'Target.attachedToTarget', {sessionId:'worker',targetInfo:{type:'service_worker'}})
  bridge.event({tabId:1,sessionId:'worker'}, 'Runtime.consoleAPICalled', {})
  bridge.event({tabId:1}, 'Network.requestWillBeSentExtraInfo', {associatedCookies:['private']})
  assert.equal(events.length,0)
  bridge.event({tabId:1},'Network.responseReceived',{response:{headersText:'private',headers:{'Set-Cookie':'private','Content-Type':'text/html'}}})
  assert.deepEqual(events[0].params.response,{headers:{'Content-Type':'text/html'}})
})

test('the first client sees the tab already attached to show its control indicator', async () => {
  const { bridge, events } = activeBridge()
  await bridge.command('Target.setAutoAttach',{autoAttach:true})
  assert.equal(events[0].method,'Target.attachedToTarget')
  assert.equal(events[0].params.sessionId,'s1')
})
