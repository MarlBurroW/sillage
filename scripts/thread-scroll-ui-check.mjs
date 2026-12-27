// The thread's real scroll hooks under a live turn: follow the bottom, and never fight the reader.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'

const web = fileURLToPath(new URL('../apps/web/', import.meta.url))
const socket = createServer().listen(0, '127.0.0.1')
await once(socket, 'listening')
const port = socket.address().port
await new Promise((resolve) => socket.close(resolve))
const origin = `http://127.0.0.1:${port}`
const vite = spawn(process.execPath, [web + 'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: web, stdio: 'pipe' })
let diagnostics = ''
for (const stream of [vite.stdout, vite.stderr]) stream.on('data', (chunk) => { diagnostics = (diagnostics + chunk).slice(-6000) })

/** The conversation's thread, or with `pane` the sub-agent pane's (AgentsPane FollowedThread). */
async function mount(page, pane = false) {
  await page.goto(origin + '/__scroll_check')
  await page.evaluate(async (pane) => {
    const refresh = (await import('/@react-refresh')).default
    refresh.injectIntoGlobalHook(window)
    window.$RefreshReg$ = () => {}
    window.$RefreshSig$ = () => (type) => type
    window.__vite_plugin_react_preamble_installed__ = true
    await import('/src/styles/index.css')
    const { useThreadPlacement } = await import('/src/routes/conversation/use-thread-placement.ts')
    const { useThreadPositioning } = await import('/src/routes/conversation/use-thread-positioning.ts')
    const React = (await import('/node_modules/.vite/deps/react.js')).default
    const { createRoot } = (await import('/node_modules/.vite/deps/react-dom_client.js')).default
    window.flushSync = (await import('/node_modules/.vite/deps/react-dom.js')).default.flushSync
    const source = await (await fetch('/src/routes/conversation/use-thread-positioning.ts')).text()
    const { MemoryRouter } = await import(source.match(/from ["']([^"']*react-router-dom[^"']+)["']/)[1])
    const h = React.createElement
    const noop = () => {}
    const never = () => false
    function Screen() {
      const [state, setState] = React.useState({ items: Array.from({ length: 30 }, (_, i) => ({ id: i, height: 90 })), lastSeq: 1 })
      window.setHeight = (id, change) => setState((s) => ({ items: s.items.map((item) => item.id === id ? { ...item, height: change(item.height) } : item), lastSeq: s.lastSeq + 1 }))
      const scroller = React.useRef(null)
      const placement = useThreadPlacement('fixture')
      window.thread = placement.thread
      useThreadPositioning({ scroller, conversationId: 'fixture', conversation: { id: 'fixture' }, stream: { loading: false, state }, placement, growWindowTo: never, setFlashed: noop })
      return h('div', { style: { height: '100dvh', display: 'flex', flexDirection: 'column' } },
        // Same classes as the scroller of ConversationPage.
        h('div', { id: 'thread', ref: scroller, className: 'relative min-h-0 flex-1 overflow-y-auto overscroll-contain' },
          h('div', null, state.items.map((item) => h('div', { key: item.id, 'data-seq': item.id + 1, style: { height: item.height, borderTop: '1px solid' } }, item.id)))))
    }
    // The same owner behind the pane's own scroller.
    const { FollowedThread } = pane ? await import('/src/components/panel/AgentsPane.tsx') : {}
    const { ThreadScrollContext } = await import('/src/lib/use-thread-scroll.ts')
    const Reach = () => { window.thread = React.useContext(ThreadScrollContext); return null }
    function Pane() {
      const [items, setItems] = React.useState(Array.from({ length: 30 }, (_, i) => ({ id: i, height: 90 })))
      window.setHeight = (id, change) => setItems((list) => list.map((item) => item.id === id ? { ...item, height: change(item.height) } : item))
      // The pane's scroller has no id of its own; children commit first, so it is there.
      React.useLayoutEffect(() => { document.querySelector('#check .overflow-y-auto').id = 'thread' }, [])
      return h('div', { style: { height: '100dvh', display: 'flex', flexDirection: 'column' } },
        h(FollowedThread, null, h(Reach),
          items.map((item) => h('div', { key: item.id, 'data-seq': item.id + 1, style: { height: item.height, borderTop: '1px solid' } }, item.id))))
    }
    createRoot(document.getElementById('check')).render(h(MemoryRouter, null, h(pane ? Pane : Screen)))
    // Positions the reader actually sees, one per frame.
    window.record = () => {
      const node = document.getElementById('thread')
      window.tops = []
      const step = () => { if (!window.tops) return; window.tops.push(node.scrollTop); requestAnimationFrame(step) }
      requestAnimationFrame(step)
    }
    window.stopRecord = () => { const tops = window.tops; window.tops = null; return tops }
    window.stream = (id, step, every) => { window.streaming = setInterval(() => window.setHeight(id, (height) => height + step), every) }
    window.stopStream = () => clearInterval(window.streaming)
  }, pane)
  await page.waitForFunction(() => { const n = document.getElementById('thread'); return n && n.scrollHeight - n.clientHeight - n.scrollTop < 2 })
  await delay(100)
}

const distance = (page) => page.locator('#thread').evaluate((n) => n.scrollHeight - n.clientHeight - n.scrollTop)
const stuck = (page) => page.evaluate(() => window.thread.view.following)
/** Frames that went back down while the reader was only scrolling up. */
const reversals = (tops) => tops.filter((top, i) => i > 0 && top > tops[i - 1] + 1).length
async function wheel(page, step, count) {
  for (let i = 0; i < count; i++) { await page.mouse.wheel(0, step); await delay(16) }
}

let browser
try {
  for (let i = 0; i < 150; i++) { if (await fetch(origin).then((r) => r.ok).catch(() => false)) break; await delay(100) }
  browser = await chromium.launch()
  const page = await (await browser.newContext({ viewport: { width: 900, height: 700 }, serviceWorkers: 'block' })).newPage()
  await page.route('**/__scroll_check', (route) => route.fulfill({ contentType: 'text/html', body: '<html><body style="margin:0"><div id="check"></div></body></html>' }))
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const failures = []
  const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${detail}`); if (!ok) failures.push(name) }

  // `behind`: the thread glides after its end, so it trails text that never pauses by what comes in
  // eighty milliseconds.
  for (const [label, step, every, behind] of [['events that change no height', 0, 20, 2], ['growing answer', 14, 50, 45], ['fast growing answer', 9, 16, 75]]) {
    await mount(page)
    await page.mouse.move(400, 300)
    await page.evaluate(([step, every]) => window.stream(29, step, every), [step, every])
    await delay(300)
    let away = await distance(page)
    check(`${label}: follows the bottom`, away < behind, `${away}px away`)
    await page.evaluate(() => window.record())
    await wheel(page, -8, 40)
    await delay(150)
    // The thread rightly follows until the first notch: count from the first frame that went up.
    const all = await page.evaluate(() => window.stopRecord())
    const tops = all.slice(Math.max(0, all.findIndex((top, i) => top > (all[i + 1] ?? top))))
    const moved = tops[0] - tops.at(-1)
    check(`${label}: a slow scroll up is never pulled back`, reversals(tops) === 0 && moved > 280, `${reversals(tops)} reversals, moved ${Math.round(moved)}px of 320`)
    check(`${label}: reading detaches`, !await stuck(page))
    // Content growing above a detached reader must not cancel their gesture either.
    await wheel(page, -40, 10)
    await page.evaluate(() => { window.stopStream(); window.stream(0, 3, 16); window.record() })
    const seen = () => page.evaluate(() => { const n = document.getElementById('thread'); return document.querySelector('[data-seq="28"]').getBoundingClientRect().top - n.getBoundingClientRect().top })
    const before = await seen()
    await wheel(page, -8, 25)
    await delay(150)
    const shifted = await seen() - before
    await page.evaluate(() => window.stopRecord())
    check(`${label}: growth above keeps the reader's own scrolling`, Math.abs(shifted - 200) < 12, `${Math.round(shifted)}px of 200`)
    await page.evaluate(([step, every]) => { window.stopStream(); window.stream(29, step, every) }, [step, every])
    await page.mouse.wheel(0, 20000)
    await delay(400)
    away = await distance(page)
    check(`${label}: returning to the bottom follows again`, await stuck(page) && away < behind, `${away}px away`)
    await page.evaluate(() => window.stopStream())
  }

  // On a busy machine a live update can commit between the reader's first notch and its scroll
  // event, which then arrives after the thread grew. Same task here, so no frame comes between.
  // The sub-agent pane follows its thread through the same layout hook, so it had the same race.
  let away
  for (const [label, pane] of [['conversation', false], ['sub-agent pane', true]]) {
    await mount(page, pane)
    await page.evaluate(() => {
      window.record()
      document.getElementById('thread').dispatchEvent(new WheelEvent('wheel', { deltaY: -8 }))
      document.getElementById('thread').scrollTop -= 8
      window.flushSync(() => window.setHeight(29, (height) => height + 14))
    })
    await delay(150)
    const late = await page.evaluate(() => window.stopRecord())
    away = await distance(page)
    check(`${label}: a notch reported after a live update is kept`, reversals(late) === 0 && !await stuck(page) && away >= 20, `${reversals(late)} reversals, ${away}px away`)
  }

  // The answer shrinks (a tool group folds) then grows: the browser clamps the position upwards
  // without any gesture, and the thread must keep following.
  await mount(page)
  for (let i = 0; i < 12; i++) { await page.evaluate((i) => window.setHeight(29, () => i % 2 ? 60 : 600), i); await delay(i * 4) }
  await delay(100)
  away = await distance(page)
  check('shrinking content keeps following', await stuck(page) && away < 2, `${away}px away`)

  // The same within one update, which ends taller than it began: WebKit gives the position back at
  // once, as this layout asked for halfway does here (late highlighting of the last code block).
  await page.evaluate(() => {
    const row = document.querySelector('[data-seq="30"]')
    row.style.height = '0px'
    void document.getElementById('thread').scrollTop
    row.style.height = '640px'
  })
  for (let i = 0; i < 20 && await distance(page) >= 2; i++) await delay(100)
  away = await distance(page)
  check('content redrawn at the end keeps following', await stuck(page) && away < 2, `${away}px away`)

  // Late growth React knows nothing about: highlighted code, an image.
  await page.evaluate(() => { document.querySelector('[data-seq="28"]').style.height = '400px' })
  await delay(80)
  away = await distance(page)
  check('late growth keeps following', await stuck(page) && away < 2, `${away}px away`)

  assert.deepEqual(errors, [])
  assert.deepEqual(failures, [])
} catch (error) { console.error(diagnostics); throw error }
finally { await browser?.close(); vite.kill('SIGTERM'); await once(vite, 'exit').catch(() => {}) }
