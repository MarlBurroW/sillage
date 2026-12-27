import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { startStack } from './checks/harness.mjs'
import { installKeyboard } from './checks/keyboard.mjs'

/**
 * The on-screen keyboard and the size of the app above it (lib/viewport.ts), on a bare page. Both
 * kinds of browser are played: older iPhones, where only the visual viewport shrinks and iOS slides
 * the page (checks/keyboard.mjs), and those that shorten the page itself (the window is resized).
 * Chromium draws neither: only a real iPhone shows whether the movement matches the keyboard's.
 */
const stack = await startStack({ server: false, login: null })
const KEYBOARD = 320
const PAGE = `<html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>
  <main class="app-layer" style="display:flex;flex-direction:column">
    <header style="height:40px;flex-shrink:0"><button>Menu</button></header>
    <div id="thread" data-lowers-keyboard style="flex:1;min-height:0;overflow:auto"><p style="height:1500px;margin:0">Conversation <a href="#lien" style="display:block;height:44px">Lien</a></p></div>
    <section class="keyboard-fold" style="flex-shrink:0"><div><div style="height:36px">Modèle</div></div></section>
    <textarea aria-label="Message" style="flex-shrink:0"></textarea><button id="send">Envoyer</button>
  </main><div id="hook"></div><i id="edge" style="position:fixed;bottom:var(--sg-keyboard)"></i></body></html>`

async function open({ width, height, installed = false, screenSize, insets, before, reducedMotion } = {}) {
  const context = await stack.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, reducedMotion })
  await context.route('**/__viewport_check', (route) => route.fulfill({ contentType: 'text/html', body: PAGE }))
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  if (insets) await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: insets.top, topMax: insets.top, bottom: insets.bottom, bottomMax: insets.bottom } })
  await installKeyboard(page)
  await page.addInitScript(({ installed, screenSize }) => {
    if (screenSize) for (const side of ['width', 'height']) Object.defineProperty(screen, side, { configurable: true, get: () => screenSize[side] })
    if (installed) {
      const native = window.matchMedia.bind(window)
      window.matchMedia = (query) => /display-mode:\s*standalone/.test(query) ? native('all') : native(query)
    }
    window.realigned = 0
    const scrollTo = window.scrollTo.bind(window)
    window.scrollTo = (...args) => { window.realigned++; scrollTo(...args) }
  }, { installed, screenSize })
  await page.goto('/__viewport_check')
  if (before) await page.evaluate(before)
  await page.evaluate(async () => {
    const refresh = (await import('/@react-refresh')).default
    refresh.injectIntoGlobalHook(window)
    window.$RefreshReg$ = () => {}
    window.$RefreshSig$ = () => (type) => type
    window.__vite_plugin_react_preamble_installed__ = true
    await import('/src/styles/index.css')
    const React = (await import('/node_modules/.vite/deps/react.js')).default
    const { createRoot } = (await import('/node_modules/.vite/deps/react-dom_client.js')).default
    const viewport = await import('/src/lib/viewport.ts')
    function Hook() {
      viewport.useVisualViewport()
      return React.createElement('output', null, String(viewport.useKeyboardOpen()))
    }
    createRoot(document.getElementById('hook')).render(React.createElement(Hook))
    document.getElementById('send').addEventListener('mousedown', viewport.keepTyping)
  })
  await page.locator('output').waitFor()
  await delay(60)
  const read = () => page.evaluate(() => {
    const root = document.documentElement
    const layer = document.querySelector('.app-layer').getBoundingClientRect()
    /** What `bottom: var(--sg-keyboard)` leaves under it, from the bottom of the page. */
    const hiddenBelow = () => Math.round(window.innerHeight - document.getElementById('edge').getBoundingClientRect().bottom)
    return {
      keyboard: root.dataset.keyboard ?? null, hook: document.querySelector('output').textContent,
      app: root.style.getPropertyValue('--sg-app-height'), hidden: hiddenBelow(),
      gap: root.style.getPropertyValue('--sg-viewport-gap'), top: Math.round(layer.top), height: Math.round(layer.height),
      fold: Math.round(document.querySelector('.keyboard-fold').getBoundingClientRect().height), focused: document.activeElement.tagName,
    }
  })
  /** The app's height at each frame of the next 400 ms, whatever `action` does. */
  const film = async (action) => {
    await page.evaluate(() => {
      window.frames_ = []
      const layer = document.querySelector('.app-layer'), start = performance.now()
      const step = () => { window.frames_.push(Math.round(layer.getBoundingClientRect().height)); if (performance.now() - start < 1200) requestAnimationFrame(step) }
      requestAnimationFrame(step)
    })
    await action()
    await delay(450)
    return page.evaluate(() => window.frames_)
  }
  const swipe = async (from, to) => {
    const touch = (type, point) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [{ x: point[0], y: point[1], id: 1 }] : [] })
    await touch('touchStart', from)
    for (let i = 1; i <= 8; i++) { await touch('touchMove', [from[0] + (to[0] - from[0]) * i / 8, from[1] + (to[1] - from[1]) * i / 8]); await delay(16) }
    await touch('touchEnd')
  }
  return { context, page, field: page.getByRole('textbox'), read, film, swipe, settle: () => delay(330) }
}

