import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { popupChromeStub } from './extension-popup-stub.mjs'

// The extension's popup in each state it can show, light and dark, rendered from the built files
// with a stand-in for the `chrome` API: linked and available with tabs in use, switched off while a
// session asks for the browser, unlinked, unlinked with a Sillage open in another tab, refused,
// Sillage unreachable, an extension too old for the instance, an instance too old for it, and an
// account whose own theme overrides the system's. Captures go to SILLAGE_CHECK_SHOTS for review; the asserts catch overflow and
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
const home = { ...link, instance: 'https://maison.example.fr', deviceId: 'home' }
const STATES = {
  multiple: {
    openTabs: [link.instance, home.instance, 'https://work.example.fr'].map((url, id) => ({ id, url, title: 'Sillage' })),
    instances: Object.fromEntries([link.instance, home.instance, 'https://work.example.fr'].map((url) => [url, { profile: 'server', capabilities: {} }])),
    local: { profiles: [{ link, label: 'MacBook Pro', enabled: true }, { link: home, label: 'Portable', enabled: false }] },
    session: {
      ['live:' + link.instance]: { deviceId: link.deviceId, status: 'connected', held: held.slice(0, 1), rings: [] },
      ['live:' + home.instance]: { deviceId: home.deviceId, status: 'connected', held: [], rings: [held[1].owner] },
    },
  },
  working: { local: { link, enabled: true, label: 'MacBook Pro' }, session: { status: 'connected', held } },
  off: { local: { link, enabled: false, label: 'PC fixe' }, session: { status: 'connected', rings: [{ conversationId: 'c3', title: 'Comparer les offres de mutuelle', agent: 'claude' }] } },
  unlinked: { local: {}, session: {} },
  // Sillage open in a tab: one click opens its “Link a browser” window. A Desktop app's Sillage and
  // a page merely titled like it are not offered.
  found: {
    local: {},
    session: {},
    openTabs: [
      { id: 21, title: 'Ton navigateur · Sillage', url: 'https://sillage.marlburrow.dev/settings/navigateur' },
      { id: 22, title: 'Sillage', url: 'http://127.0.0.1:41000/' },
      { id: 23, title: 'Notes on Sillage', url: 'https://blog.example.fr/notes' },
      { id: 24, title: 'MarlBurroW/sillage', url: 'https://github.com/MarlBurroW/sillage' },
    ],
    instances: {
      'https://sillage.marlburrow.dev': { profile: 'server', capabilities: { passwordAuth: true } },
      'http://127.0.0.1:41000': { profile: 'desktop', capabilities: { passwordAuth: false } },
    },
  },
  refused: { local: { link, enabled: false, label: 'Ancien poste' }, session: { status: 'refused' } },
  offline: { local: { link, enabled: true, label: 'MacBook Pro' }, session: { status: 'offline' } },
  // This Sillage refuses the extension's protocol: the Chrome Web Store update fixes it.
  outdated: { local: { link, enabled: true, label: 'MacBook Pro' }, session: { status: 'outdated' } },
  // The extension updated itself past this Sillage: the instance needs updating, not the extension.
  sillageOutdated: { local: { link, enabled: true, label: 'MacBook Pro' }, session: { status: 'sillageOutdated' } },
  // An account that chose a dark theme in blue with more colour: it wins over the system's light.
  themed: { local: { link, enabled: true, label: 'MacBook Pro', theme: { mode: 'dark', hue: 230, tint: 0.8 } }, session: { status: 'connected', held } },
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
      await page.addInitScript(popupChromeStub, { state: structuredClone({ local: state.local, session: state.session }), messages, tabs, openTabs: state.openTabs ?? [], instances: state.instances ?? {} })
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
      if (name === 'multiple') {
        const switches = page.locator('#instances .toggle')
        const checked = () => switches.evaluateAll((buttons) => buttons.map((b) => b.getAttribute('aria-checked')))
        assert.deepEqual(await checked(), ['true', 'false'])
        assert.deepEqual(await page.locator('#instances .status').allTextContents(), [messages.accessOn.message, messages.accessOff.message])
        assert.match(await page.locator('#rings').innerText(), /maison.example.fr/)
        assert.match(await page.locator('#tab-list').innerText(), /sillage.marlburrow.dev/)
        await switches.last().click()
        await page.locator('#instances .toggle[aria-checked=true]').nth(1).waitFor()
        assert.deepEqual(await checked(), ['true', 'true'])
        await page.locator('#stop').click()
        await page.waitForFunction(() => document.getElementById('stop').disabled)
        assert.deepEqual(await checked(), ['false', 'false'])
        await page.locator('#add').click()
        await page.locator('#found').waitFor()
        assert.deepEqual(await page.locator('#found-list button').allTextContents(), [messages.foundLink.message.replace('$HOST$', 'work.example.fr')])
        await page.locator('#address').fill('new.example.fr')
        await page.evaluate(() => chrome.storage.local.set({ lastInstance: 'https://unrelated.example' }))
        assert.equal(await page.locator('#address').inputValue(), 'new.example.fr')
        await page.locator('#back').click()
        await page.locator('.details').last().click()
        await page.locator('#forget').click()
        assert.equal(await page.locator('#forget-address').innerText(), home.instance)
        await page.keyboard.press('Escape')
        await page.locator('#forget').click()
        await page.locator('[value=forget]').click()
        await page.waitForFunction(() => document.getElementById('name').textContent === 'MacBook Pro')
        assert.equal(await page.locator('#instance').innerText(), new URL(link.instance).host)
        await page.evaluate((lastInstance) => chrome.storage.local.set({ lastInstance }), link.instance)
        await page.locator('#forget').click()
        await page.locator('[value=forget]').click()
        await page.locator('#find').waitFor()
        assert.equal(await page.locator('#address').inputValue(), '', 'forgetting the last address clears the suggestion')
        assert.deepEqual(errors, [])
        await page.close()
        continue
      }
      const linked = Boolean(state.local.link) && !['refused', 'outdated', 'sillageOutdated'].includes(state.session.status)
      assert.equal(await page.locator('#linked').isVisible(), linked, `${name}: switch shown only when linked`)
      if (name === 'sillageOutdated') assert.equal(await page.locator('#away-title').textContent(), messages.sillageOutdatedTitle.message)
      // Not linked, or no longer: a Sillage open in a tab, or its address, opens its link dialog.
      assert.equal(await page.locator('#find').isVisible(), ['unlinked', 'found', 'refused'].includes(name), `${name}: address form`)
      assert.equal(await page.locator('#found').isVisible(), name === 'found', `${name}: open Sillage offered only when one is`)
      if (name === 'found') {
        const offered = await page.locator('#found-list button').allTextContents()
        assert.deepEqual(offered, [messages.foundLink.message.replace('$HOST$', 'sillage.marlburrow.dev')], 'found: the server instance alone')
        if (scheme === 'light') {
          await page.locator('#found-list button').click()
          await page.waitForFunction(() => window.__created?.length === 1)
          assert.equal(await page.evaluate(() => window.__created[0]), 'https://sillage.marlburrow.dev/settings/navigateur?link=1')
        }
      }
      if (name === 'refused') assert.equal(await page.locator('#address').inputValue(), link.instance, 'refused: the previous address is offered')
      if (name === 'unlinked' && scheme === 'light') {
        await page.locator('#address').fill('sillage.exemple.fr')
        await page.locator('#find button').click()
        await page.waitForFunction(() => window.__created?.length === 1)
        assert.equal(await page.evaluate(() => window.__created[0]), 'https://sillage.exemple.fr/settings/navigateur?link=1')
        await page.locator('#address').fill('ftp://nope')
        await page.locator('#find button').click()
        assert.ok(await page.locator('#address-error').isVisible(), 'unlinked: a non-web address is refused')
      }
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
