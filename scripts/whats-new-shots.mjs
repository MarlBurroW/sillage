#!/usr/bin/env node
/**
 * Captures for the slides of the window shown after an update (apps/web/src/lib/whats-new-highlights.ts),
 * in both themes and both languages: `apps/web/public/whats-new/<version>/<id>-<theme>-<lang>.webp`.
 * Real screens only: a disposable instance with the demo seed, and a fake Claude CLI written below
 * that answers from a script, so no model runs and nothing is billed. Build apps/web first.
 *
 *   node scripts/whats-new-shots.mjs [scene-id …]
 *
 * A new highlight gets its scene in SCENES; each returns a PNG the script frames and encodes. Name
 * scenes to capture only those.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { translator } from './checks/harness.mjs'
import { pinRailEntries } from './checks/toolbar.mjs'

const VERSION = '0.62.0'
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webRoot = join(root, 'apps/web/dist')
const out = join(root, 'apps/web/public/whats-new', VERSION)
const Database = createRequire(join(serverDir, 'package.json'))('better-sqlite3')
// Twice the width a slide shows its capture at on a large screen: sharp on dense displays.
const MAX_WIDTH = 1200
const QUALITY = 0.86
const THEMES = ['light', 'dark']
const LANGUAGES = ['en', 'fr']
const data = await mkdtemp('/var/tmp/sillage-whats-new-shots-')
const script = join(data, 'fake-claude.json')
const children = []

// Words the scenes show besides the interface's own: the demo seed's sessions are in English.
const COPY = {
  en: {
    welcomeReply: 'Nice to meet you! I’ll set Sillage up with you in a few steps, starting with a quick look around.',
    welcomeCaption: 'Everything in Sillage is one search away from here: Ctrl+K.',
    personal: { name: 'Morning digest', prompt: 'Summarize what my sessions did overnight and what waits for me today.' },
    project: { name: 'Dependency report', prompt: 'List the dependencies that need an update, with their changelogs.' },
    question: 'Where are you at?',
    answer: 'The offline fallback is in place and all 6 forecast tests pass. I’m now adding the same “cached · 12 min ago” badge to the city list rows.',
  },
  fr: {
    welcomeReply: 'Ravi de te rencontrer ! Je vais régler Sillage avec toi en quelques étapes, en commençant par un petit tour des lieux.',
    welcomeCaption: 'Tout Sillage se retrouve d’ici : Ctrl+K.',
    personal: { name: 'Résumé du matin', prompt: 'Résume ce que mes sessions ont fait cette nuit et ce qui m’attend aujourd’hui.' },
    project: { name: 'Rapport de dépendances', prompt: 'Liste les dépendances à mettre à jour, avec leurs notes de version.' },
    question: 'Tu en es où ?',
    answer: 'Le repli hors ligne est en place et les 6 tests des prévisions passent. J’ajoute maintenant le même badge « cached · 12 min ago » aux lignes de la liste des villes.',
  },
}

/**
 * Speaks the SDK's stream-json well enough for the scenes: each turn answers with the reply the scene
 * wrote in `script`, and a side question with its scripted answer.
 */