/** Reached by several steps, all the same way: neither a jump nor a detour. */
function assertGlides(frames, from, to, label) {
  const way = Math.sign(to - from)
  const between = new Set(frames.filter((value) => way * (value - from) > 1 && way * (to - value) > 1))
  assert.ok(between.size >= 3, `${label}: moves through intermediate heights ${JSON.stringify(frames)}`)
  for (let i = 1; i < frames.length; i++) assert.ok(way * (frames[i] - frames[i - 1]) >= -1, `${label}: never goes back ${JSON.stringify(frames)}`)
  assert.equal(frames.at(-1), to, label)
}

try {
  for (const size of [{ width: 1180, height: 820 }, { width: 820, height: 1180 }, { width: 390, height: 844 }]) {
    const above = size.height - KEYBOARD
    // An older iPhone or iPad: the page keeps its height, and iOS slides it 40 px to show the field.
    {
      const { context, page, field, read, film, settle } = await open(size)
      assert.deepEqual(await read(), { keyboard: null, hook: 'false', app: '', hidden: 0, gap: '', top: 0, height: size.height, fold: 36, focused: 'BODY' })
      await field.tap()
      const frames = await film(() => page.evaluate((px) => window.keyboard(px, { slid: 40 }), KEYBOARD))
      assertGlides(frames, size.height, above, 'First opening')
      const open_ = await read()
      assert.deepEqual({ ...open_, fold: 0 }, { keyboard: 'open', hook: 'true', app: `${above}px`, hidden: KEYBOARD - 40, gap: '', top: 40, height: above, fold: 0, focused: 'TEXTAREA' })
      assert.equal(open_.fold, size.width < 768 ? 0 : 36, 'Secondary rows fold on a phone only')
      const bounds = await field.boundingBox()
      assert.ok(bounds.y >= 40 && bounds.y + bounds.height <= above + 40, `Field visible ${JSON.stringify({ size, bounds })}`)

      // iOS slides the page again: the app follows by itself, and no event restyles the page.
      const writes = await page.evaluate(async () => {
        const root = document.documentElement, seen = []
        const observer = new MutationObserver((records) => seen.push(...records.map((record) => record.attributeName)))
        observer.observe(root, { attributes: true })
        for (let i = 1; i <= 20; i++) { window.slide(40 + i); window.visualViewport.dispatchEvent(new Event('resize')); await new Promise(requestAnimationFrame) }
        observer.disconnect()
        return seen.length
      })
      assert.equal(writes, 0, 'Nothing is written on the root while the page slides')
      assert.equal((await read()).top, 60)
      await page.evaluate(() => window.slide(0))

      // Turned while typing, it stays open.
      await page.evaluate(() => window.dispatchEvent(new Event('orientationchange')))
      assert.equal((await read()).keyboard, 'open')

      // Closed with the focus kept (Android's back button): the touch regions of WebKit are realigned too.
      let before = await page.evaluate(() => window.realigned)
      assertGlides(await film(() => page.evaluate(() => window.keyboard(0))), above, size.height, 'Closing')
      assert.deepEqual(await read(), { keyboard: null, hook: 'false', app: '', hidden: 0, gap: '', top: 0, height: size.height, fold: 36, focused: 'TEXTAREA' })
      assert.ok(await page.evaluate(() => window.realigned) > before)

      // WebKit may close it without a word: losing the focus is enough.
      await page.evaluate((px) => window.keyboard(px), KEYBOARD)
      await settle()
      before = await page.evaluate(() => window.realigned)
      await page.evaluate(() => { window.keyboard(0, { emit: false }); document.querySelector('textarea').blur() })
      await delay(450)
      assert.equal((await read()).app, '')
      assert.ok(await page.evaluate(() => window.realigned) > before)
      await field.tap()
      assert.equal((await read()).focused, 'TEXTAREA', 'The field still answers')
      await context.close()
    }
    // Mounted with a keyboard already up.
    {
      const { context, page, field, read, settle } = await open({ ...size, before: `document.querySelector('textarea').focus(); window.keyboard(${KEYBOARD}, { emit: false })` })
      await settle()
      assert.equal((await read()).app, `${above}px`)
      const bounds = await field.boundingBox()
      assert.ok(bounds.y + bounds.height <= above)
      await page.evaluate(() => { window.keyboard(0); document.querySelector('textarea').blur() })
      await delay(450)
      assert.deepEqual((({ keyboard, app, height }) => ({ keyboard, app, height }))(await read()), { keyboard: null, app: '', height: size.height })
      await context.close()
    }
  }

  const phone = { width: 390, height: 844 }
  const above = phone.height - KEYBOARD

  // A browser that shortens the page itself: the same state, nothing hidden, the same movement.
  {
    const { context, page, field, read, film } = await open(phone)
    await page.setViewportSize({ ...phone, height: 700 })
    assert.equal((await read()).keyboard, null, 'A shorter page without a field being typed in is no keyboard')
    await page.setViewportSize(phone)
    await delay(60)
    await field.tap()
    assertGlides(await film(() => page.setViewportSize({ ...phone, height: above })), phone.height, above, 'Shortened page')
    assert.deepEqual(await read(), { keyboard: 'open', hook: 'true', app: `${above}px`, hidden: 0, gap: '', top: 0, height: above, fold: 0, focused: 'TEXTAREA' })
    assertGlides(await film(async () => { await page.evaluate(() => document.activeElement.blur()); await delay(120); await page.setViewportSize(phone) }), above, phone.height, 'Page given back')
    assert.equal((await read()).keyboard, null)

    // From the second time on, the app leaves with the keyboard: its height is known.
    assertGlides(await film(() => field.tap()), phone.height, above, 'Expected opening')
    assert.deepEqual((({ keyboard, hidden }) => ({ keyboard, hidden }))(await read()), { keyboard: 'open', hidden: KEYBOARD })
    // Layers rest on the edge of the keyboard by `bottom`, counted from the page's own: it moves when
    // the browser changes the page's height, a moment after the app, and they must not.
    await page.evaluate(() => {
      window.edges = []
      const step = () => { window.edges.push(Math.round(document.getElementById('edge').getBoundingClientRect().bottom)); requestAnimationFrame(step) }
      step()
    })
    const edges = () => page.evaluate(() => [...new Set(window.edges.splice(0))])
    await page.setViewportSize({ ...phone, height: above })
    await delay(200)
    assert.deepEqual(await edges(), [above], 'Page shortened under a height already expected')
    await page.evaluate(() => { document.activeElement.blur(); window.edges.length = 0 })
    await delay(100)
    await page.setViewportSize(phone)
    await delay(200)
    assert.deepEqual((await edges()).filter((edge) => edge !== above), [phone.height], 'Page given back after the keyboard left')
    await field.tap()
    await delay(300)
    await page.setViewportSize({ ...phone, height: above + 45 })
    await delay(500)
    assert.equal((await read()).height, above + 45, 'Another height than expected is taken once settled')

    await page.locator('#send').tap()
    assert.equal((await read()).focused, 'TEXTAREA', 'A button used while typing leaves the keyboard up')
    await context.close()
  }

  for (const [name, gesture, lowered] of [
    ['a tap on the page', ({ swipe }) => swipe([200, 300], [201, 300]), true],
    ['a pull downwards', ({ swipe }) => swipe([200, 150], [205, 260]), true],
    ['a scroll towards the end', ({ swipe }) => swipe([200, 300], [205, 150]), false],
    ['a pull outside the thread', ({ swipe }) => swipe([200, 15], [205, 120]), false],
    ['a pull that extends a selection', async ({ page, swipe }) => {
      await page.evaluate(() => { const node = document.querySelector('#thread p').firstChild; getSelection().setBaseAndExtent(node, 0, node, 8) })
      await page.evaluate(() => document.querySelector('textarea').focus())
      await page.evaluate(() => { const own = getSelection; window.getSelection = () => ({ isCollapsed: false, anchorNode: document.querySelector('#thread p').firstChild, own }) })
      await swipe([200, 150], [205, 260])
    }, false],
  ]) {
    const session = await open(phone)
    await session.field.tap()
    await session.page.evaluate((px) => window.keyboard(px), KEYBOARD)
    await session.settle()
    await gesture(session)
    await delay(60)
    assert.equal((await session.read()).keyboard, lowered ? null : 'open', name)
    await session.context.close()
  }

  // A field low in a form rides up on the edge of the keyboard, frame after frame, its list with it.
  {
    const { context, page } = await open({ ...phone, before: `document.querySelector('#thread p').insertAdjacentHTML('afterbegin', '<input id="low" aria-label="Nom" style="position:relative;top:600px;height:44px">')` })
    const low = page.locator('#low')
    await low.tap()
    const hidden = await page.evaluate(async (px) => {
      window.keyboard(px)
      const seen = [], start = performance.now()
      while (performance.now() - start < 400) {
        await new Promise(requestAnimationFrame)
        await new Promise((resolve) => setTimeout(resolve, 0))
        seen.push(Math.round(document.getElementById('low').getBoundingClientRect().bottom - document.getElementById('thread').getBoundingClientRect().bottom))
      }
      return seen
    }, KEYBOARD)
    assert.ok(Math.max(...hidden) <= 0, `The field never goes under the keyboard: ${hidden}`)
    assert.ok(await page.evaluate(() => document.getElementById('thread').scrollTop) > 0)
    const bounds = await low.boundingBox()
    assert.ok(bounds.y >= 40 && bounds.y + bounds.height <= above, JSON.stringify(bounds))
    await context.close()
  }

  // A keyboard case: the one expected never comes. The app goes back, and stops expecting one.
  {
    const { context, page, field, read, settle } = await open({ ...phone, before: `localStorage.setItem('sillage.keyboard', '{"portrait":${KEYBOARD}}')` })
    await field.tap()
    await settle()
    assert.equal((await read()).height, above)
    await delay(800)
    assert.deepEqual((({ keyboard, height }) => ({ keyboard, height }))(await read()), { keyboard: null, height: phone.height })
    await page.evaluate(() => document.activeElement.blur())
    await field.tap()
    await settle()
    assert.equal((await read()).height, phone.height)
    // One shows again: expected from then on.
    await page.evaluate((px) => window.keyboard(px), KEYBOARD)
    await settle()
    assert.equal(await page.evaluate(() => 'absent' in JSON.parse(localStorage.getItem('sillage.keyboard'))), false)
    await context.close()
  }

  // Pinching to zoom shows half the page, and is not a keyboard, focused field or not.
  {
    const { context, page, field, read } = await open(phone)
    for (const focused of [false, true]) {
      if (focused) await field.tap()
      const before = await page.evaluate(() => window.realigned)
      await page.evaluate(() => { window.pinch(2); for (let i = 0; i < 20; i++) window.slide(i * 5) })
      assert.deepEqual((({ keyboard, app, height, top }) => ({ keyboard, app, height, top }))(await read()), { keyboard: null, app: '', height: phone.height, top: 0 })
      assert.equal(await page.evaluate(() => window.realigned), before, 'Moving around a zoomed page is left alone')
      await page.evaluate(() => { window.slide(0); window.pinch(1) })
    }
    await context.close()
  }

  // A tablet held sideways has little left either: its rows fold like a phone's.
  {
    const { context, page, field, read, settle } = await open({ width: 1180, height: 820 })
    await field.tap()
    await page.evaluate(() => window.keyboard(420))
    await settle()
    assert.equal((await read()).fold, 0)
    await page.evaluate(() => window.keyboard(0))
    await settle()
    assert.equal((await read()).fold, 36)
    await context.close()
  }

  // Without movement for those who asked for none.
  {
    const { context, page, field, film } = await open({ ...phone, reducedMotion: 'reduce' })
    await field.tap()
    const frames = await film(() => page.evaluate((px) => window.keyboard(px), KEYBOARD))
    assert.deepEqual([...new Set(frames)], [phone.height, above])
    await context.close()
  }

  // The installed iPhone app: an icon of the time when the page went under the status bar leaves a
  // strip of its height at the bottom; one added since has the home indicator over the page.
  const screenSize = { width: 440, height: 956 }
  for (const [name, options, gap] of [
    ['old icon', { width: 440, height: 894, insets: { top: 62, bottom: 34 } }, '62px'],
    ['fresh icon', { width: 440, height: 894, insets: { top: 0, bottom: 34 } }, '0px'],
    ['held sideways', { width: 956, height: 440, insets: { top: 0, bottom: 21 } }, '0px'],
    ['iPad held sideways', { width: 1180, height: 796, insets: { top: 24, bottom: 20 }, screenSize: { width: 820, height: 1180 } }, '24px'],
  ]) {
    const { context, page, field, read, settle } = await open({ installed: true, screenSize, ...options })
    const room = () => page.evaluate(() => { const probe = document.createElement('div'); probe.className = 'pb-safe'; document.body.append(probe); const value = getComputedStyle(probe).paddingBottom; probe.remove(); return value })
    assert.equal((await read()).gap, gap, name)
    assert.equal(await room(), `${Math.max(0, options.insets.bottom - Number.parseInt(gap, 10))}px`, name)
    await field.tap()
    await page.evaluate(() => window.keyboard(210))
    await settle()
    assert.equal(await room(), '0px', `${name}: the keyboard covers the home indicator`)
    await context.close()
  }

  assert.deepEqual(stack.errors, [])
  console.log('Clavier : mouvement sur téléphone et tablette, page réduite ou glissée, hauteur attendue, gestes, zoom et marges de sécurité OK')
} finally {
  await stack.stop()
}
