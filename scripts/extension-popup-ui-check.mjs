import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

// The extension's popup in each state it can show, light and dark, rendered from the built files
// with a stand-in for the `chrome` API: linked and available with tabs in use, switched off while a
// session asks for the browser, “Allow User Scripts” off, unlinked, refused, Sillage unreachable,
// a newer extension available, one too old for the instance, and an account whose own theme
// overrides the system's. Captures go to SILLAGE_CHECK_SHOTS for review; the asserts catch overflow and
// rows that do not match the state.
const root = fileURLToPath(new URL('../', import.meta.url))
const dist = join(root, 'apps/browser-extension/dist')
const shots = process.env.SILLAGE_CHECK_SHOTS ?? '/var/tmp/sillage-extension-popup-check'
const lang = process.env.SILLAGE_CHECK_LANG ?? 'fr'
const { chromium } = createRequire(join(root, 'package.json'))('playwright')

const favicon = (hue, letter) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="3" fill="hsl(${hue} 70% 45%)"/><text x="8" y="12" font-size="10" font-family="sans-serif" fill="#fff" text-anchor="middle">${letter}</text></svg>`)}`
const link = { instance: 'https://sillage.marlburrow.dev', deviceId: 'device', secret: 'secret' }
const tabs = {
  11: { title: 'Factures 2026 — Espace client', url: 'https://compta.example.fr/factures', favIconUrl: favicon(210, 'C') },
  12: { title: 'Pull request #182 · sillage', url: 'https://github.com/MarlBurroW/sillage/pull/182', favIconUrl: favicon(0, 'G') },
}
const held = [
  { tabId: 11, windowId: 1, owner: { conversationId: 'c1', title: 'Relevé des factures du trimestre', agent: 'claude' }, openedByAgent: true, mode: 'page', groupId: 3, previousGroupId: null },
  { tabId: 12, windowId: 1, owner: { conversationId: 'c2', title: 'Revue de la PR du tour', agent: 'codex' }, openedByAgent: false, mode: 'page', groupId: 4, previousGroupId: null },
]
const STATES = {
  working: { local: { link, enabled: true, label: 'MacBook Pro' }, session: { status: 'connected', userScripts: true, held }, userScripts: true },
  off: { local: { link, enabled: false, label: 'PC fixe' }, session: { status: 'connected', userScripts: true, rings: [{ conversationId: 'c3', title: 'Comparer les offres de mutuelle', agent: 'claude' }] }, userScripts: true },
  scripts: { local: { link, enabled: true, label: 'MacBook Pro' }, session: { status: 'connected', userScripts: false }, userScripts: false },
  unlinked: { local: {}, session: {}, userScripts: true },
  refused: { local: { link, enabled: false, label: 'Ancien poste' }, session: { status: 'refused', userScripts: true }, userScripts: true },
  offline: { local: { link, enabled: true, label: 'MacBook Pro' }, session: { status: 'offline', userScripts: true }, userScripts: true },
  // Sillage hands out a newer extension: a notice offers the download.
  update: { local: { link, enabled: true, label: 'MacBook Pro' }, session: { status: 'connected', userScripts: true, latest: '9.0.0' }, userScripts: true },
  // This Sillage refuses the extension's protocol: only a new download helps.
  outdated: { local: { link, enabled: true, label: 'MacBook Pro' }, session: { status: 'outdated', userScripts: true }, userScripts: true },
  // An account that chose a dark theme in blue with more colour: it wins over the system's light.
  themed: { local: { link, enabled: true, label: 'MacBook Pro', theme: { mode: 'dark', hue: 230, tint: 0.8 } }, session: { status: 'connected', userScripts: true, held }, userScripts: true },
}

