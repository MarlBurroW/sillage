import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer as createHttpServer } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// Dictation setup from the microphone, through a disposable server: the window asks for a provider
// and a key, refuses a bad one under its field, and leaves the microphone ready. The provider is a
// local stand-in reached through "Other"; Chromium supplies a fake microphone.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const Database = createRequire(join(serverDir, 'package.json'))('better-sqlite3')
const data = await mkdtemp(join(tmpdir(), 'sillage-dictation-check-'))
const shots = process.env.SILLAGE_UI_SHOTS || '/var/tmp/sillage-dictation-shots'
const processes = []
let browser
let provider

async function freePort() {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  return port
}

function run(args, cwd, env) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: 'pipe' })
  processes.push(child)
  child.diagnostics = ''
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => { child.diagnostics = (child.diagnostics + chunk).slice(-6000) })
  }
  return child
}

async function ready(url, child) {
  for (let i = 0; i < 150; i++) {
    if (child.exitCode !== null) throw new Error(child.diagnostics)
    if (await fetch(url).then((response) => response.ok).catch(() => false)) return
    await delay(100)
  }
  throw new Error(`Server did not start: ${child.diagnostics}`)
}

try {
  await mkdir(shots, { recursive: true })
  const apiPort = await freePort()
  const webPort = await freePort()
  const config = join(data, 'config.toml')
  await writeFile(config, ['claude', 'codex', 'opencode', 'grok'].map((agent) => `[agents.${agent}]\nenabled = false\n`).join(''))
  // A scratch server must never pass for the installed one (see scratch-servers memory).
  const { SILLAGE_INSTALL_DIR: _install, SILLAGE_UPDATE_CHANNEL: _channel, ...inherited } = process.env
  const env = { ...inherited, NODE_ENV: 'development', SILLAGE_PORT: String(apiPort), SILLAGE_HOST: '127.0.0.1', SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: join(data, 'data'), SILLAGE_WEB_ROOT: join(data, 'web') }
  const server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  const base = `http://127.0.0.1:${webPort}`
  await Promise.all([ready(`http://127.0.0.1:${apiPort}/api/health`, server), ready(base, vite)])
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  assert.equal((await once(seed, 'exit'))[0], 0, seed.diagnostics)

  const context = await (browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] })).newContext({ viewport: { width: 1440, height: 1000 }, locale: 'fr-FR', serviceWorkers: 'block' })
  await context.addInitScript(() => { localStorage.setItem('sillage.locale', 'fr'); localStorage.setItem('sillage.theme', 'dark') })
  assert.ok((await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())
  // On a clean commit the build carries its release's version, and the post-update window would cover the card.
  assert.ok((await context.request.patch(`${base}/api/me/settings`, { data: { whatsNew: { lastSeenVersion: null, showAfterUpdate: false } } })).ok())
  const project = (await (await context.request.get(`${base}/api/projects`)).json()).find((entry) => entry.name === 'Nimbus')

  const db = new Database(join(data, 'data', 'sillage.db'))
  const owner = db.prepare('SELECT owner_id AS id FROM projects WHERE id = ?').get(project.id).id
  const conversation = { id: randomUUID(), projectId: project.id, userId: owner }
  const setup = run(['--import', 'tsx', '--input-type=module', '-e', [
    "import { openDatabase, conversations } from '@sillage/db'",
    "import { DEFAULT_CODEX_CONFIG } from '@sillage/protocol'",
    'const [dbPath, raw] = process.argv.slice(1); const c = JSON.parse(raw)',
    'const { db, sqlite } = openDatabase(dbPath)',
    "db.insert(conversations).values({ id: c.id, title: 'Dicter un prompt', projectId: c.projectId, userId: c.userId, agent: 'codex', config: JSON.stringify(DEFAULT_CODEX_CONFIG), status: 'idle', createdAt: Date.now(), updatedAt: Date.now() }).run()",
    'sqlite.close()',
  ].join('\n'), join(data, 'data', 'sillage.db'), JSON.stringify(conversation)], serverDir, env)
  assert.equal((await once(setup, 'exit'))[0], 0, setup.diagnostics)

  provider = createHttpServer((request, response) => {
    request.resume().on('end', () => {
      const ok = request.headers.authorization === 'Bearer good-key'
      response.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' })
      response.end(JSON.stringify(ok ? { text: 'Ajoute un bouton de partage' } : { error: { message: 'Invalid API Key' } }))
    })
  }).listen(0, '127.0.0.1')
  await once(provider, 'listening')
  const providerUrl = `http://127.0.0.1:${provider.address().port}/v1`

  const errors = []
  const open = async (from, path) => {
    const page = await from.newPage()
    page.setDefaultTimeout(12000)
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(`${base}${path}`)
    return page
  }
  const thread = `/p/${project.id}/c/${conversation.id}`
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'fr-FR', serviceWorkers: 'block' })
  await mobile.addCookies(await context.cookies())
  await mobile.addInitScript(() => { localStorage.setItem('sillage.locale', 'fr'); localStorage.setItem('sillage.theme', 'dark') })

  // Before any provider: the microphone opens the window, on a phone too.
  const phone = await open(mobile, thread)
  await phone.getByRole('button', { name: 'Dicter un message' }).click()
  await phone.getByRole('dialog').getByRole('link', { name: 'Obtenir une clé Groq' }).waitFor()
  // Five choices, the longest name included, stay inside the window.
  const choices = await phone.getByRole('radiogroup').evaluate((group) => [group.scrollWidth, group.clientWidth])
  assert.ok(choices[0] <= choices[1], `providers overflow the phone: ${choices}`)
  await delay(400)
  await phone.screenshot({ path: join(shots, 'phone-setup.png') })

  // Another account is told whom to ask, with no form to fill.
  const member = await open(context, thread)
  await member.route('**/api/auth/me', async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    await route.fulfill({ response, json: body.user ? { ...body, user: { ...body.user, isAdmin: false } } : { ...body, isAdmin: false } })
  })
  await member.reload()
  await member.getByRole('button', { name: 'Dicter un message' }).click()
  await member.getByText("Demande à un administrateur de ce Sillage de l'activer.").waitFor()
  assert.equal(await member.getByRole('dialog').locator('input').count(), 0)
  await member.close()

  const page = await open(context, thread)
  await page.getByRole('button', { name: 'Dicter un message' }).click()
  const dialog = page.getByRole('dialog')
  assert.equal(await dialog.getByRole('link', { name: 'Obtenir une clé Groq' }).getAttribute('href'), 'https://console.groq.com/keys')
  const activate = dialog.getByRole('button', { name: 'Activer', exact: true })
  assert.ok(await activate.isDisabled(), 'nothing to turn on without a key')
  await delay(300)
  await page.screenshot({ path: join(shots, 'desktop-setup.png') })

  await dialog.getByRole('radio', { name: 'Autre' }).click()
  await dialog.getByLabel("URL de base de l'API").fill(providerUrl)
  await dialog.getByLabel('Modèle de transcription').fill('whisper-1')
  const key = dialog.getByLabel("Clé d'API", { exact: true })
  await key.fill('bad-key')
  await key.press('Enter')
  await dialog.getByText('Le fournisseur a refusé cette clé.').waitFor()
  await page.screenshot({ path: join(shots, 'desktop-rejected.png') })
  assert.equal((await (await context.request.get(`${base}/api/settings`)).json()).sttSecret, '')

  await key.fill('good-key')
  await key.press('Enter')
  await dialog.getByText('La dictée est prête.', { exact: true }).waitFor()
  await page.screenshot({ path: join(shots, 'desktop-ready.png') })
  // The window's submit must not reach the composer's form around the microphone.
  assert.equal(db.prepare("SELECT count(*) AS n FROM events WHERE conversation_id = ?").get(conversation.id).n, 0, 'no message sent')

  await dialog.getByRole('button', { name: 'Dicter maintenant' }).click()
  await delay(1200)
  await page.getByRole('button', { name: 'Arrêter la dictée' }).first().click()
  await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some((field) => field.value.includes('Ajoute un bouton de partage')))

  // The settings page says what is in use, with the raw fields folded.
  const settings = await open(context, '/settings/dictee')
  await settings.getByText('whisper-1').waitFor()
  assert.ok(!(await settings.getByLabel('Modèle de nettoyage').isVisible()))
  await settings.getByRole('button', { name: 'Tester la connexion' }).click()
  await settings.getByText('Fournisseur joint').waitFor()
  await settings.screenshot({ path: join(shots, 'desktop-settings.png') })
  await settings.getByText('Avancé', { exact: true }).click()
  await settings.getByLabel('Modèle de nettoyage').waitFor()
  await settings.screenshot({ path: join(shots, 'desktop-settings-advanced.png') })
  const phoneSettings = await open(mobile, '/settings/dictee')
  await phoneSettings.getByText('whisper-1').waitFor()
  const change = await phoneSettings.getByRole('button', { name: 'Changer', exact: true }).boundingBox()
  assert.ok(change.x + change.width <= 374, 'the buttons fit the phone')
  await phoneSettings.screenshot({ path: join(shots, 'phone-settings.png') })
  const secrets = await open(context, '/settings/secrets')
  await secrets.getByText('Employé par Dictée').waitFor()

  db.close()
  assert.deepEqual(errors, [])
  console.log(`Dictation setup checks passed. Screenshots: ${shots}`)
} finally {
  await browser?.close()
  provider?.close()
  for (const child of processes) child.kill('SIGTERM')
  await delay(300)
  await rm(data, { recursive: true, force: true })
}