const FAKE_CLAUDE = `#!${process.execPath}
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.353 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'api-key' })); process.exit(0) }
const scripted = () => JSON.parse(readFileSync(${JSON.stringify(script)}, 'utf8'))
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n')
const session = 'whats-new-fixture'
const usage = { input_tokens: 1, output_tokens: 4, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
let turn = 0
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line)
  if (message.type === 'control_request') {
    const { subtype } = message.request
    // Like 2.1.327+: what initialize carries is confirmed, or the SDK ends the session.
    const extra = subtype === 'initialize' ? { settings_applied: true, mcp_servers_applied: true }
      : subtype === 'get_context_usage' ? { totalTokens: 38400, maxTokens: 200000, percentage: 19 }
      : subtype === 'side_question' ? { response: scripted().answers?.[message.request.question] ?? '', synthetic: false } : {}
    send({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id,
      response: { commands: [], models: [], agents: [], mcpServers: [], added: [], removed: [], errors: {}, ...extra } } })
  } else if (message.type === 'user') {
    turn += 1
    const text = scripted().reply ?? ''
    send({ type: 'system', subtype: 'init', uuid: 'init-' + turn, session_id: session, permissionMode: 'default', cwd: process.cwd(), tools: [], model: 'claude-fixture', mcp_servers: [], slash_commands: [] })
    send({ type: 'assistant', parent_tool_use_id: null, session_id: session, uuid: 'a-' + turn,
      message: { id: 'msg-' + turn, model: 'claude-fixture', role: 'assistant', content: [{ type: 'text', text }], usage } })
    send({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: session, uuid: 'r-' + turn, total_cost_usd: 0, num_turns: 1, duration_ms: 1, usage })
  }
}
`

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
async function until(label, check) {
  for (let i = 0; i < 150; i++) {
    const value = await check()
    if (value) return value
    await delay(100)
  }
  throw Error(`Timed out waiting for ${label}`)
}

/** The disposable instance: the demo seed, and Claude as the fake CLI above. */
async function startSillage() {
  const fake = join(data, 'claude')
  await writeFile(fake, FAKE_CLAUDE)
  await chmod(fake, 0o755)
  await writeFile(script, '{}')
  const config = join(data, 'config.toml')
  await writeFile(config, `[agents.claude]\nbinary = ${JSON.stringify(fake)}\n`
    + ['codex', 'opencode', 'grok', 'antigravity', 'copilot'].map((agent) => `[agents.${agent}]\nenabled = false\n`).join(''))
  const home = join(data, 'home')
  await mkdir(home)
  const port = await freePort()
  // A scratch home: nothing the instance does reaches the host's CLI sign-ins or settings.
  const env = { ...process.env, NODE_ENV: 'development', HOME: home, TMPDIR: '/var/tmp', SILLAGE_PORT: String(port), SILLAGE_HOST: '127.0.0.1', SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: join(data, 'server'), SILLAGE_WEB_ROOT: webRoot, GIT_AUTHOR_NAME: 'Demo', GIT_AUTHOR_EMAIL: 'demo@example.test', GIT_COMMITTER_NAME: 'Demo', GIT_COMMITTER_EMAIL: 'demo@example.test' }
  for (const name of ['SILLAGE_PROFILE', 'SILLAGE_HANDSHAKE_FD', 'SILLAGE_INSTALL_DIR', 'SILLAGE_UPDATE_CHANNEL', 'CLAUDE_CONFIG_DIR']) delete env[name]
  const server = run(['--import', 'tsx', 'src/main.ts'], env)
  const origin = `http://127.0.0.1:${port}`
  await ready(origin, server)
  // After the start, as the checks do: the seed's running session stays running, as a side question finds it.
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], env)
  assert.equal((await once(seed, 'exit'))[0], 0, seed.diagnostics)
  return origin
}

/** A signed-in context in the scene's language and theme, the account set to match. */
async function signedIn(browser, origin, { theme, lang, viewport }) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, colorScheme: theme, locale: lang === 'fr' ? 'fr-FR' : 'en-GB', serviceWorkers: 'block' })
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
  await api('PATCH', '/api/me/settings', { appearance, onboarding: { ...settings.onboarding, pending: false }, whatsNew: { lastSeenVersion: VERSION, showAfterUpdate: false } })
  const page = await context.newPage()
  page.setDefaultTimeout(20_000)
  return { context, page, api }
}

