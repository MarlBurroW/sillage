#!/usr/bin/env node
/**
 * Captures for the slides of the window shown after an update (apps/web/src/lib/whats-new-highlights.ts),
 * in both themes and both languages: `apps/web/public/whats-new/<version>/<id>-<theme>-<lang>.webp`.
 * Real screens only: a disposable instance with the demo seed, and the extension's built popup
 * rendered outside Chrome as its own check does. No agent runs. Build apps/web first.
 *
 *   node scripts/whats-new-shots.mjs
 *
 * A new highlight gets its scene in SCENES; each returns a PNG the script frames and encodes.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import { createServer } from 'node:net'
import { extname, join, normalize } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { popupChromeStub } from './extension-popup-stub.mjs'

const VERSION = '0.52.0'
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webRoot = join(root, 'apps/web/dist')
const extensionDist = join(root, 'apps/browser-extension/dist')
const out = join(root, 'apps/web/public/whats-new', VERSION)
// Twice the width a slide shows its capture at on a large screen: sharp on dense displays.
const MAX_WIDTH = 1200
const QUALITY = 0.86
const THEMES = ['light', 'dark']
const LANGUAGES = ['en', 'fr']
const data = await mkdtemp('/var/tmp/sillage-whats-new-shots-')
const children = []

// Words the scenes show besides the interface's own: the demo seed's sessions are in English.
const COPY = {
  en: { page: 'Invoices 2026', pageText: 'Demo customer area. ', session: 'Quarterly invoice summary', tabs: ['Invoices 2026 — Customer area', 'Pull request #182 · sillage'], review: 'Review the tour PR', topics: ['Migration', 'On-call'] },
  fr: { page: 'Factures 2026', pageText: 'Espace client de démonstration. ', session: 'Relevé des factures du trimestre', tabs: ['Factures 2026 — Espace client', 'Pull request #182 · sillage'], review: 'Revue de la PR du tour', topics: ['Migration', 'Astreinte'] },
}

async function freePort() {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  return port
}
function run(args, env) {
  const child = spawn(process.execPath, args, { cwd: serverDir, env, stdio: 'pipe' })
  child.diagnostics = ''
  children.push(child)
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { child.diagnostics = (child.diagnostics + chunk).slice(-8000) })
  return child
}
async function ready(origin, child) {
  for (let i = 0; i < 300; i++) {
    if (child.exitCode !== null) throw Error(child.diagnostics)
    if (await fetch(`${origin}/api/health`).then((r) => r.ok).catch(() => false)) return
    await delay(100)
  }
  throw Error(child.diagnostics)
}

/** The extension's files, served over HTTP so its popup and page scripts load as modules. */
async function serveExtension() {
  execFileSync(process.execPath, [join(root, 'apps/browser-extension/scripts/build.mjs')], { stdio: 'inherit' })
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2' }
  const server = createHttpServer(async (request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url, 'http://x').pathname)).replace(/^([/\\])+/, '')
    try {
      response.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' }).end(await readFile(join(extensionDist, path)))
    } catch {
      response.writeHead(404).end()
    }
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { server, base: `http://127.0.0.1:${server.address().port}` }
}

/** The disposable instance, with two topics holding sessions and a card. */
async function startSillage() {
  const config = join(data, 'config.toml')
  await writeFile(config, '[agents.claude]\nenabled = false\n[agents.codex]\nenabled = false\n[agents.opencode]\nenabled = false\n[agents.grok]\nenabled = false\n')
  const port = await freePort()
  const env = { ...process.env, NODE_ENV: 'development', TMPDIR: '/var/tmp', SILLAGE_PORT: String(port), SILLAGE_HOST: '127.0.0.1', SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: join(data, 'server'), SILLAGE_WEB_ROOT: webRoot, GIT_AUTHOR_NAME: 'Demo', GIT_AUTHOR_EMAIL: 'demo@example.test', GIT_COMMITTER_NAME: 'Demo', GIT_COMMITTER_EMAIL: 'demo@example.test' }
  delete env.SILLAGE_PROFILE
  delete env.SILLAGE_HANDSHAKE_FD
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], env)
  assert.equal((await once(seed, 'exit'))[0], 0, seed.diagnostics)
  const server = run(['--import', 'tsx', 'src/main.ts'], env)
  const origin = `http://127.0.0.1:${port}`
  await ready(origin, server)
  return origin
}