/** Just enough of `chrome` for the popup: storage, i18n with placeholders, tabs, runtime. */
function stub({ state, messages, tabs }) {
  const listeners = []
  const pick = (area, keys) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((key) => key in area).map((key) => [key, area[key]]))
  const area = (name) => ({
    get: async (keys) => pick(state[name], keys),
    set: async (values) => { Object.assign(state[name], values); for (const listener of listeners) listener({}, name) },
  })
  window.__sent = []
  window.chrome = {
    i18n: {
      getMessage(key, subs = []) {
        const entry = messages[key]
        if (!entry) return ''
        let text = entry.message
        for (const [name, { content }] of Object.entries(entry.placeholders ?? {})) text = text.replace(new RegExp(`\\$${name}\\$`, 'gi'), content)
        return text.replace(/\$(\d)/g, (_, index) => subs[Number(index) - 1] ?? '')
      },
    },
    storage: { local: area('local'), session: area('session'), onChanged: { addListener: (listener) => listeners.push(listener) } },
    tabs: { get: async (id) => tabs[id] ?? Promise.reject(new Error('gone')), create: async () => ({}) },
    runtime: { id: 'ceikhhddhfbfekbdpckfjbckjmpennff', sendMessage: async (message) => { window.__sent.push(message) }, getURL: (path) => path, getManifest: () => ({ version: '0.4.0' }) },
    ...(state.userScripts ? { userScripts: {} } : {}),
  }
}

