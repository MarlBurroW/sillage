import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { pinRailEntries } from './checks/toolbar.mjs'

// The Resources space on a disposable demo instance, read from the real machine. The
// server's HOME is a small folder of the run, so measuring the disk walks it and not the account.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-resources-ui-'))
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
  const home = join(data, 'home')
  await mkdir(join(home, 'projects', 'big'), { recursive: true })
  await writeFile(join(home, 'projects', 'big', 'blob'), Buffer.alloc(2 * 1024 * 1024))
  await writeFile(config, '[agents.claude]\nenabled = false\n[agents.codex]\nenabled = false\n')
  const env = { ...process.env, HOME: home, NODE_ENV: 'development', SILLAGE_PORT: String(apiPort), SILLAGE_HOST: '127.0.0.1', SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: join(data, 'data') }
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  assert.equal((await once(seed, 'exit'))[0], 0, seed.diagnostics)
  const Sqlite = createRequire(join(serverDir, 'package.json'))('better-sqlite3')
  const db = new Sqlite(join(env.SILLAGE_DATA_DIR, 'sillage.db'))
  // A member with the demo password, for the account-scoped view.
  const alex = db.prepare('SELECT * FROM users WHERE username = ?').get('alex')
  db.prepare('INSERT INTO users (id, username, display_name, password_hash, is_admin, created_at) VALUES (?, ?, ?, ?, 0, ?)')
    .run('resources-member', 'sam', 'Sam', alex.password_hash, Date.now())
  db.close()
  const member = { username: 'sam' }

  // What Node leaves when the previous server filled its heap: read at startup, then deleted.
  const reports = join(env.SILLAGE_DATA_DIR, 'fatal-reports')
  await mkdir(reports, { recursive: true })
  await writeFile(join(reports, 'fatal.json'), JSON.stringify({ header: { trigger: 'OOMError', dumpEventTimeStamp: String(Date.now()), commandLine: ['node', '--max-old-space-size=1024', 'main.js'] } }))
  const server = run(['--max-old-space-size=1024', '--import', 'tsx', 'src/main.ts'], serverDir, env)
  const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  const base = `http://127.0.0.1:${webPort}`
  await Promise.all([ready(`${base}/api/health`, server), ready(base, vite)])

  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })
  const errors = []
  const open = async (username, viewport) => {
    const context = await browser.newContext({ viewport, locale: 'fr-FR', serviceWorkers: 'block', hasTouch: viewport.width < 640, isMobile: viewport.width < 640 })
    await context.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
    assert.ok((await context.request.post(`${base}/api/auth/login`, { data: { username, password: 'sillage-demo' } })).ok())
    await pinRailEntries(context.request, ['supervision'], { base })
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(`${base}/services`)
    // A Monitoring tab, opened full width: no column names another space beside it.
    await page.locator('[data-supervision-tab="resources"]').click()
    await page.waitForURL(/\/resources$/)
    await page.locator('[data-supervision-tab="resources"]:is([aria-selected="true"], [aria-current="page"])').waitFor()
    // Beside the page the rail marks Monitoring; a phone drawer keeps the last space that has a list.
    if (viewport.width >= 640) {
      assert.equal(await page.locator('[data-nav-space="supervision"]').getAttribute('aria-current'), 'page')
      assert.equal(await page.locator('[data-nav-column]').count(), 0)
    }
    await page.getByRole('heading', { name: 'Qui consomme quoi' }).waitFor()
    return { context, page }
  }

  // Administrator: machine tiles, the daemon's own row, live samples.
  const { context, page } = await open('alex', { width: 1440, height: 900 })
  for (const title of ['Processeur', 'Mémoire', /^Disque /]) await page.getByRole('region', { name: title, exact: true }).first().waitFor()
  const list = page.locator('[data-consumers]')
  // The ten first stand there; on a busy machine Sillage is among the others.
  await list.locator('[data-consumer]').first().waitFor()
  const others = list.getByRole('button', { name: /^Afficher (les \d+ autres|l’autre)/ })
  if (await others.count()) await others.click()
  await list.getByText('serveur, base, aperçus').first().waitFor()
  const first = await (await page.request.get(`${base}/api/resources`)).json()
  await delay(first.intervalMs + 500)
  const second = await (await page.request.get(`${base}/api/resources`)).json()
  assert.ok(second.sampledAt > first.sampledAt, 'samples keep coming while the tab is read')
  assert.ok(second.cpu.history.length >= 2 && second.cpu.cores.length > 0)
  assert.ok(second.memory.total > 0 && second.disk.total > 0)
  assert.equal(second.canInspectDisk, process.platform === 'linux')

  // Column headers sort, and say which one does and which way.
  const memoryHeader = list.getByRole('columnheader', { name: 'Mémoire' })
  const cpuHeader = list.getByRole('columnheader', { name: 'Processeur' })
  assert.equal(await memoryHeader.getAttribute('aria-sort'), 'descending')
  await cpuHeader.getByRole('button').click()
  assert.equal(await cpuHeader.getAttribute('aria-sort'), 'descending')
  assert.equal(await memoryHeader.getAttribute('aria-sort'), 'none')

  // A chart is read with the arrows as with the pointer.
  const curve = page.getByRole('group', { name: 'Processeur, 2 dernières minutes' })
  await curve.focus()
  await page.keyboard.press('ArrowLeft')
  await curve.getByRole('status').getByText('maintenant').waitFor()
  await page.keyboard.press('Escape')
  await curve.getByRole('status').waitFor({ state: 'detached' })
  if (shots) await page.screenshot({ path: join(shots, 'resources-admin.png'), fullPage: true })

  // The server ran out of memory before this start: its limit says so, and leads to the change to make here.
  assert.deepEqual(await readdir(reports), [])
  assert.equal(second.heap.limit, 1024 ** 3)
  const limit = page.getByRole('region', { name: 'Serveur Sillage' })
  await limit.getByText(/^Sillage a manqué de mémoire/).waitFor()
  // The tab counts what needs a look, from the other pages too.
  await page.locator('[data-supervision-tab="resources"]').getByText(/^\d+$/).waitFor()
  await limit.getByRole('button', { name: 'Augmenter la limite' }).click()
  const raise = page.getByRole('dialog')
  await raise.getByText('--max-old-space-size=2048').waitFor()
  if (shots) await page.screenshot({ path: join(shots, 'resources-heap.png') })
  await raise.getByRole('button', { name: 'Fermer' }).click()
  const history = await (await page.request.get(`${base}/api/notifications`)).json()
  const notice = history.notifications.find((entry) => entry.kind === 'serverMemory')
  assert.equal(notice?.data.limitMb, 1024)
  await page.goto(`${base}/notifications`)
  await page.getByText('Sillage a manqué de mémoire').first().waitFor()
  if (shots) await page.screenshot({ path: join(shots, 'notifications-heap.png') })
  await page.goto(`${base}/resources`)
  await page.getByRole('heading', { name: 'Serveur Sillage' }).waitFor()

  // The disk window measures the (small) home of the run and names Sillage's own places.
  if (process.platform === 'linux') {
    await page.locator('[data-disk-details]').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('~/projects').waitFor({ timeout: 30_000 })
    await dialog.getByText('Base (conversations)').waitFor()
    if (shots) await page.screenshot({ path: join(shots, 'resources-disk.png') })
    await dialog.getByRole('button', { name: 'Fermer' }).first().click()
  }
  await context.close()

  // A member: no disk detail, no services outside Sillage, the rest folded into one line.
  const memberView = await open(member.username, { width: 1440, height: 900 })
  const memberData = await (await memberView.page.request.get(`${base}/api/resources`)).json()
  assert.equal(memberData.canInspectDisk, false)
  assert.deepEqual([memberData.heap.exhausted, memberData.heap.raise], [null, null])
  assert.ok(memberData.consumers.every((entry) => entry.kind !== 'other' || entry.id.startsWith('process:')))
  assert.equal(await memberView.page.locator('[data-disk-details]').count(), 0)
  assert.equal((await memberView.page.request.post(`${base}/api/resources/disk/measure`, { data: {} })).status(), 403)
  await memberView.context.close()

  // Phone: tiles stack, the list keeps its two figure columns, nothing overflows the width.
  const phone = await open('alex', { width: 390, height: 844 })
  const overflow = await phone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  assert.ok(overflow <= 0, `page wider than the phone by ${overflow}px`)
  await phone.page.getByRole('region', { name: 'Qui consomme quoi' }).getByRole('button', { name: 'CPU' }).waitFor()
  // Let the drawer finish sliding away before the capture.
  await phone.page.waitForTimeout(600)
  if (shots) await phone.page.screenshot({ path: join(shots, 'resources-phone.png'), fullPage: true })
  await phone.context.close()

  assert.deepEqual(errors, [])
  console.log('resources UI check: ok')
} finally {
  await browser?.close()
  for (const child of children) child.kill('SIGTERM')
  await rm(data, { recursive: true, force: true })
}
