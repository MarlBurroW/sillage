import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { checkChrome } from './checks/check-chrome.mjs'

// The user's own browser, end to end: a headed Chrome under Xvfb loads the unpacked extension
// with a download's ticket, enrolls by itself, and Playwright MCP (the agent's tools) drives its
// tabs through the daemon relay. Run from apps/server: `node --import tsx ../../scripts/user-browser-check.mjs`.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const extensionDir = join(root, 'apps/browser-extension')
const require = createRequire(join(serverDir, 'package.json'))
const Fastify = (await import(pathToFileURL(require.resolve('fastify')).href)).default
const websocket = (await import(pathToFileURL(require.resolve('@fastify/websocket')).href)).default
const { UserBrowserHub } = await import(pathToFileURL(join(serverDir, 'src/user-browser/hub.ts')).href)
const { MemoryDeviceStore, EnrollmentTickets } = await import(pathToFileURL(join(serverDir, 'src/user-browser/devices.ts')).href)
const { registerUserBrowserRoutes } = await import(pathToFileURL(join(serverDir, 'src/user-browser/routes.ts')).href)

const CHROME = checkChrome()
const MCP = process.env.SILLAGE_CHECK_MCP ?? join(homedir(), '.local/share/sillage/browser/mcp/node_modules/@playwright/mcp/cli.js')
const shots = process.env.SILLAGE_CHECK_SHOTS ?? '/var/tmp/sillage-user-browser-check'
const scratch = await mkdtemp(join(tmpdir(), 'sillage-user-browser-'))
const processes = []
const closers = []
const timings = []
const log = (...args) => console.log(new Date().toISOString().slice(11, 23), ...args)

async function timed(label, fn) {
  const start = performance.now()
  try {
    return await fn()
  } finally {
    const ms = Math.round(performance.now() - start)
    timings.push([label, ms])
    log(`${label}: ${ms} ms`)
  }
}

/** Minimal DevTools client for the test harness itself (not the agent's path). */
async function cdp(url) {
  const socket = new WebSocket(url)
  await once(socket, 'open')
  let nextId = 1
  const pending = new Map()
  const listeners = []
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data))
    if (message.id !== undefined) {
      const entry = pending.get(message.id)
      pending.delete(message.id)
      if (message.error) entry?.reject(new Error(message.error.message))
      else entry?.resolve(message.result)
    } else for (const listener of listeners) listener(message)
  })
  return {
    send: (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = nextId++
      pending.set(id, { resolve, reject })
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    }),
    on: (listener) => listeners.push(listener),
    close: () => socket.close(),
  }
}

function mcpClient(endpoint) {
  return stdioMcp([MCP, '--cdp-endpoint', endpoint, '--output-dir', join(scratch, 'mcp-output')])
}

function stdioMcp(args, env = {}) {
  const child = spawn(process.execPath, args, { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...env } })
  processes.push(child)
  let buffer = ''
  let stderr = ''
  const replies = new Map()
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    let newline
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline)
      buffer = buffer.slice(newline + 1)
      try {
        const message = JSON.parse(line)
        if (message.id !== undefined) replies.get(message.id)?.(message)
      } catch {}
    }
  })
  child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000) })
  let nextId = 1
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = nextId++
    const timer = setTimeout(() => reject(new Error(`${method} timed out: ${stderr}`)), 90_000)
    replies.set(id, (message) => {
      clearTimeout(timer)
      if (message.error) reject(new Error(JSON.stringify(message.error)))
      else resolve(message.result)
    })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  })
  const text = (result) => result.content?.filter((part) => part.type === 'text').map((part) => part.text).join('\n') ?? ''
  return {
    child,
    rpc,
    async start() {
      await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '0' } })
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
      return (await rpc('tools/list', {})).tools
    },
    async call(name, args) {
      const result = await rpc('tools/call', { name, arguments: args })
      return { isError: result.isError === true, text: text(result) }
    },
  }
}

function refOf(snapshot, pattern) {
  const line = snapshot.split('\n').find((entry) => pattern.test(entry))
  return line?.match(/\[ref=(\w+)\]/)?.[1] ?? null
}

async function until(label, check, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await check()
    if (value) return value
    await delay(100)
  }
  throw new Error(`timed out waiting for ${label}`)
}

