import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TabBridge, allowedUrl, serverOrigin } from '../public/cdp.js'

function fixture() {
  const tabs = new Map([[1, { id: 1, title: 'Shared', url: 'https://shared.example/' }], [2, { id: 2, title: 'Private', url: 'https://private.example/' }]])
  const calls = []
  const messages = []
  const browser = {
    tabs: {
      async get(id) { if (!tabs.has(id)) throw new Error('Missing tab'); return tabs.get(id) },
      async create(options) { const tab = { id: tabs.size + 1, ...options }; tabs.set(tab.id, tab); return tab },
      async remove(id) { calls.push(['remove', id]); tabs.delete(id) },
      async update(id, options) { calls.push(['update', id, options]); return tabs.get(id) },
    },
    debugger: {
      async attach(target) { calls.push(['attach', target]) },
      async detach(target) { calls.push(['detach', target]) },
      async sendCommand(target, method, params) {
        calls.push(['command', target, method, params])
        if (method === 'Target.getTargetInfo') return { targetInfo: { targetId: `target-${target.tabId}`, type: 'page', title: tabs.get(target.tabId)?.title, url: tabs.get(target.tabId)?.url } }
        return { done: true }
      },
    },
  }
  const bridge = new TabBridge(browser, (message) => messages.push(message), undefined, 'Mozilla/5.0 Chrome/151.0.7922.34 Safari/537.36')
  const start = async () => { await bridge.select(1, true); await bridge.setPaused(false); await bridge.command('Target.setAutoAttach', { autoAttach: true }); return bridge.sessions.get(1).sessionId }
  return { tabs, calls, messages, browser, bridge, start }
}

test('only explicit grants are exposed in the browser handshake', async () => {
  const { bridge, calls, start } = fixture()
  await start()
  assert.deepEqual(calls.filter(([kind]) => kind === 'attach'), [['attach', { tabId: 1 }]])
  const { targetInfos } = await bridge.command('Target.getTargets', {})
  assert.equal(targetInfos.length, 1)
  assert.equal(targetInfos[0].targetId, 'target-1')
  await assert.rejects(bridge.command('Target.closeTarget', { targetId: 'target-2' }), /not shared/)
  await assert.rejects(bridge.command('Target.attachToTarget', { targetId: 'target-2' }), /not shared/)
  assert.equal((await bridge.command('Browser.getVersion', {})).product, 'Chrome/151.0.7922.34')
  assert.equal((await bridge.command('Target.getTargetInfo', {})).targetInfo.type, 'browser')
})

test('profile-wide cookies, files and arbitrary browser methods never reach chrome.debugger', async () => {
  const { bridge, calls, start } = fixture()
  const sessionId = await start()
  const methods = ['Storage.getCookies', 'Storage.setCookies', 'Network.getCookies', 'Network.getAllCookies', 'Network.setCookie', 'Network.setCookies', 'Network.deleteCookies', 'Network.clearBrowserCookies', 'DOM.setFileInputFiles', 'Browser.crash', 'Target.createBrowserContext', 'Target.sendMessageToTarget']
  const before = calls.length
  for (const method of methods) {
    await assert.rejects(bridge.command(method, { urls: ['https://private.example/'], files: ['/Users/person/passwords.txt'] }, sessionId), /unavailable/)
  }
  await assert.rejects(bridge.command('Browser.someNewCommand', {}), /unavailable/)
  assert.equal(calls.length, before)
})

test('child frames route to their owning tab and unknown sessions are refused', async () => {
  const { bridge, calls, messages, start } = fixture()
  const sessionId = await start()
  bridge.event({ tabId: 1 }, 'Target.attachedToTarget', { sessionId: 'child', targetInfo: { targetId: 'frame', type: 'iframe' } })
  await bridge.command('Runtime.evaluate', { expression: '1 + 1' }, 'child')
  assert.deepEqual(calls.at(-1), ['command', { tabId: 1, sessionId: 'child' }, 'Runtime.evaluate', { expression: '1 + 1' }])
  assert.equal(messages.at(-1).sessionId, sessionId)
  const count = messages.length
  bridge.event({ tabId: 2 }, 'Runtime.consoleAPICalled', { secret: true })
  assert.equal(messages.length, count)
  await assert.rejects(bridge.command('Runtime.evaluate', {}, 'foreign-session'), /no longer shared/)
  await assert.rejects(bridge.command('Target.attachToTarget', { targetId: 'foreign-target' }, sessionId), /not shared/)
})

