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
import { fakeClaude } from './checks/fake-claude.mjs'

// Real components and API in a temporary database: this task really fires at the minute, on a
// stand-in for the Claude CLI. Screenshots go to SCHEDULE_SHOTS or a temporary directory
// announced at completion.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-schedule-check-'))
const shots = process.env.SCHEDULE_SHOTS ?? (await mkdtemp(join(tmpdir(), 'sillage-schedule-shots-')))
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

try {
  const apiPort = await freePort()
  const webPort = await freePort()
  const config = join(data, 'config.toml')
  const cli = await fakeClaude(data)
  await writeFile(config, cli.config)
  const env = {
    ...process.env,
    ...cli.env,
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
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR', serviceWorkers: 'block' })
  await context.addInitScript((origin) => {
    if (window === window.top && location.origin === origin) localStorage.setItem('sillage.locale', 'fr')
  }, new URL(base).origin)
  const login = await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
  assert.ok(login.ok())
  const api = async (path) => (await context.request.get(`${base}${path}`)).json()
  // Project without automation: demo seeds one in Nimbus, but page must start empty.
  const seeded = await api('/api/schedules')
  const project = (await api('/api/projects')).find((entry) => !entry.archivedAt && !seeded.some((task) => task.projectId === entry.id))
  const schedules = async () => (await api('/api/schedules')).filter((task) => task.projectId === project.id)
  /** Wait for a task condition to become true during a real firing. */
  const until = async (label, predicate, timeoutMs) => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const [task] = await schedules()
      if (task && predicate(task)) return task
      await delay(1000)
    }
    throw new Error(`Timeout: ${label}\n${server.diagnostics}`)
  }

  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await mkdir(shots, { recursive: true })

  // --- Creation through the form ------------------------------------------------
  await page.goto(`${base}/p/${project.id}/schedules`)
  await page.getByText('Aucune automatisation dans ce projet').waitFor()
  await page.getByRole('button', { name: 'Nouvelle automatisation', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Nouvelle automatisation', exact: true })
  await dialog.getByRole('textbox', { name: 'Nom', exact: true }).fill('Veille de test')
  await dialog.getByRole('textbox', { name: 'Prompt', exact: true }).fill('Réponds seulement « OK », sans utiliser aucun outil.')
  await dialog.getByRole('tab', { name: 'Calendrier', exact: true }).click()
  // The number field clamps out-of-range values on blur. Use a malformed
  // cron expression to check that an invalid schedule cannot be submitted.
  const every = dialog.getByRole('spinbutton', { name: 'Tous les', exact: true })
  await every.fill('0')
  await every.press('Tab')
  assert.equal(await every.inputValue(), '1')
  const create = dialog.getByRole('button', { name: "Créer l'automatisation", exact: true })
  await dialog.getByRole('radio', { name: 'Cron', exact: true }).click()
  await dialog.getByRole('textbox', { name: 'Motif cron', exact: true }).fill('invalid')
  await dialog.getByRole('alert').waitFor()
  assert.equal(await create.isDisabled(), true)
  await dialog.getByRole('button', { name: 'Le lundi, 9 h', exact: true }).click()
  // The next runs, and the pattern in words over them; the foot repeats it after the agent.
  await dialog.getByRole('tabpanel').getByText('À 09:00, uniquement le lundi', { exact: true }).waitFor()
  await dialog.getByRole('list', { name: 'Prochains passages', exact: true }).waitFor()
  await dialog.getByRole('status').getByText('Claude Code, à 09:00, uniquement le lundi', { exact: true }).waitFor()
  await dialog.getByRole('radio', { name: 'Intervalle', exact: true }).click()
  await every.fill('1')
  await dialog.getByRole('combobox', { name: 'Unité' }).click()
  await page.getByRole('option', { name: 'minutes', exact: true }).click()
  await dialog.getByRole('tab', { name: 'Garde-fous', exact: true }).click()
  await dialog.getByRole('spinbutton', { name: 'Durée au plus' }).fill('3')
  await dialog.getByRole('tab', { name: 'Calendrier', exact: true }).click()
  await dialog.getByText(/^Prochain passage /).waitFor()
  await page.screenshot({ animations: 'disabled', path: join(shots, 'form-desktop.png') })
  await create.click()
  await dialog.waitFor({ state: 'hidden' })

  const card = page.locator('[data-schedule="Veille de test"]')
  await card.getByRole('switch', { checked: true }).waitFor()
  await card.getByText('Toutes les minutes', { exact: true }).waitFor()
  const [created] = await schedules()
  assert.deepEqual(created.cadence, { kind: 'interval', minutes: 1 })
  assert.equal(created.maxDurationMinutes, 3)

  // --- Automatic firing at the scheduled time -----------------------------------
  const fired = await until('le tir planifié part', (task) => task.runs.some((entry) => entry.conversationId), 100_000)
  const run1 = fired.runs.find((entry) => entry.conversationId)
  assert.equal(run1.trigger, 'schedule')
  const thread = (await api('/api/conversations')).find((entry) => entry.id === run1.conversationId)
  assert.equal(thread.scheduleId, created.id)
  assert.match(thread.title, /^Veille de test · /)

  // Pause immediately: one automatic firing is enough proof.
  await card.getByRole('switch', { name: 'Mettre en pause', exact: true }).click()
  await until('la tâche est en pause', (task) => !task.enabled && task.nextRunAt === null, 10_000)

  // Column: runs stay out of the session list; the project's view bar counts the task, and
  // its runs are reached from the task's history.
  const nav = page.locator('[data-nav-column]')
  const automations = nav.getByRole('link', { name: 'Automatisations', exact: true })
  await automations.locator('.nav-view-figure').getByText('1', { exact: true }).waitFor()
  assert.equal(await nav.locator(`a[href$="/c/${thread.id}"]`).count(), 0, 'Un tir ne doit pas apparaître dans la liste principale')

  const done = await until('le tir se termine', (task) => task.runs.every((entry) => entry.status !== 'running'), 150_000)
  assert.equal(done.runs.find((entry) => entry.id === run1.id).status, 'succeeded', JSON.stringify(done.runs))
  await card.getByRole('link', { name: /^Veille de test/ }).click()
  const threadLink = page.locator('[data-run-line=succeeded]').and(page.locator(`a[href$="/c/${thread.id}"], :has(a[href$="/c/${thread.id}"])`))
  await threadLink.getByText('Terminé', { exact: true }).waitFor({ timeout: 30_000 })
  assert.equal(await threadLink.count(), 1, 'Le tir est rangé sous sa tâche')
  await page.screenshot({ animations: 'disabled', path: join(shots, 'schedule-desktop.png') })

  // Thread opens like an ordinary conversation; agent knew it ran autonomously (the injected
  // situation is in English, like every Sillage instruction to the model).
  await page.locator(`main a[href$="/c/${thread.id}"]`).click()
  await page.getByText(/nobody is at the keyboard/).first().waitFor()
  await page.screenshot({ animations: 'disabled', path: join(shots, 'run-desktop.png') })

  // --- Run now from the phone ---------------------------------------------------
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${base}/p/${project.id}/schedules`)
  await card.getByText('En pause', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.screenshot({ animations: 'disabled', path: join(shots, 'schedule-mobile.png') })
  // A task there is a line, and has a page of its own: its actions, its settings and its runs.
  await card.getByRole('link').click()
  await card.getByRole('button', { name: 'Lancer maintenant', exact: true }).click()
  const manual = await until('le tir manuel part', (task) => task.runs.some((entry) => entry.trigger === 'manual'), 60_000)
  assert.equal(manual.enabled, false, 'Lancer maintenant ne sort pas la tâche de sa pause')
  await card.getByText('en cours', { exact: true }).waitFor({ timeout: 30_000 })
  await card.locator('a[href*="/c/"]').nth(1).waitFor()

  await card.getByRole('button', { name: 'Plus', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Modifier', exact: true }).click()
  const editor = page.getByRole('dialog', { name: 'Modifier la tâche', exact: true })
  assert.equal(await editor.getByRole('textbox', { name: 'Nom', exact: true }).inputValue(), 'Veille de test')
  await page.waitForTimeout(500) // the sheet has risen
  const saveBox = await editor.getByRole('button', { name: 'Enregistrer', exact: true }).boundingBox()
  assert.ok(saveBox.y + saveBox.height <= 844, 'The mobile save action remains visible')
  assert.equal(await editor.evaluate((node) => node.scrollWidth <= node.clientWidth), true)
  await page.screenshot({ animations: 'disabled', path: join(shots, 'form-mobile.png') })
  await editor.getByRole('button', { name: 'Annuler', exact: true }).click()
  await editor.waitFor({ state: 'detached' })

  // The window has taken its step out of the history, as it has long before a finger reaches the bar.
  await page.waitForFunction(() => !history.state?.sg?.depth)
  // The page above is the list of tasks, and the project's sessions above it lead there again.
  await page.locator('[data-back]').first().click()
  // Its own page links to its runs: the list is the address, not the first link that shows.
  await page.waitForURL((url) => url.pathname === `/p/${project.id}/schedules`)
  await card.getByRole('link').waitFor()
  await page.locator('[data-back]').first().click()
  await page.locator('[data-project-view=schedules]').click()
  await card.waitFor()

  await until('le tir manuel se termine', (task) => task.runs.every((entry) => entry.status !== 'running'), 150_000)

  // --- Deletion: threads become ordinary archived conversations -----------------
  await page.setViewportSize({ width: 1440, height: 900 })
  await card.getByRole('button', { name: 'Plus', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Supprimer', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Supprimer', exact: true }).click()
  await page.getByText('Aucune automatisation dans ce projet').waitFor()
  const after = (await api('/api/conversations')).filter((entry) => entry.title.startsWith('Veille de test · '))
  assert.equal(after.length, 2)
  assert.ok(after.every((entry) => entry.scheduleId === null && entry.archivedAt !== null))
  // The view cell stays, without a count: it is also the way to create a task.
  await automations.waitFor()
  assert.equal(await automations.locator('.nav-view-figure').count(), 0)

  assert.deepEqual(errors, [])
  console.log(`schedule-ui-check: ok (captures dans ${shots})`)
} finally {
  await browser?.close()
  for (const child of processes) child.kill('SIGTERM')
  await rm(data, { recursive: true, force: true })
}
