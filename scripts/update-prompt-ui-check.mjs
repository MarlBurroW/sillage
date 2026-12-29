import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'

/*
 * Update prompt: once a new service worker waits, the page says it was updated, names the version
 * it will load (from version.json), folds on "Later" without disappearing, and reloads through the
 * service worker. A phone says nothing and reloads once it is put away, unless a form holds text;
 * without such a moment it ends up asking too. The PWA hook is replaced by a stub: a real service
 * worker cannot be made to wait on demand under Vite.
 */

const web = fileURLToPath(new URL('../apps/web/', import.meta.url))
const socket = createServer().listen(0, '127.0.0.1')
await once(socket, 'listening')
const port = socket.address().port
await new Promise((resolve) => socket.close(resolve))
const origin = `http://127.0.0.1:${port}`
const output = process.env.UPDATE_PROMPT_UI_OUTPUT ?? '/var/tmp/sillage-update-prompt-ui'
await mkdir(output, { recursive: true })
const vite = spawn(process.execPath, [web + 'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: web, stdio: 'pipe', env: { ...process.env, SILLAGE_PORT: String(port) } })
let diagnostics = ''
for (const stream of [vite.stdout, vite.stderr]) stream.on('data', (chunk) => { diagnostics = (diagnostics + chunk).slice(-6000) })
let browser
const errors = []

const PWA_STUB = `
export function useRegisterSW() {
  return {
    needRefresh: [true, () => {}],
    offlineReady: [false, () => {}],
    updateServiceWorker: async () => { window.__reloadRequested = (window.__reloadRequested ?? 0) + 1 },
  }
}`

async function mount(page, { locale }) {
  await page.goto(origin + '/__update_check')
  await page.evaluate(async ({ locale }) => {
    const refresh = (await import('/@react-refresh')).default
    refresh.injectIntoGlobalHook(window)
    window.$RefreshReg$ = () => {}
    window.$RefreshSig$ = () => (type) => type
    window.__vite_plugin_react_preamble_installed__ = true
    document.documentElement.dataset.theme = 'dark'
    localStorage.setItem('sillage.locale', locale)
    // Whose drafts are kept: without an account, a reload would lose the text being typed.
    localStorage.setItem('sillage.account', 'someone')
    await (await import('/src/lib/i18n/index.ts')).initLocale()
    await import('/src/styles/index.css')
    const React = (await import('/node_modules/.vite/deps/react.js')).default
    const { createRoot } = (await import('/node_modules/.vite/deps/react-dom_client.js')).default
    const routeSource = await (await fetch('/src/routes/SettingsPage.tsx')).text()
    const routerModule = routeSource.match(/from ["']([^"']*react-router-dom[^"']+)["']/)[1]
    const { MemoryRouter } = await import(routerModule)
    const { UpdatePrompt } = await import('/src/components/UpdatePrompt.tsx')
    const { TooltipProvider } = await import('/src/components/ui/Tooltip.tsx')
    createRoot(document.getElementById('check')).render(
      React.createElement(MemoryRouter, null,
        React.createElement(TooltipProvider, null,
          React.createElement('main', { className: 'p-4 text-ink-faint', style: { height: '100dvh' } }, 'Contenu de l’application',
            React.createElement('input', { 'aria-label': 'Un formulaire' })),
          // Where the app puts it (Toaster): the tray of the messages.
          React.createElement('div', { className: 'sg-tray' }, React.createElement(UpdatePrompt)))))
  }, { locale })
}

const setVisibility = (state) => (page) => page.evaluate((state) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange'))
}, state)
const putAway = setVisibility('hidden')
const bringBack = setVisibility('visible')

async function openContext(width, deployed) {
  const context = await browser.newContext({ viewport: { width, height: width < 700 ? 800 : 900 }, hasTouch: width < 700, isMobile: width < 700, serviceWorkers: 'block' })
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/__update_check', (route) => route.fulfill({
    contentType: 'text/html',
    body: '<html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body class="bg-canvas"><div id="check"></div></body></html>',
  }))
  await page.route(/virtual:pwa-register\/react/, (route) => route.fulfill({ contentType: 'text/javascript', body: PWA_STUB }))
  await page.route(/\/version\.json/, (route) => deployed
    ? route.fulfill({ json: { version: deployed, builtAt: new Date().toISOString() } })
    : route.fulfill({ status: 404, json: { error: { code: 'not_found' } } }))
  return { context, page }
}