try {
  await mkdir(shots, { recursive: true })

  // 1. The daemon side: hub, routes and a few pages to act on.
  const conversations = {
    'conv-fix-login': { userId: 'alex', title: 'Fix login flow', agent: 'claude' },
    'conv-other': { userId: 'alex', title: 'Release notes', agent: 'codex' },
    'conv-stranger': { userId: 'sam', title: 'Someone else', agent: 'codex' },
  }
  const tickets = new EnrollmentTickets()
  const hub = new UserBrowserHub(new MemoryDeviceStore(), tickets, (id) => conversations[id] ?? null, randomBytes(32))
  const app = Fastify()
  closers.push(() => app.close())
  await app.register(websocket)
  registerUserBrowserRoutes(app, hub)
  const pages = {
    user: `<title>User tab</title><input id="draft" value="half-written reply"><script>
      const dark = matchMedia('(prefers-color-scheme: dark)');
      const show = (note) => document.title = 'User tab ' + (dark.matches ? 'dark' : 'light') + note;
      show(''); dark.addEventListener('change', () => show(' changed'));
    </script>`,
    form: `<title>Form</title><label>Name <input id="name"></label>
      <button id="go">Greet</button>
      <p id="out"></p><script>
        window.__events = [];
        for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click']) document.addEventListener(type, (event) => __events.push(type + (event.isTrusted ? '' : ':untrusted')), true);
        document.getElementById('go').addEventListener('click', () => {
          document.getElementById('out').textContent = 'Hello ' + document.getElementById('name').value;
        });
      </script>`,
  }
  // A search whose results take a while: the old page stays on screen until they arrive.
  pages.search = `<title>Search</title><form action="/slow-result"><input name="q" aria-label="Query"><button>Search</button></form>
    <a href="/slow-result?q=link">Slow link</a>`
  // Chat composers that keep their own model, as rich text editors do, and ignore what the page
  // shows: one takes edits from `beforeinput` (Slate, Discord's), the other from `textInput`
  // (React's onBeforeInput, Draft.js). Enter sends the model, tested the way chat apps test it.
  pages.chat = `<title>Chat</title><ul aria-label="Sent"></ul>
    <div contenteditable="true" role="textbox" aria-label="Message" data-from="beforeinput"></div>
    <div contenteditable="true" role="textbox" aria-label="Reply" data-from="textInput"></div>
    <script>
      for (const box of document.querySelectorAll('[contenteditable]')) {
        let model = ''
        const render = () => { box.textContent = model; getSelection().collapse(box, box.childNodes.length) }
        // A selection over the text (what filling leaves) is replaced; otherwise the caret is at the end.
        const edit = (text, back) => {
          const all = !getSelection().isCollapsed
          model = all ? text : back ? model.slice(0, -1) : model + text
          render()
        }
        box.addEventListener(box.dataset.from, (event) => {
          event.preventDefault()
          edit(event.data ?? '', event.inputType === 'deleteContentBackward')
        })
        box.addEventListener('keydown', (event) => {
          if (event.keyCode === 8 && box.dataset.from === 'textInput') {
            event.preventDefault()
            edit('', true)
          }
          if (event.keyCode !== 13) return
          event.preventDefault()
          if (!model) return
          const item = document.createElement('li')
          item.textContent = box.getAttribute('aria-label') + ': ' + model
          document.querySelector('ul').append(item)
          model = ''
          render()
        })
      }
    </script>`
  app.get('/page/:name', async (request, reply) => reply.type('text/html').send(pages[request.params.name] ?? 'missing'))
  app.get('/slow-result', async (request, reply) => {
    await delay(1500)
    return reply.type('text/html').send(`<title>Result</title><p>Results for ${String(request.query.q ?? '').replace(/[<>&]/g, '')}</p>`)
  })
  await app.listen({ host: '127.0.0.1', port: 0 })
  const base = `http://127.0.0.1:${app.server.address().port}`
  log('daemon', base)

  // 2. The download: built extension plus a config stamped with the instance and a ticket.
  execFileSync(process.execPath, [join(extensionDir, 'scripts/build.mjs')], { stdio: 'inherit' })
  const unpacked = join(scratch, 'extension')
  await cp(join(extensionDir, 'dist'), unpacked, { recursive: true })
  await writeFile(join(unpacked, 'config.json'), JSON.stringify({ instance: base, ticket: tickets.issue('alex') }))

  // 3. A headed Chrome under Xvfb, so background tabs are really hidden as on a desktop.
  // Xvfb picks a free display itself: a guessed number can be another program's screen, and
  // Chrome would then open its windows there.
  const xvfb = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '1280x860x24', '-nolisten', 'tcp'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] })
  processes.push(xvfb)
  let announced = ''
  xvfb.stdio[3].on('data', (chunk) => { announced += chunk })
  const display = `:${await until('Xvfb display', () => /^\d+\n/.test(announced) && announced.trim(), 10_000)}`
  assert.equal(xvfb.exitCode, null, 'Xvfb exited')
  log('display', display)
  const profile = join(scratch, 'profile')
  const chrome = spawn(CHROME, [
    `--user-data-dir=${profile}`, `--load-extension=${unpacked}`, '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', '--window-size=1280,860', '--window-position=0,0', '--force-dark-mode', '--lang=fr',
    `${base}/page/user`,
  ], { env: { ...process.env, DISPLAY: display }, stdio: ['ignore', 'ignore', 'pipe'] })
  processes.push(chrome)
  let chromeErr = ''
  chrome.stderr.on('data', (chunk) => { chromeErr = (chromeErr + chunk).slice(-4000) })
  const port = await until('DevToolsActivePort', async () => (await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0], 20_000)
  const browser = await cdp(JSON.parse(await (await fetch(`http://127.0.0.1:${port}/json/version`)).text()).webSocketDebuggerUrl)
  log('chrome', (await browser.send('Browser.getVersion')).product)

  // The extension's worker, for the harness to flip the switch as the popup does.
  const EXTENSION_ID = 'jlbaifpkndkgaefdmfojadbonjdlmpjd'
  const worker = await until('extension worker', async () => {
    const targets = (await browser.send('Target.getTargets')).targetInfos
    const found = targets.find((target) => target.type === 'service_worker' && target.url.startsWith(`chrome-extension://${EXTENSION_ID}/`))
    if (!found) log('workers so far:', targets.filter((target) => target.type === 'service_worker').map((target) => target.url).join(' '))
    return found
  }, 10_000)
  const extensionId = new URL(worker.url).host
  let workerSession = (await browser.send('Target.attachToTarget', { targetId: worker.targetId, flatten: true })).sessionId
  // The worker restarts when Chrome reloads the extension (switching user scripts on): reattach.
  const attachWorker = async () => {
    const found = await until('extension worker', async () => (await browser.send('Target.getTargets')).targetInfos
      .find((target) => target.type === 'service_worker' && target.url.startsWith(`chrome-extension://${EXTENSION_ID}/`)), 15_000)
    workerSession = (await browser.send('Target.attachToTarget', { targetId: found.targetId, flatten: true })).sessionId
    worker.targetId = found.targetId
  }
  const inWorker = async (expression) => {
    for (let attempt = 0; ; attempt++) {
      try {
        const { result, exceptionDetails } = await browser.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, workerSession)
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
        return result.value
      } catch (err) {
        if (attempt > 0 || !/session|target/i.test(err.message)) throw err
        await attachWorker()
      }
    }
  }

  // 4. Zero-click link: the ticket in config.json enrolls the browser on its own.
  // The device row exists from enrollment on; the handshake that brings it online comes after.
  const device = await timed('enrollment and handshake', () => until('linked browser', () => hub.devicesOf?.('alex')?.find((entry) => entry.online) ?? linked(hub, 'alex')))
  log('linked', device)
  await until('extension connected', async () => (await inWorker('chrome.storage.session.get(null).then(s => Object.values(s).find(v => v.status)?.status ?? "unlinked")')) === 'connected')
  const foreign = await new Promise((resolve) => {
    const socket = new WebSocket(`${base.replace('http', 'ws')}/api/user-browser/extension`)
    socket.addEventListener('close', (event) => resolve(event.code))
  })
  assert.equal(foreign, 4403, 'a socket without the extension origin is refused')

  // The page engine ships inside the extension: no Chrome switch to turn on first.
  assert.equal(await inWorker('typeof chrome.userScripts'), 'undefined')
  assert.match(await inWorker('fetch(chrome.runtime.getURL("engine.js")).then((r) => r.text()).then((t) => t.slice(0, 120))'), /__sillageEngine/)

  // 5. Agent side: Playwright MCP, exactly as a CLI would launch it, on the relay.
  const endpoint = `${base.replace('http', 'ws')}/api/user-browser/cdp/conv-fix-login?token=${hub.tokenFor('conv-fix-login')}`
  const agent = mcpClient(endpoint)
  const tools = await agent.start()
  log(`${tools.length} tools:`, tools.map((tool) => tool.name).join(', '))

  // Switch off by default: refused, and the doorbell rings.
  const refused = await timed('navigate while off', () => agent.call('browser_navigate', { url: `${base}/page/form` }))
  assert.ok(refused.isError, refused.text)
  assert.match(refused.text, /switched off/i)
  assert.equal(await inWorker('chrome.action.getBadgeText({})'), '!')
  log('refusal seen by the agent:', refused.text.split('\n').find((line) => /switched off/i.test(line)))

  // The user turns the switch on, as the popup does.
  await inWorker('chrome.storage.local.get("profiles").then(({ profiles }) => chrome.storage.local.set({ profiles: profiles.map(p => ({ ...p, enabled: true })) }))')
  await until('switch on', async () => (await inWorker('chrome.action.getBadgeText({})')) === '')

  // A tab of the agent's own, in a window of its own, in a group titled after the session.
  const navigated = await timed('navigate (opens the session window)', () => agent.call('browser_navigate', { url: `${base}/page/form` }))
  assert.ok(!navigated.isError, navigated.text)
  const snapshot = await timed('snapshot', () => agent.call('browser_snapshot', {}))
  const input = refOf(snapshot.text, /textbox "Name"/)
  const button = refOf(snapshot.text, /button "Greet"/)
  assert.ok(input && button, snapshot.text)
  const typed = await timed('type', () => agent.call('browser_type', { element: 'Name', target: input, text: 'Sillage' }))
  assert.ok(!typed.isError, typed.text)

  const tabs = await browser.send('Target.getTargets')
  const userTab = tabs.targetInfos.find((target) => target.type === 'page' && target.title.startsWith('User tab'))
  const agentTab = tabs.targetInfos.find((target) => target.type === 'page' && target.title === 'Form')
  assert.ok(userTab && agentTab, JSON.stringify(tabs.targetInfos))
  const visibility = async (targetId) => {
    const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true })
    const { result } = await browser.send('Runtime.evaluate', { expression: 'document.visibilityState', returnByValue: true }, sessionId)
    await browser.send('Target.detachFromTarget', { sessionId })
    return result.value
  }
  // The agent's tab is the active one of its own window, so Chrome paints it and delivers input.
  const agentVisibility = await visibility(agentTab.targetId)
  const userVisibility = await visibility(userTab.targetId)
  log('agent tab visibility while the user stays on theirs:', agentVisibility, '/ user tab:', userVisibility)
  assert.equal(agentVisibility, 'visible')
  assert.equal(userVisibility, 'visible', 'the session window must leave the user\'s window in view')
  log('windows:', JSON.stringify(await inWorker('chrome.windows.getAll().then((list) => list.map(({ id, left, top, width, height, focused, state }) => ({ id, left, top, width, height, focused, state })))')))
  if (process.env.SILLAGE_CHECK_EARLY_CAPTURE) {
    execFileSync('python3', ['-I', '-c', `from PIL import ImageGrab
image = ImageGrab.grab(xdisplay='${display}')
assert image.size == (1280, 860), image.size
image.save('${join(shots, 'layout.png')}')`])
  }
  assert.notEqual(agentTab.targetId, userTab.targetId)

  const clicked = await timed('click in the agent window', () => agent.call('browser_click', { element: 'Greet', target: button }))
  assert.ok(!clicked.isError, clicked.text)
  {
    const { sessionId } = await browser.send('Target.attachToTarget', { targetId: agentTab.targetId, flatten: true })
    const { result } = await browser.send('Runtime.evaluate', { expression: 'JSON.stringify({ events: __events, out: document.getElementById("out").textContent, hidden: document.hidden })', returnByValue: true }, sessionId)
    await browser.send('Target.detachFromTarget', { sessionId })
    log('page after the click:', result.value)
  }
  const after = await until('greeting', async () => {
    const text = (await agent.call('browser_snapshot', {})).text
    return text.includes('Hello Sillage') ? text : null
  })
  assert.ok(after)
  const groups = await inWorker('chrome.tabGroups.query({}).then((list) => list.map(({ title, color }) => ({ title, color })))')
  assert.deepEqual(groups, [{ title: 'Fix login flow', color: 'orange' }])
  assert.equal(await inWorker('chrome.action.getBadgeText({})'), '1')

  const shot = await timed('screenshot', () => agent.rpc('tools/call', { name: 'browser_take_screenshot', arguments: {} }))
  const image = shot.content?.find((part) => part.type === 'image')
  if (image) await writeFile(join(shots, 'agent-screenshot.png'), Buffer.from(image.data, 'base64'))
  log('agent screenshot:', image ? `${Buffer.from(image.data, 'base64').length} bytes` : 'none', shot.isError ? shot.content : '')

  // The user's colour scheme is untouched by Playwright attaching (noDefaults on this path).
  const userTabs = await hub.listTabs('conv-fix-login')
  const mine = userTabs.find((tab) => tab.title.startsWith('User tab'))
  assert.ok(mine, JSON.stringify(userTabs))
  log('user tab title before take:', mine.title)
  await timed('take the user tab', () => hub.take('conv-fix-login', mine.tabId, 'debugger'))
  // The extension hands the tab over to the agent's browser context asynchronously: poll its list.
  let listed
  for (let i = 0; i < 25; i++) {
    listed = await agent.call('browser_tabs', { action: 'list' })
    if (/User tab/.test(listed.text)) break
    await delay(200)
  }
  assert.match(listed.text, /User tab/, listed.text)
  const index = Number(listed.text.split('\n').find((line) => line.includes('User tab'))?.match(/(\d+)/)?.[1])
  const selected = await timed('select the taken tab', () => agent.call('browser_tabs', { action: 'select', index }))
  assert.ok(!selected.isError, selected.text)
  const draft = await timed('evaluate in the taken tab', () => agent.call('browser_evaluate', { function: '() => document.querySelector("#draft").value' }))
  assert.match(draft.text, /half-written reply/, draft.text)
  const titleAfter = (await hub.listTabs('conv-fix-login')).find((tab) => tab.tabId === mine.tabId).title
  log('user tab title after take:', titleAfter)
  assert.equal(titleAfter, mine.title, 'attaching must not change the page colour scheme')

  // Another session cannot grab a held tab; another account cannot see this browser at all.
  await assert.rejects(hub.take('conv-other', mine.tabId), /already held/)
  await assert.rejects(hub.listTabs('conv-stranger'), /not connected/)

  // Whole-profile commands are refused even through arbitrary Playwright code.
  const codeTool = tools.find((tool) => tool.name === 'browser_run_code_unsafe' || tool.name === 'browser_run_code')
  if (codeTool) {
    const dump = await agent.call(codeTool.name, { code: 'async (page) => JSON.stringify(await page.context().cookies())' })
    log('cookie dump attempt:', dump.isError ? 'refused' : 'ALLOWED', dump.text.split('\n').find((line) => /cookie/i.test(line)) ?? dump.text.slice(0, 200))
    assert.ok(dump.isError || /not allowed/i.test(dump.text), dump.text)
  }

  // Screen capture of the real browser window: tab group and Chrome's debugging banner.
  await browser.send('Target.activateTarget', { targetId: userTab.targetId })
  await delay(800)
  try {
    execFileSync('python3', ['-I', '-c', `from PIL import ImageGrab
image = ImageGrab.grab(xdisplay='${display}')
assert image.size == (1280, 860), image.size
image.save('${join(shots, 'window.png')}')`])
    log('window capture saved')
  } catch (err) {
    log('window capture failed:', err.message)
  }

  // Popup, rendered as a tab of its own.
  const popupTarget = (await browser.send('Target.createTarget', { url: `chrome-extension://${extensionId}/popup.html` })).targetId
  const popup = (await browser.send('Target.attachToTarget', { targetId: popupTarget, flatten: true })).sessionId
  await browser.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 330, deviceScaleFactor: 2, mobile: false }, popup)
  await delay(800)
  const popupShot = await browser.send('Page.captureScreenshot', { format: 'png' }, popup)
  await writeFile(join(shots, 'popup-on.png'), Buffer.from(popupShot.data, 'base64'))
  await browser.send('Target.closeTarget', { targetId: popupTarget })

  // The user takes a tab back by dragging it out of the group: the agent loses it at once.
  await inWorker(`chrome.tabs.ungroup(${mine.tabId})`)
  await until('take-back reaches the daemon', () => !hub.held('conv-fix-login').some((lease) => lease.tabId === mine.tabId))
  const gone = await agent.call('browser_tabs', { action: 'list' })
  assert.doesNotMatch(gone.text, /User tab/, gone.text)
  log('after take-back, agent sees:', gone.text.split('\n').filter((line) => /^\s*-/.test(line)).join(' | '))

  // Background mode: a hidden tab driven from inside the page, with no debugger (so no banner).
  const hiddenLease = await timed('open a background tab (page mode)', () => hub.open('conv-fix-login', `${base}/page/form?background`, true))
  await until('background page loaded', async () => (await hub.pageRun('conv-fix-login', hiddenLease.tabId, 'ready')).ok)
  const debuggerOnIt = await inWorker(`chrome.debugger.getTargets().then((list) => list.some((target) => target.tabId === ${hiddenLease.tabId} && target.attached))`)
  assert.equal(debuggerOnIt, false, 'page mode must not attach the debugger')
  const hiddenTarget = (await browser.send('Target.getTargets')).targetInfos.find((target) => target.url.endsWith('/page/form?background'))
  assert.equal(await visibility(hiddenTarget.targetId), 'hidden')
  await timed('type in the hidden tab', () => hub.pageRun('conv-fix-login', hiddenLease.tabId, 'type', '#name', 'Fond'))
  await timed('click in the hidden tab', () => hub.pageRun('conv-fix-login', hiddenLease.tabId, 'click', '#go'))
  const hiddenOut = await hub.pageRun('conv-fix-login', hiddenLease.tabId, 'text', '#out')
  assert.equal(hiddenOut.value, 'Hello Fond', JSON.stringify(hiddenOut))
  {
    const { sessionId } = await browser.send('Target.attachToTarget', { targetId: hiddenTarget.targetId, flatten: true })
    const { result } = await browser.send('Runtime.evaluate', { expression: 'JSON.stringify({ overlay: !!document.getElementById("sillage-agent-overlay"), events: __events })', returnByValue: true }, sessionId)
    await browser.send('Target.detachFromTarget', { sessionId })
    log('hidden tab after the in-page click:', result.value)
    assert.match(result.value, /"overlay":true/)
  }
  // Show it to capture the frame drawn around the viewport.
  await browser.send('Target.activateTarget', { targetId: hiddenTarget.targetId })
  await delay(1200)
  try {
    execFileSync('python3', ['-I', '-c', `from PIL import ImageGrab
image = ImageGrab.grab(xdisplay='${display}')
assert image.size == (1280, 860), image.size
image.save('${join(shots, 'overlay.png')}')`])
    log('overlay capture saved')
  } catch (err) {
    log('overlay capture failed:', err.message)
  }

  // The browser tools as an agent gets them: the user-browser MCP server, in page mode.
  const ub = stdioMcp([join(serverDir, 'src/mcp/user-browser-mcp.mjs')], {
    SILLAGE_USER_BROWSER_URL: base,
    SILLAGE_USER_BROWSER_CONVERSATION: 'conv-other',
    SILLAGE_USER_BROWSER_TOKEN: hub.tokenFor('conv-other'),
  })
  const ubTools = await ub.start()
  log(`user-browser server: ${ubTools.length} tools`)
  const opened = await timed('tools: navigate (opens a hidden tab)', () => ub.call('browser_navigate', { url: `${base}/page/form?tools` }))
  assert.ok(!opened.isError, opened.text)
  const nameRef = refOf(opened.text, /textbox "Name"/)
  const greetRef = refOf(opened.text, /button "Greet"/)
  assert.ok(nameRef && greetRef, opened.text)
  const typedByTool = await timed('tools: type', () => ub.call('browser_type', { element: 'Name', target: nameRef, text: 'Outils' }))
  assert.ok(!typedByTool.isError, typedByTool.text)
  const clickedByTool = await timed('tools: click', () => ub.call('browser_click', { element: 'Greet', target: greetRef }))
  assert.match(clickedByTool.text, /Hello Outils/, clickedByTool.text)
  const toolsTarget = (await browser.send('Target.getTargets')).targetInfos.find((target) => target.url.endsWith('/page/form?tools'))
  assert.equal(await visibility(toolsTarget.targetId), 'hidden')
  const toolsTabId = hub.held('conv-other')[0].tabId
  const debuggerOn = (tabId) => inWorker(`chrome.debugger.getTargets().then((list) => list.some((target) => target.tabId === ${tabId} && target.attached))`)
  assert.equal(await debuggerOn(toolsTabId), false)
  const toolsList = await ub.call('browser_tabs', { action: 'list' })
  assert.match(toolsList.text, /### Your tabs\n- 0: \(current\)/, toolsList.text)
  const evaluated = await timed('tools: evaluate', () => ub.call('browser_evaluate', { function: '() => document.title' }))
  assert.match(evaluated.text, /Form/, evaluated.text)
  // The agent's own function runs through the debugger and gets the element a snapshot reference
  // names; the page's globals are within reach, as in the agent browser.
  const onElement = await timed('tools: evaluate on an element', () => ub.call('browser_evaluate', { function: '(element) => element.value + " " + typeof window.__events', element: 'Name', target: nameRef }))
  assert.match(onElement.text, /Outils object/, onElement.text)
  // The debugger stays for the agent's next call: each time Chrome's banner comes or goes, every
  // page of the user's browser changes height (a YouTube Shorts feed jumps to another video).
  assert.equal(await debuggerOn(toolsTabId), true, 'the debugger stays between the calls')
  const thrown = await ub.call('browser_evaluate', { function: '() => { throw new Error("from the page") }' })
  assert.match(thrown.text, /from the page/, thrown.text)
  const hiddenShot = await ub.call('browser_take_screenshot', {})
  assert.ok(hiddenShot.isError, 'a hidden tab cannot be captured')
  log('screenshot of a hidden tab:', hiddenShot.text.split('\n').at(-1))
  // An action that loads another page answers with that page, however slow the server, while an
  // action that stays on the page answers at once (the greeting above).
  assert.ok(timings.find(([label]) => label === 'tools: click')[1] < 2000, 'a same-page click does not wait')
  const searchPage = await ub.call('browser_navigate', { url: `${base}/page/search` })
  const submitted = await timed('tools: type + Enter to a slow page', () => ub.call('browser_type', { element: 'Query', target: refOf(searchPage.text, /textbox "Query"/), text: 'sillage', submit: true }))
  assert.match(submitted.text, /Page Title: Result/, submitted.text)
  assert.match(submitted.text, /Results for sillage/, submitted.text)
  const linkPage = await ub.call('browser_navigate', { url: `${base}/page/search` })
  const followed = await timed('tools: click a link to a slow page', () => ub.call('browser_click', { element: 'Slow link', target: refOf(linkPage.text, /link "Slow link"/) }))
  assert.match(followed.text, /Results for link/, followed.text)
  log('actions that load a slow page answer with the new page')
  const chat = await ub.call('browser_navigate', { url: `${base}/page/chat` })
  const messageRef = refOf(chat.text, /textbox "Message"/)
  const replyRef = refOf(chat.text, /textbox "Reply"/)
  assert.ok(messageRef && replyRef, chat.text)
  const sent = await timed('tools: type + submit in a rich editor', () => ub.call('browser_type', { element: 'Message', target: messageRef, text: 'Bonjour', submit: true }))
  assert.match(sent.text, /listitem[^\n]*"Message: Bonjour"/, sent.text)
  await ub.call('browser_type', { element: 'Reply', target: replyRef, text: 'Salut' })
  for (const key of ['Backspace', 'e', 'Enter']) assert.ok(!(await ub.call('browser_press_key', { key })).isError)
  const replied = await ub.call('browser_snapshot', {})
  assert.match(replied.text, /listitem[^\n]*"Reply: Salue"/, replied.text)
  log('rich editors with their own model get the text, and Enter sends it')
  const stale = await ub.call('browser_click', { target: 'e999' })
  log('stale reference:', stale.text.split('\n').at(-1))
  assert.ok(stale.isError)
  const closedByTool = await ub.call('browser_tabs', { action: 'close' })
  assert.match(closedByTool.text, /closed/)

  // Left alone, the debugger comes off a minute after the agent's last call; a tab handed back
  // loses it at once.
  const keptPage = await ub.call('browser_navigate', { url: `${base}/page/form?kept` })
  assert.ok(!keptPage.isError, keptPage.text)
  const keptTabId = hub.held('conv-other')[0].tabId
  assert.ok(!(await ub.call('browser_evaluate', { function: '() => 1' })).isError)
  const lastCall = Date.now()
  assert.equal(await debuggerOn(keptTabId), true)
  await timed('tools: debugger off after the last call', () => until('debugger off', async () => !(await debuggerOn(keptTabId)), 75_000))
  const keptFor = Date.now() - lastCall
  assert.ok(keptFor > 55_000, `the debugger left ${keptFor} ms after the last call`)
  assert.ok(!(await ub.call('browser_evaluate', { function: '() => 2' })).isError)
  assert.equal(await debuggerOn(keptTabId), true, 'a later call attaches it again')
  const handedBack = await ub.call('browser_tabs', { action: 'release' })
  assert.match(handedBack.text, /handed back/, handedBack.text)
  assert.equal(await debuggerOn(keptTabId), false, 'a tab handed back loses the debugger at once')
  await inWorker(`chrome.tabs.remove(${keptTabId})`)

  // Two independent daemons, deliberately using the same account and conversation ids.
  const otherTickets = new EnrollmentTickets()
  const other = new UserBrowserHub(new MemoryDeviceStore(), otherTickets, (id) => conversations[id] ?? null, randomBytes(32))
  const second = Fastify()
  closers.push(() => second.close())
  await second.register(websocket)
  registerUserBrowserRoutes(second, other)
  const origin = await second.listen({ host: '127.0.0.1', port: 0 })
  const extensionPage = async (path) => {
    const { targetId } = await browser.send('Target.createTarget', { url: `chrome-extension://${extensionId}/${path}` })
    const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true })
    const evaluate = async (expression) => (await browser.send('Runtime.evaluate', { expression, returnByValue: true }, sessionId)).result.value
    return { targetId, evaluate }
  }
  const linkSecond = async (ticket, replaces) => {
    const page = await extensionPage(`link.html#instance=${encodeURIComponent(origin)}&ticket=${ticket}`)
    await until('second address confirmation', () => page.evaluate('document.querySelector("#confirm-view")?.hidden === false'))
    assert.equal(await page.evaluate('!document.querySelector("#replaces").hidden'), replaces)
    await page.evaluate('document.querySelector("#confirm").click()')
    return page
  }
  const conversation = 'conv-fix-login'
  const firstDevice = linked(hub, 'alex').deviceId
  await linkSecond(otherTickets.issue('alex'), false)
  const otherDevice = await until('second instance connects', () => linked(other, 'alex'))
  assert.equal(otherDevice.enabled, false)
  assert.equal(linked(hub, 'alex').enabled, true)
  assert.equal(linked(hub, 'alex').deviceId, firstDevice)
  await assert.rejects(other.listTabs(conversation), /switched off/)
  const multiPopup = await extensionPage('popup.html')
  const toggleSecond = async () => {
    await until('both switches', () => multiPopup.evaluate('document.querySelectorAll("#instances .toggle").length === 2'))
    await multiPopup.evaluate('document.querySelectorAll("#instances .toggle")[1].click()')
  }
  await toggleSecond()
  await until('second switch on', () => linked(other, 'alex')?.enabled)
  const a = await hub.open(conversation, base + '/page/form', true)
  const b = await other.open(conversation, base + '/page/user', true)
  assert.ok(!(await other.listTabs(conversation)).some((tab) => tab.tabId === a.tabId))
  assert.ok(!(await hub.listTabs(conversation)).some((tab) => tab.tabId === b.tabId))
  await assert.rejects(other.take(conversation, a.tabId), /already held/)
  await assert.rejects(other.browserFor(conversation).send('tabs.close', { tabId: a.tabId }), /not held/)
  await assert.rejects(other.browserFor(conversation).send('engine.call', { tabId: a.tabId, name: 'snapshot' }), /not held/)
  const staleTicket = await linkSecond('expired_ticket_for_test', true)
  await until('invalid ticket rejected', () => staleTicket.evaluate('document.querySelector("#failed-view")?.hidden === false'))
  assert.equal(linked(other, 'alex').deviceId, otherDevice.deviceId)
  assert.ok(linked(other, 'alex').enabled)
  await browser.send('Target.closeTarget', { targetId: staleTicket.targetId })
  await toggleSecond()
  await until('second alone releases', () => !linked(other, 'alex')?.enabled && other.held(conversation).length === 0)
  assert.ok(hub.held(conversation).some((lease) => lease.tabId === a.tabId))
  await toggleSecond()
  await until('second back on', () => linked(other, 'alex')?.enabled)
  const race = await Promise.allSettled([hub.take(conversation, b.tabId), other.take(conversation, b.tabId)])
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1, 'simultaneous claims have one winner')
  if (race[0].status === 'fulfilled') {
    await hub.release(conversation, b.tabId)
    await other.take(conversation, b.tabId)
  }
  other.revoke('alex', otherDevice.deviceId)
  await until('second revoked', () => multiPopup.evaluate('document.querySelectorAll("#instances .status")[1]?.dataset.state === "refused"'))
  await until('revoked tab returned', async () => (await hub.listTabs(conversation)).some((tab) => tab.tabId === b.tabId))
  assert.ok(linked(hub, 'alex').enabled)
  await linkSecond(otherTickets.issue('alex'), true)
  const replacement = await until('replacement connects', () => linked(other, 'alex'))
  assert.notEqual(replacement.deviceId, otherDevice.deviceId)
  assert.equal(replacement.enabled, false)
  assert.equal(linked(hub, 'alex').deviceId, firstDevice)
  await until('replacement ready', () => multiPopup.evaluate('document.querySelectorAll("#instances .status")[1]?.dataset.state === "off"'))
  await toggleSecond()
  await until('new link enabled', () => linked(other, 'alex')?.enabled)
  await other.take(conversation, b.tabId)
  await multiPopup.evaluate('document.querySelectorAll(".details")[1].click()')
  await until('second details', () => multiPopup.evaluate('document.querySelector("#instance").textContent === ' + JSON.stringify(origin)))
  await multiPopup.evaluate('document.querySelector("#forget").click(); document.querySelector("[value=forget]").click()')
  await until('forget disconnects the second link', () => !linked(other, 'alex'))
  await until('forgotten tab returned', async () => (await hub.listTabs(conversation)).some((tab) => tab.tabId === b.tabId))
  assert.ok(linked(hub, 'alex').enabled)
  await hub.release(conversation, a.tabId)
  await inWorker(`chrome.tabs.remove([${a.tabId},${b.tabId}])`)
  await browser.send('Target.closeTarget', { targetId: multiPopup.targetId })
  log('multi-instance: independent enrollment, claims, switches, failed relink and revocation')

  // Keepalive: no traffic for 40 s (Chrome's idle limit is 30 s) and the worker keeps its socket.
  await inWorker('globalThis.__probe = "same-worker"')
  await browser.send('Target.detachFromTarget', { sessionId: workerSession })
  log('idle for 40 s without DevTools on the worker…')
  await delay(40_000)
  assert.ok(linked(hub, 'alex'), 'the extension disconnected while idle')
  workerSession = (await browser.send('Target.attachToTarget', { targetId: worker.targetId, flatten: true })).sessionId
  const probe = await inWorker('globalThis.__probe ?? "restarted"')
  log('worker after idle:', probe)

  // The switch off releases everything; the agent's next call says why.
  await inWorker('chrome.storage.local.get("profiles").then(({ profiles }) => chrome.storage.local.set({ profiles: profiles.map(p => ({ ...p, enabled: false })) }))')
  await until('leases dropped', () => hub.held('conv-fix-login').length === 0)
  const offAgain = await agent.call('browser_navigate', { url: `${base}/page/form?again` })
  assert.ok(offAgain.isError, offAgain.text)
  assert.equal(await inWorker('chrome.tabGroups.query({}).then((list) => list.length)'), 0)
  log('after switch off, agent sees:', offAgain.text.split('\n').find((line) => /switched off|not/i.test(line)))

  console.log('\nok — timings (ms):')
  for (const [label, ms] of timings) console.log(`  ${String(ms).padStart(6)}  ${label}`)
  console.log(`captures in ${shots}`)
} catch (err) {
  console.error(err)
  process.exitCode = 1
} finally {
  for (const child of processes) child.kill()
  for (const close of closers) await close().catch(() => {})
  await delay(500)
  await rm(scratch, { recursive: true, force: true, maxRetries: 5 }).catch(() => {})
  process.exit()
}

function linked(hub, userId) {
  try {
    const link = hub.browserFor(Object.keys({ 'conv-fix-login': 1 })[0])
    return link.userId === userId ? { deviceId: link.deviceId, label: link.label, version: link.version, enabled: link.enabled } : null
  } catch {
    return null
  }
}