execFileSync(process.execPath, [join(root, 'apps/browser-extension/scripts/build.mjs')], { stdio: 'inherit' })
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2' }
const server = createServer(async (request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url, 'http://x').pathname)).replace(/^([/\\])+/, '')
  try {
    const body = await readFile(join(dist, path))
    response.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(body)
  } catch {
    response.writeHead(404).end()
  }
}).listen(0, '127.0.0.1')
await once(server, 'listening')
const base = `http://127.0.0.1:${server.address().port}`
const messages = JSON.parse(await readFile(join(dist, `_locales/${lang}/messages.json`), 'utf8'))
await mkdir(shots, { recursive: true })
const browser = await chromium.launch()
try {
  for (const scheme of ['light', 'dark']) {
    for (const [name, state] of Object.entries(STATES)) {
      const page = await browser.newPage({ viewport: { width: 320, height: 640 }, deviceScaleFactor: 2, colorScheme: scheme })
      const errors = []
      page.on('pageerror', (err) => errors.push(err.message))
      await page.addInitScript(stub, { state: structuredClone(state), messages, tabs })
      // Chrome styles extension pages' body with its own font: the popup must win over it.
      await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
        const chromeDefaults = document.createElement('style')
        chromeDefaults.textContent = 'body { font-family: "Noto Sans", Arial, sans-serif; font-size: 75%; }'
        document.head.prepend(chromeDefaults)
      }))
      await page.goto(`${base}/popup.html`)
      await page.waitForFunction(() => document.querySelector('#name')?.textContent)
      await page.waitForTimeout(300)
      assert.deepEqual(errors, [], `${name}: ${errors.join(', ')}`)
      assert.ok(await page.evaluate(() => getComputedStyle(document.getElementById('name')).fontFamily.startsWith('Archivo')), `${name}: Archivo, not Chrome's default font`)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 320), `${name}: overflows sideways`)
      const height = await page.evaluate(() => Math.ceil(document.body.getBoundingClientRect().height))
      await page.screenshot({ path: join(shots, `${scheme}-${name}.png`), clip: { x: 0, y: 0, width: 320, height } })
      const linked = Boolean(state.local.link) && !['refused', 'outdated'].includes(state.session.status)
      assert.equal(await page.locator('#update').isVisible(), name === 'update', `${name}: update notice only when Sillage offers newer`)
      assert.equal(await page.locator('#away-update').isVisible(), name === 'outdated', `${name}: update button when the protocol is refused`)
      assert.equal(await page.locator('#linked').isVisible(), linked, `${name}: switch shown only when linked`)
      assert.equal(await page.locator('#scripts').isVisible(), linked && !state.userScripts, `${name}: user scripts notice`)
      assert.equal(await page.locator('#tab-list li').count(), linked ? (state.session.held ?? []).length : 0, `${name}: one row per held tab`)
      if (name === 'themed') {
        // The account's dark blue, whatever the system says.
        assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--hue').trim()), '230')
        const lightness = await page.evaluate(() => {
          const [r, g, b] = getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g).map(Number)
          return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
        })
        assert.ok(lightness < 0.25, `themed: dark background expected, got ${lightness}`)
      }
      if (name === 'off') {
        // Turning the switch on lights the panel and plays the wake on the mark.
        await page.locator('#switch').click()
        await page.waitForFunction(() => document.querySelector('#switch')?.getAttribute('aria-checked') === 'true')
        assert.ok(await page.locator('#mark.echo[data-on]').count(), 'the mark echoes when the switch turns on')
        assert.ok(await page.locator('#panel[data-on]').count())
      }
      await page.close()
    }
  }
  // The frame and pill an agent's tab shows, over a light and a dark page.
  for (const scheme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width: 900, height: 520 }, deviceScaleFactor: 2, colorScheme: scheme })
    await page.addInitScript(() => { window.chrome = { runtime: { sendMessage: async () => {} } } })
    await page.goto(`${base}/popup.html`)
    await page.evaluate(async ({ scheme, session, takeBack }) => {
      document.head.innerHTML = ''
      document.body.innerHTML = `<main style="font:16px/1.6 Georgia,serif;max-width:640px;margin:48px auto;color:${scheme === 'dark' ? '#ddd' : '#222'}"><h1>Factures 2026</h1><p>${'Espace client de démonstration. '.repeat(30)}</p></main>`
      document.documentElement.style.cssText = `width:auto;background:${scheme === 'dark' ? '#202124' : '#ffffff'}`
      document.body.style.cssText = 'width:auto;margin:0'
      const { overlayInPage } = await import('/page.js')
      const { oklchHex } = await import('/color.js')
      // The colours the extension's worker computes for Sillage's default hue.
      overlayInPage(true, session, takeBack, { from: oklchHex(0.66, 0.18, 318), to: oklchHex(0.66, 0.18, 358), ground: oklchHex(0.2, 0.02, 318) })
    }, { scheme, session: 'Relevé des factures du trimestre', takeBack: messages.takeBack.message })
    await page.waitForTimeout(1500)
    await page.screenshot({ path: join(shots, `overlay-${scheme}.png`) })
    await page.close()
  }
  // The toolbar icons on light and dark toolbars, with their badges.
  const icons = await browser.newPage({ viewport: { width: 360, height: 120 }, deviceScaleFactor: 2 })
  await icons.goto(`${base}/popup.html`)
  await icons.evaluate(() => {
    document.head.innerHTML = ''
    document.documentElement.style.cssText = 'width:auto'
    const cell = (bg, icon, badge, badgeBg, badgeInk) => `<div style="background:${bg};padding:14px 18px;display:flex;align-items:center;justify-content:center;position:relative">
      <img src="/icons/${icon}-32.png" width="16" height="16"><span style="position:absolute;left:34px;top:8px;font:700 9px/12px sans-serif;padding:0 3px;border-radius:3px;background:${badgeBg};color:${badgeInk};${badge ? '' : 'display:none'}">${badge}</span></div>`
    document.body.style.cssText = 'margin:0;width:auto;display:grid;grid-template-columns:repeat(3,120px)'
    document.body.innerHTML = ['#f1f3f4', '#35363a'].map((bg) => cell(bg, 'on', '', '', '') + cell(bg, 'on', '2', '#a341be', '#fff') + cell(bg, 'off', '!', '#cf7b00', '#1a131c')).join('')
  })
  await icons.waitForTimeout(300)
  await icons.screenshot({ path: join(shots, 'icons.png') })
  await icons.close()
  console.log(`ok — captures in ${shots}`)
} finally {
  await browser.close()
  server.close()
}
