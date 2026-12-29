import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// Time-window cadence in the task form: two rules, the preview of drawn times, a new draw,
// creation, the card's description, reopening, a refused rule, and phone rendering. Nothing
// fires: the task runs tomorrow at the earliest, and the database is temporary. Screenshots go
// to SCHEDULE_SHOTS or a temporary directory announced at the end.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-schedule-windows-'))
const shots = process.env.SCHEDULE_SHOTS ?? (await mkdtemp(join(tmpdir(), 'sillage-schedule-windows-shots-')))
const processes = []
let browser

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

/** Paris minutes past midnight of a run. */
function parisMinutes(ts) {
  const [hours, minutes] = new Date(ts).toLocaleTimeString('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).split(':').map(Number)
  return hours * 60 + minutes
}

try {
  const apiPort = await freePort()
  const webPort = await freePort()
  const config = join(data, 'config.toml')
  await writeFile(config, '[agents.codex]\nenabled = false\n[agents.opencode]\nenabled = false\n')
  // Never the production install: a scratch server must not pass for it.
  const { SILLAGE_INSTALL_DIR: _install, SILLAGE_UPDATE_CHANNEL: _channel, ...inherited } = process.env
  const env = {
    ...inherited,
    SILLAGE_PORT: String(apiPort),
    SILLAGE_HOST: '127.0.0.1',
    SILLAGE_CONFIG: config,
    SILLAGE_DATA_DIR: join(data, 'data'),
    SILLAGE_WEB_ROOT: join(data, 'web'),
  }
  const server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  const base = `http://127.0.0.1:${webPort}`
  await Promise.all([ready(`http://127.0.0.1:${apiPort}/api/health`, server), ready(base, vite)])
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  const [seedCode] = await once(seed, 'exit')
  assert.equal(seedCode, 0, seed.diagnostics)

  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR', timezoneId: 'Europe/Paris', serviceWorkers: 'block' })
  await context.addInitScript((origin) => {
    if (window === window.top && location.origin === origin) localStorage.setItem('sillage.locale', 'fr')
  }, new URL(base).origin)
  const login = await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
  assert.ok(login.ok())
  const api = async (path) => (await context.request.get(`${base}${path}`)).json()
  const seeded = await api('/api/schedules')
  const project = (await api('/api/projects')).find((entry) => !entry.archivedAt && !seeded.some((task) => task.projectId === entry.id))

  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await mkdir(shots, { recursive: true })

  await page.goto(`${base}/p/${project.id}/schedules`)
  await page.getByRole('button', { name: 'Nouvelle automatisation', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Nouvelle automatisation', exact: true })
  await dialog.getByRole('textbox', { name: 'Nom', exact: true }).fill('Veille du matin')
  await dialog.getByRole('textbox', { name: 'Prompt', exact: true }).fill('Regarde les nouveautés.')
  await dialog.getByRole('tab', { name: 'Calendrier', exact: true }).click()
  await dialog.getByRole('radio', { name: 'Plages', exact: true }).click()

  // First rule: five times between 9:00 and 12:00. Alone, it needs no number.
  const window = (index, scope = dialog) => scope.locator(`[data-window-rule="${index}"]`)
  const first = window(0)
  await first.getByRole('spinbutton', { name: 'Fois', exact: true }).fill('5')
  await first.getByRole('checkbox', { name: 'Toute la journée' }).uncheck()
  await first.getByLabel('Début', { exact: true }).fill('09:00')
  await first.getByLabel('Fin', { exact: true }).fill('12:00')
  const preview = dialog.getByRole('list', { name: /^(Prochains passages|Prochaines exécutions \(Europe\/Paris\))$/ })
  const runs = (scope = preview) => scope.getByRole('listitem').allTextContents()
  await preview.waitFor()

  // Second rule: hourly on weekday afternoons, a few minutes either way.
  await dialog.getByRole('button', { name: 'Ajouter une plage', exact: true }).click()
  const second = dialog.getByRole('region', { name: 'Plage 2', exact: true })
  for (const day of ['samedi', 'dimanche']) await second.getByRole('button', { name: day, exact: true }).click()
  await second.getByRole('checkbox', { name: 'Toute la journée' }).uncheck()
  await second.getByLabel('Début', { exact: true }).fill('14:00')
  await second.getByLabel('Fin', { exact: true }).fill('18:00')
  await second.getByRole('radio', { name: 'Régulier', exact: true }).click()
  await second.getByRole('spinbutton', { name: 'Toutes les (min)', exact: true }).fill('60')
  await second.getByRole('spinbutton', { name: 'Variation ± (min)', exact: true }).fill('10')
  await dialog.getByText('5 fois par jour au hasard, 09:00–12:00 + toutes les heures ± 10 min, 14:00–18:00, en semaine').waitFor()
  await page.waitForTimeout(300)
  await page.screenshot({ animations: 'disabled', path: join(shots, 'windows-form-desktop.png') })

  // A new draw changes the times, not the rules.
  const drawn = await runs()
  await dialog.getByRole('button', { name: 'Tirer d’autres horaires', exact: true }).click()
  const until = async (what, holds) => { for (let tries = 0; tries < 100; tries++) { if (await holds()) return; await page.waitForTimeout(50) } assert.fail(what) }
  await until('Another draw gives other times', async () => { const now = await runs(); return now.length > 0 && now.join() !== drawn.join() })
  const shown = await runs()

  // A rule that cannot hold blocks creation and says why.
  await first.getByRole('spinbutton', { name: 'Écart min. (min)', exact: true }).fill('60')
  await first.getByText('Trop d’exécutions pour cette plage avec cet écart.').waitFor()
  assert.equal(await dialog.getByRole('button', { name: "Créer l'automatisation", exact: true }).isDisabled(), true)
  await first.getByRole('spinbutton', { name: 'Écart min. (min)', exact: true }).fill('')
  await until('The same rules give the same times', async () => (await runs()).join() === shown.join())

  await dialog.getByRole('button', { name: "Créer l'automatisation", exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  const card = page.locator('[data-schedule="Veille du matin"]')
  await card.getByText('5 fois par jour au hasard, 09:00–12:00 + toutes les heures ± 10 min, 14:00–18:00, en semaine').waitFor()

  const task = (await api('/api/schedules')).find((entry) => entry.name === 'Veille du matin')
  assert.equal(task.cadence.kind, 'windows')
  assert.equal(task.cadence.timeZone, 'Europe/Paris')
  assert.deepEqual(task.cadence.rules.map((rule) => rule.mode), ['random', 'every'])
  assert.deepEqual(task.cadence.rules[1].days, [1, 2, 3, 4, 5])
  const minutes = parisMinutes(task.nextRunAt)
  assert.ok((minutes >= 540 && minutes < 720) || (minutes >= 830 && minutes < 1090), `next run at ${minutes}`)
  // The daemon armed the first time the form previewed.
  const firstShown = shown[0]
  const armed = new Date(task.nextRunAt).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' })
  assert.equal(firstShown, armed)

  // Reopening restores both rules as saved.
  await card.getByRole('button', { name: 'Plus', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Modifier', exact: true }).click()
  const editor = page.getByRole('dialog')
  await editor.getByRole('tab', { name: 'Calendrier', exact: true }).click()
  assert.equal(await editor.getByRole('radio', { name: 'Plages', exact: true }).getAttribute('aria-checked'), 'true')
  assert.equal(await window(0, editor).getByRole('spinbutton', { name: 'Fois', exact: true }).inputValue(), '5')
  assert.equal(await window(1, editor).getByRole('button', { name: 'samedi', exact: true }).getAttribute('aria-pressed'), 'false')
  assert.deepEqual(await runs(editor.getByRole('list', { name: /^(Prochains passages|Prochaines exécutions)/ })), shown)

  // Phone.
  await page.setViewportSize({ width: 390, height: 844 })
  await editor.getByRole('group', { name: 'Plage 1' }).scrollIntoViewIfNeeded()
  await page.screenshot({ animations: 'disabled', path: join(shots, 'windows-form-phone-1.png') })
  await editor.getByRole('group', { name: 'Plage 2' }).scrollIntoViewIfNeeded()
  await page.screenshot({ animations: 'disabled', path: join(shots, 'windows-form-phone-2.png') })
  const overflow = await page.evaluate(() => {
    const panel = document.querySelector('[role="tabpanel"]:not([hidden])')
    return panel ? panel.scrollWidth - panel.clientWidth : 0
  })
  assert.ok(overflow <= 1, `the calendar panel scrolls sideways by ${overflow}px on a phone`)

  assert.deepEqual(errors, [])
  console.log(`Time-window cadence OK. Screenshots: ${shots}`)
} finally {
  await browser?.close()
  for (const child of processes) child.kill()
  await rm(data, { recursive: true, force: true })
}
