import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// Settings › Storage on a disposable demo instance: measuring, a rule saved and read back, planning
// and cancelling the conversion, administrators only, phone layout.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-storage-ui-'))
// Set to keep the screenshots somewhere they can be looked at.
const shots = process.env.SILLAGE_UI_SHOTS
const children = []
let browser

async function port() {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const number = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  return number
}

function run(args, cwd, env) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: 'pipe' })
  children.push(child)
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
  throw new Error(`Service did not start: ${child.diagnostics}`)
}

try {
  const [apiPort, webPort] = await Promise.all([port(), port()])
  const config = join(data, 'config.toml')
  await writeFile(config, '[agents.claude]\nenabled = false\n[agents.codex]\nenabled = false\n')
  const env = { ...process.env, NODE_ENV: 'development', SILLAGE_PORT: String(apiPort), SILLAGE_HOST: '127.0.0.1', SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: join(data, 'data') }
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  assert.equal((await once(seed, 'exit'))[0], 0, seed.diagnostics)
  const Sqlite = createRequire(join(serverDir, 'package.json'))('better-sqlite3')
  const db = new Sqlite(join(env.SILLAGE_DATA_DIR, 'sillage.db'))
  const alex = db.prepare('SELECT * FROM users WHERE username = ?').get('alex')
  db.prepare('INSERT INTO users (id, username, display_name, password_hash, is_admin, created_at) VALUES (?, ?, ?, ?, 0, ?)')
    .run('storage-member', 'sam', 'Sam', alex.password_hash, Date.now())
  db.close()

  const server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  const base = `http://127.0.0.1:${webPort}`
  await Promise.all([ready(`${base}/api/health`, server), ready(base, vite)])

  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })
  const errors = []
  const open = async (username, viewport) => {
    const context = await browser.newContext({ viewport, locale: 'fr-FR', serviceWorkers: 'block', hasTouch: viewport.width < 640, isMobile: viewport.width < 640 })
    await context.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
    assert.ok((await context.request.post(`${base}/api/auth/login`, { data: { username, password: 'sillage-demo' } })).ok())
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(`${base}/settings/stockage`)
    return { context, page }
  }

  const { context, page } = await open('alex', { width: 1440, height: 900 })
  await page.getByText('Compacter la base').waitFor({ timeout: 60_000 })
  // A demo database is new, so it was created in incremental mode: nothing to compact.
  await page.getByText('Automatique').first().waitFor()
  assert.equal(await page.getByRole('button', { name: 'Compacter…' }).count(), 0)
  await page.getByRole('button', { name: 'Mesurer le contenu' }).click()
  await page.getByText('Données brutes des CLI').first().waitFor({ timeout: 60_000 })

  // A rule is saved and read back by the server.
  const choose = async (select, option) => {
    await page.getByRole('combobox', { name: select }).click()
    const saved = page.waitForResponse((response) => response.url().endsWith('/api/storage/settings') && response.ok())
    await page.getByRole('option', { name: option }).click()
    await saved
  }
  await choose('Alléger les archives', /Après 30 jours/)
  assert.equal((await (await page.request.get(`${base}/api/storage`)).json()).settings.retentionDays, 30)
  await choose('Alléger les archives', /Après 90 jours/)
  assert.equal((await (await page.request.get(`${base}/api/storage`)).json()).settings.retentionDays, 90)
  await choose('Alerte : taille de la base', /Au-delà de 50/)
  assert.ok((await (await page.request.get(`${base}/api/storage`)).json()).settings.alertDatabaseBytes > 0)
  if (shots) await page.screenshot({ path: join(shots, 'storage-admin.png'), fullPage: true })

  // Incremental already, so the dialog is not offered: plan and cancel through the API.
  const plan = await page.request.post(`${base}/api/storage/compaction`, { data: { workDir: join(data, 'data'), when: 'idle' } })
  assert.equal(plan.status(), 202)
  assert.equal((await (await page.request.get(`${base}/api/storage`)).json()).compaction.state, 'scheduled')
  assert.equal((await page.request.delete(`${base}/api/storage/compaction`)).status(), 204)
  await context.close()

  // A member neither sees the section nor reads the route.
  const member = await open('sam', { width: 1440, height: 900 })
  await member.page.getByText('Réservé aux administrateurs').waitFor()
  assert.equal((await member.page.request.get(`${base}/api/storage`)).status(), 403)
  await member.context.close()

  const phone = await open('alex', { width: 390, height: 844 })
  await phone.page.getByText('Compacter la base').waitFor({ timeout: 60_000 })
  const overflow = await phone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  assert.ok(overflow <= 0, `page wider than the phone by ${overflow}px`)
  if (shots) await phone.page.screenshot({ path: join(shots, 'storage-phone.png'), fullPage: true })
  await phone.context.close()

  assert.deepEqual(errors, [])
  console.log('storage UI check: ok')
} finally {
  await browser?.close()
  for (const child of children) child.kill('SIGTERM')
  await rm(data, { recursive: true, force: true })
}
