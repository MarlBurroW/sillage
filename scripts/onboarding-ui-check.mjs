import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { chooseProjectsFolder } from './checks/new-project.mjs'

// First run end to end: empty database, first account created in the browser, the welcome and
// agents steps, then the welcome conversation it opens; an invited member on a phone; the Desktop
// profile. Real components and API; installed CLIs are probed as they are. No agent runs: the
// welcome conversation waits for the person's first answer, which this check never gives.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-onboarding-check-'))
const processes = []
let browser

async function freePort() {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  return port
}

function run(args, cwd, env, stdio = 'pipe') {
  const child = spawn(process.execPath, args, { cwd, env, stdio })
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
  await writeFile(config, '[agents.opencode]\nenabled = false\n[agents.grok]\nenabled = false\n')
  const env = {
    ...process.env,
    SILLAGE_PORT: String(apiPort),
    SILLAGE_HOST: '127.0.0.1',
    SILLAGE_CONFIG: config,
    SILLAGE_DATA_DIR: join(data, 'data'),
    SILLAGE_WEB_ROOT: join(data, 'web'),
  }
  delete env.NODE_ENV
  const server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  let base = `http://127.0.0.1:${webPort}`
  await Promise.all([ready(`http://127.0.0.1:${apiPort}/api/health`, server), ready(base, vite)])

  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'fr-FR', serviceWorkers: 'block' })
  await context.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const heading = () => page.getByRole('heading', { level: 1 })
  const next = (name) => page.getByRole('button', { name }).click()

  // Empty database: any address opens first-account creation.
  await page.goto(`${base}/p/quelque-chose`)
  await heading().filter({ hasText: 'Créer ton compte' }).waitFor()
  // Language can change on the first screen, even before account creation.
  await page.getByRole('button', { name: 'English' }).click()
  await heading().filter({ hasText: 'Create your account' }).waitFor()
  await page.getByRole('button', { name: 'Français' }).click()
  await heading().filter({ hasText: 'Créer ton compte' }).waitFor()
  assert.equal(await page.getByRole('button', { name: /^Passer/ }).count(), 0, 'Le compte ne se passe pas')
  await page.getByLabel('Nom affiché').fill('Nicolas Dupont')
  assert.equal(await page.getByLabel('Identifiant').inputValue(), 'nicolas-dupont')
  await page.getByLabel('Identifiant').fill('nicolas')
  await page.getByLabel('Mot de passe', { exact: true }).fill('correct horse battery')
  await page.getByLabel('Confirmer').fill('correct horse')
  await page.getByText('Les deux mots de passe diffèrent.').waitFor()
  // An effect updates button state from the form: wait for it instead of reading it.
  await page.locator('button:disabled', { hasText: 'Créer le compte' }).waitFor()
  await page.getByLabel('Confirmer').fill('correct horse battery')
  await page.screenshot({ path: '/tmp/sillage-onboarding-account.png' })
  // Enter in a field activates the step's button.
  await page.getByLabel('Confirmer').press('Enter')

  // Welcome: account created, session open, first name reused.
  await heading().filter({ hasText: 'Bienvenue dans Sillage, Nicolas Dupont.' }).waitFor()
  assert.equal(new URL(page.url()).pathname, '/bienvenue')
  // Welcome asks nothing: it names the CLIs this instance offers (OpenCode and Grok are
  // disabled in this configuration) and says what Sillage is.
  await page.getByText('Tes CLI, tels quels').waitFor()
  await page.getByText(/Claude Code, Codex, Google Antigravity et GitHub Copilot/).waitFor({ timeout: 30000 })
  await page.getByText('Suivi de partout').waitFor()
  await page.getByText(/Après tes agents, l’un d’eux règle le reste avec toi, en discussion\./).waitFor()
  assert.equal(await page.getByRole('checkbox').count(), 0, 'plus de questionnaire à l’accueil')
  // Three steps: the conversation that follows sets the rest up, and nothing is left to skip.
  const steps = await page.locator('aside ol li').allTextContents()
  assert.equal(steps.length, 3, steps.join(' | '))
  assert.equal(await page.getByRole('button', { name: /^Passer/ }).count(), 0, 'plus rien à passer')
  await page.screenshot({ path: '/tmp/sillage-onboarding-welcome.png' })
  // Which CLIs answer with a plan is this machine's business: the check decides it. The last
  // installed one is signed in, so that sorting has something to move.
  const availability = await (await context.request.get(`${base}/api/agents`)).json()
  const installed = availability.agents.filter((entry) => entry.enabled && entry.installed).map((entry) => entry.agent)
  const LABELS = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', grok: 'Grok Build', antigravity: 'Google Antigravity', copilot: 'GitHub Copilot' }
  let signedIn = installed.slice(-1)
  const usageRoute = '**/api/agents/*/usage*'
  await page.route(usageRoute, (route) => {
    const agent = new URL(route.request().url()).pathname.split('/')[3]
    return signedIn.includes(agent)
      ? route.fulfill({ json: { agent, plan: 'pro', limitsAvailable: true, windows: [], credits: null, fetchedAt: Date.now() } })
      : route.fulfill({ status: 502, json: { error: 'usage_unavailable', message: 'Unreadable here.' } })
  })
  await next('Commencer')

  // Agents: one row per offered CLI, probed on the machine; a disabled CLI has no row. What an
  // agent does comes before the word CLI.
  await heading().filter({ hasText: 'Tes agents' }).waitFor()
  await page.getByText(/^Un agent est une IA qui fait ce que tu lui demandes/).waitFor()
  // The row, not the step's button, which names the CLI the welcome conversation runs on.
  const claudeRow = page.getByRole('button', { name: /^Claude Code/ })
  await claudeRow.waitFor({ timeout: 30000 })
  assert.equal(await page.getByText('OpenCode', { exact: true }).count(), 0, 'un CLI coupé n’a pas de ligne')
  // One signed-in CLI is enough to begin: it comes first, and the others stay folded with their
  // badge in view rather than open onto sign-in commands (third audit).
  const rowOf = (agent) => page.locator(`[data-onboarding-agent="${agent}"]`)
  const order = async () => page.locator('[data-onboarding-agent]').evaluateAll((rows) => rows.map((row) => row.dataset.onboardingAgent))
  if (installed.length > 1) {
    await rowOf(signedIn[0]).getByText('Connecté · pro').waitFor()
    for (const agent of installed.slice(0, -1)) await rowOf(agent).getByText('Connexion à vérifier').waitFor()
    assert.equal((await order())[0], signedIn[0], 'the signed-in CLI first')
    for (const agent of installed) assert.equal(await rowOf(agent).getAttribute('aria-expanded'), 'false', agent)
    // The welcome conversation starts with it too: a first run has no conversation to go by, and
    // the fourth audit was offered a CLI whose sign-in nothing confirmed.
    await page.getByRole('button', { name: `Continuer avec ${LABELS[signedIn[0]]}` }).waitFor()
    assert.equal(await page.locator('[data-onboarding-welcome-agent]').getByRole('combobox').textContent(), LABELS[signedIn[0]])
    await delay(600) // the step fades in
    await page.screenshot({ path: '/tmp/sillage-onboarding-agents-folded.png' })
  }
  // With none signed in, the rows open by themselves onto how to sign in.
  signedIn = []
  await page.reload()
  await heading().filter({ hasText: 'Tes agents' }).waitFor()
  for (const agent of installed) await page.locator(`[data-onboarding-agent="${agent}"][aria-expanded="true"]`).waitFor({ timeout: 30000 })
  assert.deepEqual(await order(), availability.agents.filter((entry) => entry.enabled).sort((a, b) => Number(b.installed) - Number(a.installed)).map((entry) => entry.agent))
  await page.unroute(usageRoute)
  if (installed.includes('claude')) {
    if ((await claudeRow.getAttribute('aria-expanded')) !== 'true') await claudeRow.click()
    await page.getByText('Connexion du CLI').first().waitFor()
  }
  await page.screenshot({ path: '/tmp/sillage-onboarding-agents.png' })
  // The administrator chooses the instance's agent tools, folded under the CLI list.
  const tools = page.getByRole('button', { name: 'Ce que Sillage donne à tes agents' })
  assert.equal(await tools.getAttribute('aria-expanded'), 'false')
  await tools.click()
  const worktreesSwitch = page.getByRole('switch', { name: 'Worktrees' })
  assert.equal(await worktreesSwitch.getAttribute('aria-checked'), 'true')
  await worktreesSwitch.click()
  await page.waitForFunction(() => document.querySelector('[role="switch"][aria-label="Worktrees"]')?.getAttribute('aria-checked') === 'false')
  assert.equal((await (await page.request.get(`${base}/api/settings`)).json()).agentTools.worktrees, false)
  await page.waitForTimeout(300)
  await tools.scrollIntoViewIfNeeded()
  await page.screenshot({ path: '/tmp/sillage-onboarding-agent-tools.png', fullPage: true })

  // Reload resumes the same step: state belongs to the account. The list goes back, then
  // forward again up to the furthest step reached.
  await page.reload()
  await heading().filter({ hasText: 'Tes agents' }).waitFor()
  await page.locator('aside ol li button', { hasText: 'Bienvenue' }).click()
  await heading().filter({ hasText: 'Bienvenue dans Sillage, Nicolas Dupont.' }).waitFor()
  await page.locator('aside ol li button', { hasText: 'Tes agents' }).click()
  await heading().filter({ hasText: 'Tes agents' }).waitFor()

  // The step's button opens the welcome conversation, with the CLI picked here when several are
  // installed; with none, it ends on the first project.
  const picker = page.locator('[data-onboarding-welcome-agent]')
  let chosen = installed[0] ?? null
  if (installed.length > 1) {
    await picker.waitFor()
    chosen = installed[1]
    await picker.getByRole('combobox').click()
    await page.getByRole('option', { name: LABELS[chosen] }).click()
    await page.getByRole('button', { name: `Continuer avec ${LABELS[chosen]}` }).waitFor()
    const saved = async () => (await (await context.request.get(`${base}/api/me/settings`)).json()).onboarding.answers.welcomeAgent
    for (let i = 0; i < 50 && (await saved()) !== chosen; i++) await delay(100)
    assert.equal(await saved(), chosen, 'le CLI choisi suit le compte')
  } else assert.equal(await picker.count(), 0, 'pas de choix avec un seul CLI')
  await page.screenshot({ path: '/tmp/sillage-onboarding-agents-welcome.png' })
  await next(chosen ? `Continuer avec ${LABELS[chosen]}` : 'Terminer')
  if (chosen) {
    // Sillage greets and asks the first question itself: no agent has run.
    await page.waitForURL(/\/discussions\/[^/]+$/)
    await page.locator('[data-welcome-greeting]').waitFor()
    await page.locator('[data-welcome-card="profile"]').waitFor()
    const id = new URL(page.url()).pathname.split('/').pop()
    const conversation = await (await context.request.get(`${base}/api/conversations/${id}`)).json()
    assert.deepEqual({ agent: conversation.agent, welcome: conversation.welcome, status: conversation.status }, { agent: chosen, welcome: true, status: 'idle' })
    await page.screenshot({ path: '/tmp/sillage-onboarding-conversation.png' })
  } else {
    await page.waitForURL(/\/projects\/new$/)
  }
  const settings = await (await context.request.get(`${base}/api/me/settings`)).json()
  assert.equal(settings.onboarding.pending, false)

  // Returning to /bienvenue after the first run leads into the application.
  await page.goto(`${base}/bienvenue`)
  await page.waitForURL((url) => !url.pathname.startsWith('/bienvenue'))

  // About opens a new welcome conversation; the tours it used to replay are gone.
  await page.goto(`${base}/settings/a-propos`)
  await page.locator('[data-start-welcome]').waitFor()
  for (const gone of ['Revoir la visite', 'Revoir le tour de l’interface']) {
    assert.equal(await page.getByRole('button', { name: gone }).count(), 0, `${gone} n’existe plus`)
  }

  // The recap's way out to the sample project (walked by `pnpm test:welcome-ui`) opens New Project
  // on it: Sillage writes it into a nonexistent directory and opens its first conversation.
  const defaults = await context.request.patch(`${base}/api/me/settings`, { data: { projectDefaults: { ...settings.projectDefaults, memoryMode: 'native' } } })
  assert.ok(defaults.ok(), await defaults.text())
  await page.goto(`${base}/projects/new?mode=sample`)
  await page.getByRole('radio', { name: /Projet d’essai/, checked: true }).waitFor()
  await chooseProjectsFolder(page, join(data, 'projects'))
  await page.getByRole('button', { name: 'Créer le projet d’essai' }).click()
  await page.waitForURL(/\/p\/[^/]+\/c\/new$/)
  await page.screenshot({ path: '/tmp/sillage-onboarding-project.png' })
  const projects = await (await context.request.get(`${base}/api/projects`)).json()
  assert.equal(projects.length, 1)
  assert.equal(projects[0].name, 'Sillage sample')
  assert.equal(projects[0].workspacePath, join(data, 'projects', 'sillage-sample'))
  // Trial project inherits account default: native memory, nothing to list; owner can
  // switch back to Sillage and the card regains its directory.
  assert.equal(projects[0].memoryMode, 'native')
  const nativeMemory = await (await context.request.get(`${base}/api/projects/${projects[0].id}/memory`)).json()
  assert.equal(nativeMemory.mode, 'native')
  assert.deepEqual(nativeMemory.files, [])
  assert.ok((await context.request.patch(`${base}/api/projects/${projects[0].id}`, { data: { memoryMode: 'sillage' } })).ok())
  const sillageMemory = await (await context.request.get(`${base}/api/projects/${projects[0].id}/memory`)).json()
  assert.equal(sillageMemory.mode, 'sillage')
  assert.ok(sillageMemory.dir.length > 0)

  // Invited member, on a phone: the first run begins with their account, then the same two steps
  // and the same way into the welcome conversation.
  const created = await context.request.post(`${base}/api/users`, { data: { username: 'bob', displayName: 'Bob', password: 'provisoire-123', isAdmin: false } })
  assert.ok(created.ok(), await created.text())
  const member = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'fr-FR', serviceWorkers: 'block' })
  await member.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
  await member.request.post(`${base}/api/auth/login`, { data: { username: 'bob', password: 'provisoire-123' } })
  const phone = await member.newPage()
  phone.on('pageerror', (error) => errors.push(error.message))
  const fits = async () => assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Pas de débordement au téléphone')
  await phone.goto(`${base}/`)
  await phone.waitForURL(/\/bienvenue$/)
  await phone.getByRole('heading', { level: 1 }).filter({ hasText: 'Ton compte' }).waitFor()
  await fits()
  await phone.screenshot({ path: '/tmp/sillage-onboarding-member-mobile.png', fullPage: true })
  await phone.getByLabel('Nom affiché').fill('Bob Martin')
  await phone.getByRole('button', { name: 'Enregistrer' }).click()
  await phone.getByRole('heading', { level: 1 }).filter({ hasText: 'Bienvenue dans Sillage, Bob Martin.' }).waitFor()
  assert.equal(await phone.getByRole('button', { name: /^Passer/ }).count(), 0, 'plus rien à passer')
  await phone.getByRole('button', { name: 'Commencer' }).click()
  await phone.getByRole('heading', { level: 1 }).filter({ hasText: 'Tes agents' }).waitFor()
  await fits()
  // The member's CLI is the first installed one: they never worked with any here.
  const memberAgent = installed[0] ?? null
  await phone.getByRole('button', { name: memberAgent ? `Continuer avec ${LABELS[memberAgent]}` : 'Terminer' }).click()
  if (memberAgent) {
    await phone.waitForURL(/\/discussions\/[^/]+$/)
    await phone.locator('[data-welcome-card="profile"]').waitFor()
    await fits()
    await phone.screenshot({ path: '/tmp/sillage-onboarding-member-conversation.png' })
  } else await phone.waitForURL(/\/projects\/new$/)
  const bobSettings = await (await member.request.get(`${base}/api/me/settings`)).json()
  assert.equal(bobSettings.onboarding.pending, false)
  const me = await (await member.request.get(`${base}/api/auth/me`)).json()
  assert.equal(me.displayName, 'Bob Martin')
  await member.close()

  // Sillage Desktop: launcher creates account and opens session; the first run starts at
  // Welcome without an account step. Simulate without
  // Electron: SILLAGE_PROFILE=desktop and handshake on descriptor 3, exactly as
  // apps/desktop/src/server.ts does. Web comes from a build: desktop serves its
  // interface through the server, not Vite.
  const webDist = join(data, 'web-dist')
  const build = run([join(webDir, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', webDist], webDir, { ...env, NODE_ENV: 'production' })
  const [buildCode] = await once(build, 'exit')
  assert.equal(buildCode, 0, build.diagnostics)
  const desktopPort = await freePort()
  const desktop = run(['--import', 'tsx', 'src/main.ts'], serverDir, {
    ...env,
    SILLAGE_PROFILE: 'desktop',
    SILLAGE_HANDSHAKE_FD: '3',
    SILLAGE_PORT: String(desktopPort),
    SILLAGE_DATA_DIR: join(data, 'desktop-data'),
    SILLAGE_WEB_ROOT: webDist,
  }, ['pipe', 'pipe', 'pipe', 'pipe'])
  const handshake = await new Promise((resolve, reject) => {
    let buffer = ''
    desktop.stdio[3].setEncoding('utf8')
    desktop.stdio[3].on('data', (chunk) => {
      buffer += chunk
      const end = buffer.indexOf('\n')
      if (end !== -1) resolve(JSON.parse(buffer.slice(0, end)))
    })
    desktop.once('exit', () => reject(new Error(`serveur bureau arrêté : ${desktop.diagnostics}`)))
  })
  const desktopOrigin = `http://127.0.0.1:${handshake.port}`
  const window = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'fr-FR', serviceWorkers: 'block' })
  await window.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
  await window.addCookies([{ name: 'sillage_session', value: handshake.session, url: desktopOrigin }])
  const desk = await window.newPage()
  desk.on('pageerror', (error) => errors.push(error.message))
  await desk.goto(`${desktopOrigin}/`)
  await desk.waitForURL(/\/bienvenue$/)
  await desk.getByRole('heading', { level: 1 }).filter({ hasText: /^Bienvenue dans Sillage/ }).waitFor()
  const instance = await desk.evaluate(() => fetch('/api/system/instance').then((response) => response.json()))
  assert.equal(instance.profile, 'desktop')
  assert.equal(instance.needsSetup, false)
  // First-account route does not exist in Desktop: launcher already created its account.
  const setup = await desk.evaluate(() => fetch('/api/auth/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'x', displayName: 'X', password: 'correct horse battery' }) }).then((response) => response.status))
  assert.equal(setup, 404)
  const titles = await desk.locator('aside ol li').allTextContents()
  assert.equal(titles.length, 2, `deux étapes en bureau, pas ${titles.length}`)
  assert.ok(!titles.some((title) => /Adresse|compte/.test(title)), titles.join(' | '))
  await desk.getByText('installés sur cet ordinateur').waitFor()
  await desk.getByText('Tout reste sur cet ordinateur').waitFor()
  assert.equal(await desk.getByText('Suivi de partout').count(), 0, 'pas de suivi au téléphone promis en bureau')
  await desk.screenshot({ path: '/tmp/sillage-onboarding-desktop-welcome.png' })
  await desk.getByRole('button', { name: 'Commencer' }).click()
  await desk.getByRole('heading', { level: 1 }).filter({ hasText: 'Tes agents' }).waitFor()
  const desktopAgent = installed[0] ?? null
  await desk.getByRole('button', { name: desktopAgent ? `Continuer avec ${LABELS[desktopAgent]}` : 'Terminer' }).click()
  if (desktopAgent) {
    await desk.waitForURL(/\/discussions\/[^/]+$/)
    await desk.locator('[data-welcome-card="profile"]').waitFor()
    await desk.screenshot({ path: '/tmp/sillage-onboarding-desktop-conversation.png' })
  } else await desk.waitForURL(/\/projects\/new$/)
  await window.close()

  assert.deepEqual(errors, [])
  console.log('OK : premier compte, bienvenue et agents, discussion de bienvenue ouverte sans tour d’agent, membre invité au téléphone, profil bureau.')
} finally {
  await browser?.close()
  await Promise.all(processes.map(async (child) => {
    if (child.exitCode !== null) return
    const stopped = once(child, 'exit')
    child.kill('SIGTERM')
    const timer = setTimeout(() => child.kill('SIGKILL'), 3000)
    await stopped
    clearTimeout(timer)
  }))
  await rm(data, { recursive: true, force: true })
}