test('release invalidates session handles without closing the user tabs', async () => {
  const { bridge, tabs, calls, start } = fixture()
  const sessionId = await start()
  await bridge.select(1, false)
  await assert.rejects(bridge.command('Input.dispatchMouseEvent', {}, sessionId), /no longer shared/)
  assert.equal(tabs.size, 2)
  assert.equal(calls.some(([kind]) => kind === 'remove'), false)
})

test('pause and reset preserve explicit grants, but prevent agent actions', async () => {
  const { bridge, messages, tabs, start } = fixture()
  const before = await start()
  await bridge.setPaused(true)
  await bridge.receive({ id: 8, method: 'Input.dispatchMouseEvent', sessionId: before })
  assert.match(messages.at(-1).error.message, /paused/)
  assert.equal(bridge.granted.has(1), true)
  assert.equal(tabs.size, 2)
  await bridge.setPaused(false)
  await bridge.command('Target.setAutoAttach', { autoAttach: true })
  assert.notEqual(bridge.sessions.get(1).sessionId, before)
})

test('revoke fences an attach in flight and never grants another tab', async () => {
  const { bridge, browser, calls } = fixture()
  let release
  browser.debugger.attach = () => new Promise((resolve) => { release = resolve })
  await bridge.select(1, true)
  await bridge.setPaused(false)
  const attach = bridge.attach(1)
  const revoke = bridge.revoke()
  release()
  await assert.rejects(attach, /control ended/)
  await revoke
  assert.equal(bridge.sessions.size, 0)
  assert.equal(bridge.granted.size, 0)
  assert.equal(calls.some(([kind]) => kind === 'detach'), true)
})

test('a late command result cannot enter the next CDP stream', async () => {
  const { bridge, browser, messages, start } = fixture()
  const sessionId = await start()
  let release
  browser.debugger.sendCommand = () => new Promise((resolve) => { release = resolve })
  const pending = bridge.receive({ id: 12, method: 'Runtime.evaluate', params: { expression: 'slowOperation()' }, sessionId })
  await bridge.reset()
  const length = messages.length
  release({ result: { value: 'stale' } })
  await pending
  assert.equal(messages.length, length)
})

test('browser cancellation during target discovery revokes the pending grant', async () => {
  const { bridge, browser } = fixture()
  let release
  browser.debugger.sendCommand = () => new Promise((resolve) => { release = resolve })
  await bridge.select(1, true)
  await bridge.setPaused(false)
  const pending = bridge.attach(1)
  await Promise.resolve()
  bridge.detached({ tabId: 1 })
  release({ targetInfo: { targetId: 'target-1', type: 'page' } })
  await assert.rejects(pending, /control ended/)
  assert.equal(bridge.granted.has(1), false)
  assert.equal(bridge.sessions.has(1), false)
  assert.equal(bridge.paused, true)
})

test('Browser.close acknowledges then releases control without closing any tab', async () => {
  const { bridge, messages, tabs, start } = fixture()
  await start()
  await bridge.receive({ id: 99, method: 'Browser.close' })
  assert.deepEqual(messages.at(-1), { id: 99, result: {} })
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(bridge.paused, true)
  assert.equal(tabs.size, 2)
})

test('the agent may open web tabs but cannot switch to internal pages or new profiles', async () => {
  const { bridge, tabs, start } = fixture()
  await start()
  const result = await bridge.command('Target.createTarget', { url: 'https://other.example/' })
  assert.equal(result.targetId, 'target-3')
  assert.equal(bridge.granted.has(3), true)
  await assert.rejects(bridge.command('Target.createTarget', { url: 'file:///etc/passwd' }), /regular web pages/)
  await assert.rejects(bridge.command('Target.createTarget', { url: 'https://example.com', browserContextId: 'private' }), /regular web pages/)
  await assert.rejects(bridge.command('Page.navigate', { url: 'chrome://settings' }, bridge.sessions.get(1).sessionId), /regular web pages/)
  assert.equal(tabs.size, 3)
})

test('pairing addresses require HTTPS except exact Desktop loopback hosts', () => {
  for (const value of ['https://sillage.example.com', 'http://127.0.0.1:7317', 'http://localhost:7317', 'http://[::1]:7317']) assert.equal(serverOrigin(value), value)
  for (const value of ['http://sillage.example.com', 'http://127.0.0.1.evil.example', 'https://user:pass@example.com', 'https://example.com/path', 'https://example.com?token=secret', 'file:///tmp/foo']) assert.throws(() => serverOrigin(value))
  assert.equal(allowedUrl('about:blank'), true)
  for (const value of ['chrome://settings', 'chrome-extension://other/id', 'file:///tmp/file', 'javascript:alert(1)', 'data:text/html,test']) assert.equal(allowedUrl(value), false)
})
