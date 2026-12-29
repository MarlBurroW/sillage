import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// Webhook automations end to end: GitHub-template creation, signed received calls,
// explorer, live condition evaluation, script, save. No session starts: matching
// call arrives while paused; server trial reports that it would launch.
// Screenshots go to AUTOMATIONS_SHOTS or a temporary directory.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-automations-check-'))
const shots = process.env.AUTOMATIONS_SHOTS ?? (await mkdtemp(join(tmpdir(), 'sillage-automations-shots-')))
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
  await writeFile(config, '[agents.codex]\nenabled = false\n[agents.opencode]\nenabled = false\n')
  const env = {
    ...process.env,
    SILLAGE_PORT: String(apiPort),
    SILLAGE_HOST: '127.0.0.1',
    SILLAGE_CONFIG: config,
    SILLAGE_DATA_DIR: join(data, 'data'),
    SILLAGE_WEB_ROOT: join(data, 'web'),
  }
  const server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  const base = `http://127.0.0.1:${webPort}`
  const api = `http://127.0.0.1:${apiPort}`
  await Promise.all([ready(`${api}/api/health`, server), ready(base, vite)])
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  const [seedCode] = await once(seed, 'exit')
  assert.equal(seedCode, 0, seed.diagnostics)

  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'fr-FR', serviceWorkers: 'block' })
  await context.addInitScript((origin) => {
    if (window === window.top && location.origin === origin) localStorage.setItem('sillage.locale', 'fr')
  }, new URL(base).origin)
  const login = await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
  assert.ok(login.ok())
  const project = (await (await context.request.get(`${base}/api/projects`)).json()).find((entry) => entry.name === 'Nimbus')

  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))

  // Create from GitHub “labeled issue” template.
  await page.goto(`${base}/p/${project.id}/schedules`)
  await page.getByRole('button', { name: 'Nouvelle automatisation' }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('radio', { name: /Par un webhook/ }).click()
  // Form creates, page configures: template and name only.
  assert.equal(await dialog.getByLabel('Nom').inputValue(), 'Issues étiquetées sillage')
  assert.equal(await dialog.locator('textarea').count(), 0)
  await dialog.getByLabel('Nom').fill('Issues étiquetées')
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(shots, 'automations-create.png') })
  await dialog.getByRole('button', { name: 'Créer et configurer' }).click()
  await page.waitForURL(/\/schedules\/[0-9a-f-]{36}$/)
  const taskId = page.url().split('/').pop()
  const bench = page.getByRole('region', { name: 'Banc d’essai' })
  await bench.waitFor()
  const work = page.getByRole('main')
  const go = async (name) => { await work.getByRole('tab', { name: new RegExp(`^${name}`) }).click() }
  const part = (name) => page.locator(`[data-hook-part="${name}"]`)
  for (const [name, key] of [['Connexion', 'connection'], ['Conditions', 'trigger'], ['Agent', 'agent'], ['Garde-fous', 'guards']]) {
    await go(name)
    await part(key).waitFor()
  }
  // The bench has a part of the same name: the one of the settings comes first.
  await work.getByRole('tab', { name: 'Prompt', exact: true }).first().click()
  const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true })
  assert.match(await prompt.inputValue(), /Traite l'issue #\{\{payload\.issue\.number\}\}/)
  await go('Connexion')

  // Address and secret as copied into GitHub.
  const url = await page.locator('[data-hook-url]').textContent()
  assert.match(url, /\/api\/hooks\/[\w-]{20,}$/)
  await page.getByRole('button', { name: 'Afficher le secret' }).click()
  await page.locator('[data-hook-secret=shown]').filter({ hasText: /^[0-9a-f]{64}$/ }).waitFor()

  // Test bench: without received calls, starts from template example and immediately
  // shows what automation would do, including rendered prompt.
  const words = bench.locator('[data-hook-out]')
  await bench.getByText('Cet appel lancerait une session, sujet « 42 ».').waitFor({ timeout: 15000 })
  assert.equal(await page.locator('[aria-label="Non remplie"]').count(), 0)
  assert.match(await words.textContent(), /Traite l'issue #42 « Crash on startup when the cache is empty »/)
  await bench.locator('[data-hook-full]').click()
  assert.match(await words.textContent(), /\[Sillage automation “Issues étiquetées”/)
  await bench.locator('[data-hook-full]').click()
  await page.screenshot({ path: join(shots, 'automations-launch.png') })

  // Example variant: another label; failed condition explains itself on both sides.
  const pick = async (name) => {
    await bench.getByRole('combobox', { name: 'Appel testé' }).click()
    await page.getByRole('option', { name }).click()
  }
  await go('Conditions')
  await pick('Exemple : GitHub : issue étiquetée « bug »')
  await bench.getByText('Cet appel serait ignoré. Condition 3 non remplie : `payload.label.name` vaut « bug ».').waitFor({ timeout: 15000 })
  assert.ok(await page.locator('[aria-label="Non remplie"]').count() >= 1)

  // Call can be edited in place: body scrolls in editor, verdict follows typing.
  await pick('Exemple : GitHub : issue étiquetée « sillage »')
  await bench.getByRole('tab', { name: 'Appel' }).click()
  await bench.locator('[data-hook-by-hand=false]').click()
  const scroller = bench.locator('.cm-scroller')
  assert.ok(await scroller.evaluate((node) => node.scrollHeight > node.clientHeight), 'le corps doit dépasser et défiler')
  await scroller.evaluate((node) => { node.scrollTop = 200 })
  assert.ok(await scroller.evaluate((node) => node.scrollTop > 0), "l'éditeur doit défiler")
  await bench.locator('.cm-content').click()
  await page.keyboard.press('Control+a')
  await page.keyboard.type('{"action":"labeled","label":{"name":"sillage"},"issue":{"number":7,"title":"Typed by hand"},"sender":{"login":"alex"}}')
  await bench.getByText('Cet appel lancerait une session, sujet « 7 ».').waitFor({ timeout: 15000 })
  await bench.getByText('Modifié à la main.').waitFor()
  await page.screenshot({ path: join(shots, 'automations-test-call.png') })
  await bench.getByRole('tab', { name: 'Prompt' }).click()
  assert.match(await words.textContent(), /Traite l'issue #7 « Typed by hand »/)

  // “Copy as curl”: server-signed command executed for real. Ping passes signature
  // then gets filtered: nothing launches, but entire HTTP path runs and call is journaled.
  await pick(/Exemple : GitHub : ping/)
  await bench.locator('[data-hook-curl]').click()
  const command = await bench.locator('.hook-command').locator('code, pre').last().textContent()
  assert.match(command, /x-hub-signature-256: sha256=[0-9a-f]{64}/)
  const output = execFileSync('bash', ['-c', command], { encoding: 'utf8' })
  assert.equal(JSON.parse(output).verdict, 'filtered', output)
  await go('Passages')
  const call = page.locator('[data-hook-call=filtered]').first()
  await call.getByText(/condition 1 non remplie : `headers.x-github-event` vaut « ping »/i).waitFor({ timeout: 15000 })
  await page.screenshot({ path: join(shots, 'automations-journal.png') })
  // Received call can be tested with one click, placing it on bench.
  await call.getByRole('button', { name: 'Essayer sur le banc' }).click()
  await bench.getByRole('combobox', { name: 'Appel testé' }).filter({ hasText: /Reçu .* : ping/ }).waitFor()
  await bench.getByText(/Cet appel serait ignoré\. Condition 1/).waitFor({ timeout: 15000 })

  // Return to passing example for subsequent checks.
  await pick('Exemple : GitHub : issue étiquetée « sillage »')
  await bench.getByText('Cet appel lancerait une session', { exact: false }).waitFor()

  // Explorer: filter a field, insert it into prompt.
  await bench.getByRole('tab', { name: 'Appel' }).click()
  await bench.getByRole('button', { name: 'Insérer {{payload.repository}} dans le prompt' }).click()
  // Without cursor position, field appends to prompt rather than prepending.
  assert.match(await prompt.inputValue(), /l'issue\. \{\{payload\.repository\}\}$/)
  await go('Tester')
  await bench.getByRole('button', { name: 'Filtrer sur payload.sender.login', exact: true }).click()
  await part('trigger').waitFor()
  const paths = await page.getByLabel('Champ').evaluateAll((inputs) => inputs.map((input) => input.value))
  assert.ok(paths.includes('payload.sender.login'), paths.join(', '))

  // Script skipping call: bench says so immediately and shows its result.
  await page.getByRole('button', { name: 'Ajouter un script' }).click()
  const editor = part('trigger').locator('.cm-content')
  await editor.click()
  await page.keyboard.press('Control+a')
  await page.keyboard.type("export default (event) => event.payload.sender.login === 'alex' ? { skip: 'auteur exclu' } : { vars: {} }")
  await bench.getByText('Cet appel serait ignoré. Écarté par le script : auteur exclu').waitFor({ timeout: 10000 })
  await bench.getByRole('tab', { name: 'Script' }).click()
  assert.match(await bench.locator('[data-hook-script-says]').textContent(), /"skip": "auteur exclu"/)
  await page.screenshot({ path: join(shots, 'automations-script.png') })

  // Session is configurable here too: maximum duration.
  await go('Garde-fous')
  await part('guards').getByRole('spinbutton', { name: 'Durée au plus' }).fill('20')
  await page.screenshot({ path: join(shots, 'automations-session.png') })

  // Save then reread: settings persisted.
  const save = page.locator('[data-webhook-save]')
  await save.click()
  await save.and(page.locator(':disabled, [aria-disabled=true]')).waitFor()
  const saved = (await (await context.request.get(`${base}/api/schedules`)).json()).find((task) => task.id === taskId)
  assert.ok(saved.webhook.script.includes('auteur exclu'))
  assert.ok(saved.webhook.conditions.rules.some((rule) => rule.path === 'payload.sender.login' && rule.value === 'alex'))
  assert.match(saved.prompt, /\{\{payload\.repository\}\}/)
  assert.equal(saved.maxDurationMinutes, 20)

  // Its name changes at once, from « Plus ».
  await page.getByRole('banner').or(work.locator('header')).first().getByRole('button', { name: 'Plus', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Renommer', exact: true }).click()
  await page.getByRole('dialog').getByRole('textbox', { name: 'Nom', exact: true }).fill('Issues à traiter')
  await page.keyboard.press('Enter')
  await page.getByRole('heading', { name: 'Issues à traiter' }).waitFor()

  // English: journal reasons and starter script follow interface language;
  // server sends codes only.
  const english = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'en-US', serviceWorkers: 'block' })
  await english.addInitScript((origin) => {
    if (window === window.top && location.origin === origin) localStorage.setItem('sillage.locale', 'en')
  }, new URL(base).origin)
  await english.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
  const en = await english.newPage()
  en.on('pageerror', (error) => errors.push(error.message))
  await en.goto(`${base}/p/${project.id}/schedules/${taskId}?view=history`)
  await en.getByText(/condition 1 not met: `headers.x-github-event` is “ping”/i).first().waitFor()
  await en.goto(`${base}/p/${project.id}/schedules/${taskId}?section=trigger`)
  await en.locator('[data-hook-script=remove]').click()
  await en.getByRole('button', { name: 'Add a script' }).click()
  assert.match(await en.locator('[data-hook-part=trigger] .cm-content').textContent(), /Receives the call/)
  await english.close()

  // On a phone.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'fr-FR', serviceWorkers: 'block' })
  await phone.addInitScript((origin) => {
    if (window === window.top && location.origin === origin) localStorage.setItem('sillage.locale', 'fr')
  }, new URL(base).origin)
  await phone.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
  const mobile = await phone.newPage()
  mobile.on('pageerror', (error) => errors.push(error.message))
  await mobile.goto(`${base}/p/${project.id}/schedules/${taskId}`)
  await mobile.getByRole('navigation', { name: 'Automatisation', exact: true }).getByRole('link', { name: 'Tester', exact: true }).click()
  await mobile.getByRole('region', { name: 'Banc d’essai' }).waitFor()
  await mobile.screenshot({ path: join(shots, 'automations-phone.png') })
  await mobile.goto(`${base}/p/${project.id}/schedules`)
  await mobile.locator('[data-schedule="Issues à traiter"]').waitFor()
  await mobile.screenshot({ path: join(shots, 'automations-list-phone.png') })

  assert.deepEqual(errors, [])
  console.log(`automations-ui-check: ok — captures dans ${shots}`)
} finally {
  await browser?.close()
  for (const child of processes) child.kill()
  await rm(data, { recursive: true, force: true })
}