const SCENES = {
  /** An agent's tab with Sillage's frame and pill, the popup open over it as from the toolbar. */
  async 'browser-extension'({ browser, theme, lang, extension }) {
    const copy = COPY[lang]
    const messages = JSON.parse(await readFile(join(extensionDist, `_locales/${lang}/messages.json`), 'utf8'))
    const page = await browser.newPage({ viewport: { width: 900, height: 520 }, deviceScaleFactor: 2, colorScheme: theme })
    await page.addInitScript(() => { window.chrome = { runtime: { sendMessage: async () => {} } } })
    await page.goto(`${extension.base}/popup.html`)
    await page.evaluate(async ({ theme, copy, takeBack }) => {
      document.head.innerHTML = ''
      document.body.innerHTML = `<main style="font:16px/1.6 Georgia,serif;max-width:640px;margin:48px auto;color:${theme === 'dark' ? '#ddd' : '#222'}"><h1>${copy.page}</h1><p>${copy.pageText.repeat(30)}</p></main>`
      document.documentElement.style.cssText = `width:auto;background:${theme === 'dark' ? '#202124' : '#ffffff'}`
      document.body.style.cssText = 'width:auto;margin:0'
      const { overlayInPage } = await import('/page.js')
      const { oklchHex } = await import('/color.js')
      overlayInPage(true, copy.session, takeBack, { from: oklchHex(0.66, 0.18, 318), to: oklchHex(0.66, 0.18, 358), ground: oklchHex(0.2, 0.02, 318) })
    }, { theme, copy, takeBack: messages.takeBack.message })
    await page.waitForTimeout(1500)
    const tab = await page.screenshot()
    await page.close()

    const favicon = (hue, letter) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="3" fill="hsl(${hue} 70% 45%)"/><text x="8" y="12" font-size="10" font-family="sans-serif" fill="#fff" text-anchor="middle">${letter}</text></svg>`)}`
    const link = { instance: 'https://sillage.example.com', deviceId: 'device', secret: 'secret' }
    const tabs = { 11: { title: copy.tabs[0], url: 'https://billing.example.com/invoices', favIconUrl: favicon(210, 'C') }, 12: { title: copy.tabs[1], url: 'https://github.com/MarlBurroW/sillage/pull/182', favIconUrl: favicon(0, 'G') } }
    const held = [
      { tabId: 11, windowId: 1, owner: { conversationId: 'c1', title: copy.session, agent: 'claude' }, openedByAgent: true, mode: 'page', groupId: 3, previousGroupId: null },
      { tabId: 12, windowId: 1, owner: { conversationId: 'c2', title: copy.review, agent: 'codex' }, openedByAgent: false, mode: 'page', groupId: 4, previousGroupId: null },
    ]
    const state = { local: { link, enabled: true, label: 'MacBook Pro' }, session: { status: 'connected', userScripts: true, held }, userScripts: true }
    const popup = await browser.newPage({ viewport: { width: 320, height: 640 }, deviceScaleFactor: 2, colorScheme: theme })
    await popup.addInitScript(popupChromeStub, { state, messages, tabs })
    // Chrome styles extension pages' body with its own font: the popup must win over it, as in Chrome.
    await popup.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
      const chromeDefaults = document.createElement('style')
      chromeDefaults.textContent = 'body { font-family: "Noto Sans", Arial, sans-serif; font-size: 75%; }'
      document.head.prepend(chromeDefaults)
    }))
    await popup.goto(`${extension.base}/popup.html`)
    await popup.waitForFunction(() => document.querySelector('#tab-list li'))
    await popup.waitForTimeout(400)
    const height = await popup.evaluate(() => Math.ceil(document.body.getBoundingClientRect().height))
    const menu = await popup.screenshot({ clip: { x: 0, y: 0, width: 320, height } })
    await popup.close()

    // The popup drops from the toolbar, over the right of the page, as Chrome shows it.
    return compose(browser, theme, { width: 900, height: 520 }, `
      <img src="data:image/png;base64,${tab.toString('base64')}" style="position:absolute;inset:0;width:900px;height:520px">
      <img src="data:image/png;base64,${menu.toString('base64')}" style="position:absolute;top:10px;right:14px;width:320px;border-radius:10px;border:1px solid ${theme === 'dark' ? '#3c3c44' : '#d6d6dc'};box-shadow:0 12px 36px rgb(0 0 0 / ${theme === 'dark' ? 0.55 : 0.22})">`)
  },

  /** The session list sorted under two topics, beside the board filtered on one of them. */
  async topics({ browser, theme, lang, origin }) {
    const copy = COPY[lang]
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2, colorScheme: theme, locale: lang === 'fr' ? 'fr-FR' : 'en-GB', serviceWorkers: 'block' })
    await context.addInitScript(({ lang, theme }) => {
      localStorage.setItem('sillage.locale', lang)
      localStorage.setItem('sillage.theme', theme)
    }, { lang, theme })
    assert.ok((await context.request.post(`${origin}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())
    const api = async (method, url, body) => {
      const response = await context.request.fetch(`${origin}${url}`, { method, ...(body ? { data: body } : {}) })
      assert.ok(response.ok(), `${method} ${url}: ${response.status()} ${await response.text()}`)
      return response.status() === 204 ? null : response.json()
    }
    const settings = await api('GET', '/api/me/settings')
    // The account's theme wins over the browser's: set it there, keeping the rest of its look.
    const appearance = { ...(settings.appearance ?? { syntax: null, values: {} }), theme }
    await api('PATCH', '/api/me/settings', { appearance, onboarding: { ...settings.onboarding, pending: false, interfaceTourPending: false }, whatsNew: { lastSeenVersion: VERSION, showAfterUpdate: false }, collapsedTopics: [] })
    const project = (await api('GET', '/api/projects')).find((entry) => entry.name === 'Nimbus')
    // Each language starts from no topics, named in that language.
    for (const topic of await api('GET', `/api/projects/${project.id}/topics`)) await api('DELETE', `/api/topics/${topic.id}`)
    const sessions = (await api('GET', `/api/projects/${project.id}/conversations`)).filter((session) => !session.archivedAt && !session.scheduleId)
    const migration = await api('POST', `/api/projects/${project.id}/topics`, { name: copy.topics[0] })
    const oncall = await api('POST', `/api/projects/${project.id}/topics`, { name: copy.topics[1] })
    for (const session of sessions.slice(0, 2)) await api('PUT', `/api/conversations/${session.id}/topic`, { topicId: migration.id })
    await api('PUT', `/api/conversations/${sessions[2].id}/topic`, { topicId: oncall.id })
    const [card] = await api('GET', `/api/projects/${project.id}/cards`)
    await api('PATCH', `/api/cards/${card.id}`, { topicId: oncall.id })

    const page = await context.newPage()
    await page.goto(`${origin}/p/${project.id}/board?topic=${oncall.id}`)
    await page.locator('.nav-topic-toggle').first().waitFor()
    await page.locator('[data-card-tile]').first().waitFor()
    await page.waitForTimeout(800)
    const shot = await page.screenshot({ clip: { x: 52, y: 0, width: 808, height: 620 } })
    await context.close()
    return compose(browser, theme, { width: 808, height: 620 }, `<img src="data:image/png;base64,${shot.toString('base64')}" style="width:808px;height:620px">`)
  },
}

/** Lays out a scene at twice its size and encodes it as WebP, at most MAX_WIDTH wide. */
async function compose(browser, theme, size, html) {
  const page = await browser.newPage({ viewport: size, deviceScaleFactor: 2, colorScheme: theme })
  await page.setContent(`<body style="margin:0;position:relative;width:${size.width}px;height:${size.height}px;overflow:hidden">${html}</body>`)
  await page.waitForFunction(() => [...document.images].every((image) => image.complete))
  const png = await page.screenshot()
  const webp = await page.evaluate(async ({ base64, maxWidth, quality }) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob())
    const scale = Math.min(1, maxWidth / bitmap.width)
    const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality })
    return [...new Uint8Array(await blob.arrayBuffer())]
  }, { base64: png.toString('base64'), maxWidth: MAX_WIDTH, quality: QUALITY })
  await page.close()
  return Buffer.from(webp)
}

assert.ok(existsSync(join(webRoot, 'index.html')), 'Build apps/web first')
let browser
let extension
try {
  extension = await serveExtension()
  const origin = await startSillage()
  browser = await chromium.launch()
  await mkdir(out, { recursive: true })
  for (const lang of LANGUAGES) {
    for (const theme of THEMES) {
      for (const [id, scene] of Object.entries(SCENES)) {
        const file = join(out, `${id}-${theme}-${lang}.webp`)
        await writeFile(file, await scene({ browser, theme, lang, origin, extension }))
        console.log(file)
      }
    }
  }
} finally {
  await browser?.close()
  extension?.server.close()
  for (const child of children) if (child.exitCode === null) child.kill('SIGTERM')
  await rm(data, { recursive: true, force: true })
}