const SCENES = {
  /** The welcome conversation: the newcomer's first answer, the agent's reply, and the agent pointing at the search. */
  async 'welcome-conversation'({ browser, theme, lang, origin }) {
    const t = translator(lang)
    const copy = COPY[lang]
    await writeFile(script, JSON.stringify({ reply: copy.welcomeReply }))
    const { context, page, api } = await signedIn(browser, origin, { theme, lang, viewport: { width: 1280, height: 640 } })
    const userId = (await api('GET', '/api/auth/me')).id
    await page.goto(`${origin}/settings/a-propos`)
    await page.locator('[data-start-welcome]').click()
    await page.waitForURL(/\/discussions\//)
    const conversationId = page.url().split('/discussions/')[1].split(/[/?#]/)[0]
    const profile = page.locator('[data-welcome-card="profile"]')
    await profile.getByText(t('welcome.profile.developer'), { exact: true }).click()
    await page.getByText(copy.welcomeReply).first().waitFor({ timeout: 30_000 })
    // What the MCP server does for the agent's show_interface, settled by the daemon's sweep.
    const db = new Database(join(data, 'server', 'sillage.db'))
    try {
      const id = randomUUID()
      db.prepare('INSERT INTO agent_requests (id, project_id, conversation_id, user_id, kind, payload, created_at) VALUES (?, NULL, ?, ?, ?, ?, ?)')
        .run(id, conversationId, userId, 'show_interface', JSON.stringify({ element: 'palette', caption: copy.welcomeCaption }), Date.now())
      await until('show_interface to be handled', () => db.prepare('SELECT settled_at FROM agent_requests WHERE id = ?').get(id)?.settled_at)
    } finally {
      db.close()
    }
    await page.locator('[data-interface-highlight="palette"]').getByText(copy.welcomeCaption).waitFor()
    await page.mouse.move(1270, 630)
    await delay(900) // the thread and the highlight fade in
    const shot = await page.screenshot()
    // The next language or theme starts its own: the Discussions column keeps one row.
    await api('DELETE', `/api/conversations/${conversationId}`)
    await context.close()
    return compose(browser, theme, { width: 1280, height: 640 }, `<img src="data:image/png;base64,${shot.toString('base64')}" style="width:1280px;height:640px">`)
  },

  /** The Automations space: a personal automation first, then those of two projects. */
  async automations({ browser, theme, lang, origin }) {
    const copy = COPY[lang]
    const { context, page, api } = await signedIn(browser, origin, { theme, lang, viewport: { width: 1280, height: 780 } })
    const tasks = await api('GET', '/api/schedules')
    const watch = tasks.find((task) => task.name === 'CLI release watch')
    assert.ok(watch, 'the demo seed has its weekly watch')
    // Each language starts from the seed's tasks alone, the scene's named in that language.
    for (const task of tasks.filter((entry) => entry.id !== watch.id)) await api('DELETE', `/api/schedules/${task.id}`)
    const atlas = (await api('GET', '/api/projects')).find((entry) => entry.name === 'Atlas API')
    const base = { agent: 'claude', config: watch.config, overlapPolicy: 'skip', maxDurationMinutes: 20 }
    await api('POST', '/api/schedules', { ...base, ...copy.personal, cadence: { kind: 'cron', expression: '30 8 * * 1-5' } })
    await api('POST', `/api/projects/${atlas.id}/schedules`, { ...base, ...copy.project, cadence: { kind: 'cron', expression: '0 9 1 * *' } })
    await pinRailEntries(context.request, ['automations'], { base: origin })
    await page.goto(`${origin}/automations`)
    const main = page.locator('main')
    await main.locator(`[data-schedule="${copy.personal.name}"]`).waitFor()
    await main.locator(`[data-schedule="${copy.project.name}"]`).waitFor()
    await page.mouse.move(1270, 770)
    await delay(800)
    const shot = await page.screenshot()
    await context.close()
    return compose(browser, theme, { width: 1280, height: 780 }, `<img src="data:image/png;base64,${shot.toString('base64')}" style="width:1280px;height:780px">`)
  },

  /** A side question on the seeded conversation, answered above the composer while the thread stays as it was. */
  async 'side-question'({ browser, theme, lang, origin }) {
    const t = translator(lang)
    const copy = COPY[lang]
    await writeFile(script, JSON.stringify({ answers: { [copy.question]: copy.answer } }))
    const { context, page, api } = await signedIn(browser, origin, { theme, lang, viewport: { width: 1280, height: 800 } })
    const nimbus = (await api('GET', '/api/projects')).find((entry) => entry.name === 'Nimbus')
    const hero = (await api('GET', `/api/projects/${nimbus.id}/conversations`)).find((entry) => entry.title === 'Add offline caching for forecasts')
    await page.goto(`${origin}/p/${nimbus.id}/c/${hero.id}`)
    await page.getByText('All 6 forecast tests pass', { exact: false }).first().waitFor()
    await page.getByRole('button', { name: t('conversation.aside.open'), exact: true }).click()
    const panel = page.locator('[data-side-question]')
    const field = panel.getByRole('textbox', { name: t('conversation.aside.placeholder') })
    await field.fill(copy.question)
    await field.press('Enter')
    await panel.getByText(copy.answer, { exact: true }).waitFor({ timeout: 30_000 })
    await page.mouse.move(1270, 790)
    await delay(800)
    // The conversation alone: its header, thread, the side question and the composer.
    const shot = await page.screenshot({ clip: { x: 316, y: 0, width: 964, height: 800 } })
    await context.close()
    return compose(browser, theme, { width: 964, height: 800 }, `<img src="data:image/png;base64,${shot.toString('base64')}" style="width:964px;height:800px">`)
  },

  /** The rail's Customize window: each entry pinned in view or kept under « More ». */
  async 'custom-rail'({ browser, theme, lang, origin }) {
    const t = translator(lang)
    const { context, page, api } = await signedIn(browser, origin, { theme, lang, viewport: { width: 1280, height: 800 } })
    // Automations kept in view, the rest of the default layout under « More »: both states show.
    await pinRailEntries(context.request, ['automations'], { base: origin })
    const nimbus = (await api('GET', '/api/projects')).find((entry) => entry.name === 'Nimbus')
    await page.goto(`${origin}/p/${nimbus.id}/board`)
    await page.locator('[data-nav-rail] [data-rail-more]').click()
    await page.getByRole('menuitem', { name: t('toolbar.customize') }).click()
    const dialog = page.getByRole('dialog', { name: t('toolbar.settings.title.rail') })
    await dialog.waitFor()
    // The window focuses its info button, whose tooltip would cover the title.
    await page.evaluate(() => {
      document.activeElement?.blur()
      document.dispatchEvent(new CustomEvent('tooltip.open'))
    })
    await page.getByRole('tooltip').waitFor({ state: 'detached' })
    await page.mouse.move(1270, 790)
    await delay(700)
    const box = await dialog.boundingBox()
    const margin = 36
    const clip = { x: Math.max(0, box.x - margin), y: Math.max(0, box.y - margin), width: box.width + margin * 2, height: box.height + margin * 2 }
    const shot = await page.screenshot({ clip })
    await context.close()
    const size = { width: Math.round(clip.width), height: Math.round(clip.height) }
    return compose(browser, theme, size, `<img src="data:image/png;base64,${shot.toString('base64')}" style="width:${size.width}px;height:${size.height}px">`)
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
const only = process.argv.slice(2)
for (const id of only) assert.ok(id in SCENES, `No scene "${id}": ${Object.keys(SCENES).join(', ')}`)
let browser
try {
  const origin = await startSillage()
  browser = await chromium.launch()
  await mkdir(out, { recursive: true })
  for (const lang of LANGUAGES) {
    for (const theme of THEMES) {
      for (const [id, scene] of Object.entries(SCENES)) {
        if (only.length && !only.includes(id)) continue
        const file = join(out, `${id}-${theme}-${lang}.webp`)
        await writeFile(file, await scene({ browser, theme, lang, origin }))
        console.log(file)
      }
    }
  }
} finally {
  await browser?.close()
  for (const child of children) if (child.exitCode === null) child.kill('SIGTERM')
  await rm(data, { recursive: true, force: true })
}