try {
  let ready = false
  for (let i = 0; i < 150; i++) {
    if (await fetch(origin).then((r) => r.ok).catch(() => false)) { ready = true; break }
    if (vite.exitCode !== null) break
    await delay(100)
  }
  assert.ok(ready, diagnostics)
  browser = await chromium.launch()

  // Wide screen, a release.
  const wide = await openContext(1440, '0.46.0')
  await mount(wide.page, { locale: 'fr' })
  const prompt = wide.page.getByRole('status')
  await prompt.getByText('Sillage a été mis à jour').waitFor()
  await prompt.getByText('v0.46.0', { exact: true }).waitFor()
  await prompt.getByRole('link', { name: 'Nouveautés' }).waitFor()
  await delay(400)
  await wide.page.screenshot({ path: `${output}/update-desktop.png` })
  // A message like the others of a computer: under the bar at the right, its keys 28 high.
  const placed = await prompt.boundingBox()
  assert.ok(placed.y < 100 && placed.x + placed.width > 1400, `In the corner of the messages (${JSON.stringify(placed)})`)
  assert.deepEqual(await prompt.locator('.desk-toast-keys > *').evaluateAll((keys) => keys.map((key) => key.getBoundingClientRect().height)), [28, 28, 28])

  // A hidden tab keeps its page: reloaded, it could not play its sounds before the next click.
  await wide.page.clock.install()
  await putAway(wide.page)
  await wide.page.clock.runFor(10_000)
  assert.equal(await wide.page.evaluate(() => window.__reloadRequested ?? 0), 0)
  await bringBack(wide.page)

  // "Later" folds rather than hides; the pill unfolds again and still reloads.
  await prompt.getByRole('button', { name: 'Plus tard' }).click()
  await prompt.getByRole('button', { name: 'v0.46.0 prête' }).waitFor()
  await wide.page.screenshot({ path: `${output}/update-desktop-folded.png`, clip: { x: 840, y: 0, width: 600, height: 120 } })
  await prompt.getByRole('button', { name: 'Recharger' }).click()
  assert.equal(await wide.page.evaluate(() => window.__reloadRequested), 1)
  await prompt.getByRole('button', { name: 'Rechargement…' }).waitFor()
  await wide.context.close()

  // A phone, a hot-deployed build past its tag: no notes link, the commit stays readable.
  const phone = await openContext(390, 'v0.46.0-4-gabc1234')
  await phone.page.clock.install()
  await mount(phone.page, { locale: 'fr' })
  const phonePrompt = phone.page.getByRole('status')
  const reloads = () => phone.page.evaluate(() => window.__reloadRequested ?? 0)
  await phone.page.clock.runFor(5_000)
  assert.equal(await phonePrompt.count(), 0, 'Nothing covers the page a phone opened')

  // Left for a second, or with a form begun: not the moment.
  await putAway(phone.page)
  await phone.page.clock.runFor(1_000)
  await bringBack(phone.page)
  await phone.page.clock.runFor(10_000)
  const field = phone.page.getByLabel('Un formulaire')
  await field.fill('Un titre')
  await putAway(phone.page)
  await phone.page.clock.runFor(10_000)
  await bringBack(phone.page)
  assert.equal(await reloads(), 0, 'A reload would have lost what was typed')
  await field.fill('')
  await putAway(phone.page)
  await phone.page.clock.runFor(5_000)
  assert.equal(await reloads(), 1, 'Put away with nothing at stake, the app takes the new version')
  await phone.context.close()

  // Never put away: it asks after a while, folded, and unfolds within the screen.
  const busy = await openContext(390, 'v0.46.0-4-gabc1234')
  await busy.page.clock.install()
  await mount(busy.page, { locale: 'fr' })
  const busyPrompt = busy.page.getByRole('status')
  await busy.page.clock.runFor(16 * 60_000)
  await busyPrompt.getByRole('button', { name: 'v0.46.0 prête' }).click()
  await busyPrompt.getByText('+4 · abc1234').waitFor()
  assert.equal(await busyPrompt.getByRole('link', { name: 'Nouveautés' }).count(), 0)
  await delay(400)
  await busy.page.screenshot({ path: `${output}/update-phone.png` })
  const box = await busyPrompt.boundingBox()
  assert.ok(box.x >= 0 && box.x + box.width <= 390, `The prompt fits a phone (${JSON.stringify(box)})`)
  await busy.context.close()

  // An older build without version.json: the prompt still explains, naming no version.
  const old = await openContext(1024, null)
  await mount(old.page, { locale: 'en' })
  const oldPrompt = old.page.getByRole('status')
  await oldPrompt.getByText('Sillage has been updated').waitFor()
  await oldPrompt.getByText('This page is still running the previous version', { exact: false }).waitFor()
  assert.equal(await oldPrompt.getByText(/^v\d/).count(), 0)
  await old.context.close()

  assert.deepEqual(errors, [])
  console.log(`update prompt UI check passed; screenshots in ${output}`)
} finally {
  await browser?.close()
  vite.kill()
}
