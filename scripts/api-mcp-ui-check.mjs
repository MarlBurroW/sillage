import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// Real token creation/editing and both transports, with deterministic display catalogs.
// Server and Desktop each use a disposable database; no real agent is launched.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-api-mcp-check-'))
const shots = process.env.API_MCP_SHOTS ?? await mkdtemp(join(tmpdir(), 'sillage-api-mcp-shots-'))
const processes = []
const units = []
let browser
let page

async function freePort() {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  return port
}
function capture(child) {
  child.diagnostics = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { child.diagnostics = (child.diagnostics + chunk).slice(-10000) })
  return child
}
function run(args, cwd, env) {
  const child = capture(spawn(process.execPath, args, { cwd, env, stdio: 'pipe' }))
  processes.push(child)
  return child
}
function service(name, env, entry = 'src/main.ts') {
  const unit = `sillage-app-api-mcp-${name}-${process.pid}`
  units.push(unit)
  return capture(spawn('systemd-run', ['--user', '--wait', '--pipe', '--collect', `--unit=${unit}`, `--working-directory=${serverDir}`,
    ...Object.entries(env).filter(([key]) => key.startsWith('SILLAGE_') || ['PATH', 'NODE_ENV'].includes(key)).map(([key, value]) => `--setenv=${key}=${value}`),
    process.execPath, '--import', 'tsx', entry], { stdio: 'pipe' }))
}
async function ready(url, child) {
  for (let i = 0; i < 200; i++) {
    if (child.exitCode !== null) throw new Error(child.diagnostics)
    if (await fetch(url).then(response => response.ok).catch(() => false)) return
    await delay(100)
  }
  throw new Error(`Server did not start: ${child.diagnostics}`)
}
// Exercise the searchable model list before limiting the key to two choices.
const catalog = { models: ['Alpha', 'Beta', ...Array.from({ length: 8 }, (_, i) => `Extra ${i}`)].map((displayName, index) => ({
  value: displayName.toLowerCase(), displayName, description: '', hint: null, isDefault: index === 0, supportsFastMode: false,
  defaultEffort: 'medium', efforts: ['low', 'medium', 'high'].map(value => ({ value, label: value, hint: null })),
})), outputStyles: [] }

async function exercise(context, base, profile) {
  page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/api/agents/*/models*', route => route.fulfill({ json: catalog }))
  await context.request.patch(`${base}/api/me/settings`, { data: { onboarding: { pending: false } } })
  const projects = []
  for (const name of ['Alpha selector', 'Beta selector']) {
    const workspacePath = join(data, `${profile}-${name}`)
    await mkdir(workspacePath)
    const response = await context.request.post(`${base}/api/projects`, { data: { name, workspacePath, visibility: 'private' } })
    assert.equal(response.status(), 201, await response.text())
    projects.push(await response.json())
  }
  await page.route('**/api/projects', route => route.fulfill({ json: [
    ...projects,
    ...Array.from({ length: 45 }, (_, index) => ({ ...projects[0], id: `extra-${index}`, name: `Project with a long descriptive name ${index}` })),
  ] }))
  /** The list behind one of the limits of Claude Code, in the window of a key. */
  const allow = async (what, choose) => {
    await page.getByRole('button', { name: new RegExp(`^${what}, Claude Code : `) }).click()
    const list = page.getByRole('dialog', { name: `${what}, Claude Code`, exact: true })
    await choose(list)
    await page.keyboard.press('Escape')
    await list.waitFor({ state: 'hidden' })
  }
  /** The key filled in the window: made, shown once with what a client needs, changed, then revoked and deleted from its line. */
  const keyOnLargeScreen = async () => {
    const answer = page.waitForResponse(response => response.url().endsWith('/api/tokens') && response.request().method() === 'POST')
    await page.getByRole('button', { name: 'Créer la clé', exact: true }).click()
    const response = await answer
    assert.equal(response.status(), 201, await response.text())
    const { token, secret } = await response.json()
    assert.deepEqual(token.executionPolicy.agents, [{ agent: 'claude', models: ['alpha', 'beta'], efforts: ['low'], maxBudgetUsd: 2 }])
    assert.equal(token.executionPolicy.inheritProjectModel, true)
    await page.getByRole('heading', { name: 'Ton jeton', exact: true }).waitFor()
    assert.ok(await page.locator('pre').filter({ hasText: `Authorization: Bearer ${secret}` }).isVisible())
    // Shown once: a click outside or Escape must not take it away.
    await page.keyboard.press('Escape')
    assert.ok(await page.getByRole('heading', { name: 'Ton jeton', exact: true }).isVisible())
    await page.getByRole('button', { name: 'Terminé', exact: true }).click()
    const row = page.locator('[data-api-settings] li').filter({ hasText: token.label })
    const act = async (name) => {
      await row.getByRole('button', { name: `Actions pour ${token.label}`, exact: true }).click()
      await page.getByRole('menuitem', { name, exact: true }).click()
    }
    await act('Modifier les permissions')
    await allow('Modèles autorisés', (list) => list.getByRole('checkbox', { name: 'Beta', exact: true }).uncheck())
    const updated = page.waitForResponse(response => response.request().method() === 'PATCH' && response.url().endsWith(`/api/tokens/${token.id}`))
    await page.getByRole('button', { name: 'Enregistrer les permissions', exact: true }).click()
    assert.deepEqual((await (await updated).json()).executionPolicy.agents[0].models, ['alpha'])
    await act('Révoquer')
    await page.getByRole('dialog').getByRole('button', { name: 'Révoquer', exact: true }).click()
    await row.getByText(/^révoquée le/).waitFor()
    await row.getByRole('button', { name: 'Supprimer', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Supprimer', exact: true }).click()
    await row.waitFor({ state: 'detached' })
  }
  for (const [name, viewport] of [['wide', { width: 1920, height: 1080 }], ['laptop', { width: 1440, height: 1000 }], ['phone', { width: 390, height: 844 }]]) {
    await page.setViewportSize(viewport)
    await page.goto(`${base}/settings/api`)
    await page.getByRole('heading', { name: 'API et MCP', exact: true }).waitFor()
    const phone = name === 'phone'
    // Both entry points are rows of the "Brancher un client externe" group on a phone, and a tab of
    // the page on larger screens, with the configuration of the client one chooses.
    if (!phone) await page.getByRole('tab', { name: 'Brancher un client', exact: true }).click()
    const surfaces = phone ? page.getByRole('region', { name: 'Brancher un client externe', exact: true }) : page.locator('[data-api-settings]')
    await surfaces.getByText('API REST', { exact: true }).waitFor()
    assert.ok(await surfaces.getByText('Serveur MCP', { exact: true }).isVisible())
    const oauth = surfaces.getByText('MCP · OAuth', { exact: true })
    if (profile === 'server') {
      await surfaces.getByText('Adresse publique HTTPS requise', { exact: true }).waitFor()
      assert.ok(await oauth.isVisible(), 'The OAuth entry must be labelled for all MCP clients')
    } else assert.equal(await oauth.count(), 0)
    if (!phone) for (const [client, sample] of [['Codex', '[mcp_servers.sillage]'], ['Fichier JSON', '"mcpServers"'], ['Claude Code', 'claude mcp add --transport http sillage']]) {
      await surfaces.getByRole('tab', { name: client, exact: true }).or(surfaces.getByRole('radio', { name: client, exact: true })).click()
      await surfaces.locator('pre').filter({ hasText: sample }).waitFor()
    }
    await page.screenshot({ path: join(shots, `${profile}-${name}-overview.png`), fullPage: true })
    if (name === 'wide') {
      // Every settings section keeps the same reading width (max-w-4xl), centred in the column
      // the list leaves, rather than stretching a row's control a screen away from its label.
      const bounds = await page.locator('[data-api-settings]').boundingBox()
      assert.equal(Math.round(bounds.width), 896, `Settings left their reading width: ${bounds.width}`)
      const column = await page.locator('[data-api-settings]').evaluate((node) => {
        const box = node.closest('.desk-body').getBoundingClientRect()
        return { left: box.left, right: box.right }
      })
      assert.ok(Math.abs((bounds.x - column.left) - (column.right - bounds.x - bounds.width)) <= 24, `Settings not centred: ${JSON.stringify({ bounds, column })}`)
    }
    if (!phone) await page.getByRole('tab', { name: /^Clés/ }).click()
    await page.getByRole('button', { name: 'Créer une clé', exact: true }).click()
    await page.getByRole('heading', { name: 'Nouvelle clé d’accès' }).waitFor()
    await page.getByRole('textbox', { name: 'Nom', exact: true }).fill(`${profile} external client`)
    await page.getByRole('combobox', { name: 'Accès aux projets', exact: true }).click()
    await page.getByRole('option', { name: 'Seulement les projets sélectionnés', exact: true }).click()
    const projectTrigger = page.getByRole('button', { name: 'Projets', exact: true })
    await projectTrigger.click()
    const picker = page.getByRole('dialog', { name: 'Projets', exact: true })
    const search = picker.getByRole('textbox')
    await search.fill('zzzzzzzzzz')
    await picker.getByRole('status').filter({ hasText: 'Aucun' }).waitFor()
    await search.fill('Alpha selector')
    await search.press('Enter')
    assert.ok(await picker.getByRole('checkbox', { name: 'Alpha selector', exact: true }).isChecked())
    await search.fill('Beta selector')
    await search.press('ArrowDown')
    await page.keyboard.press('Space')
    assert.ok(await picker.getByRole('checkbox', { name: 'Beta selector', exact: true }).isChecked())
    await search.fill('')
    await page.screenshot({ path: join(shots, `${profile}-${name}-project-picker.png`), fullPage: true })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.keyboard.press('Escape')
    await page.waitForFunction(element => element === document.activeElement, await projectTrigger.elementHandle())
    await projectTrigger.click()
    await picker.getByRole('checkbox', { name: 'Beta selector', exact: true }).click()
    assert.ok(!(await picker.getByRole('checkbox', { name: 'Beta selector', exact: true }).isChecked()))
    await page.keyboard.press('Escape')
    assert.ok(await page.getByRole('checkbox', { name: /^Outils de projet/ }).isChecked())
    if (phone) {
      const model = page.getByRole('combobox', { name: 'Modèle par défaut', exact: true })
      await model.click()
      await page.getByRole('option', { name: 'Beta', exact: true }).click()
      assert.equal(await model.innerText(), 'Beta')
      await model.click()
      await page.getByRole('option', { name: 'Défini par le CLI', exact: true }).click()
      assert.equal(await model.innerText(), 'Défini par le CLI')
      await page.getByRole('combobox', { name: 'Modèles autorisés', exact: true }).click()
      await page.getByRole('option', { name: 'Seulement la sélection' }).click()
      await page.getByRole('checkbox', { name: 'Alpha', exact: true }).check()
      await page.getByRole('checkbox', { name: 'Beta', exact: true }).check()
      await page.getByRole('combobox', { name: 'Efforts autorisés', exact: true }).click()
      await page.getByRole('option', { name: 'Seulement la sélection' }).click()
      await page.getByRole('checkbox', { name: /^(low|Faible|Bas)$/i }).check()
      await model.click()
      await page.getByRole('option', { name: 'Hériter du projet', exact: true }).click()
    } else {
      await page.getByRole('button', { name: 'Permissions, valeurs par défaut, budget, webhook', exact: true }).click()
      await page.getByRole('button', { name: 'Modèle par défaut · Défini par le CLI', exact: true }).click()
      await page.getByRole('radio', { name: 'Hériter du projet', exact: true }).click()
      // One line per CLI, which says what it allows and opens the list to tick.
      await allow('Modèles autorisés', async (list) => {
        await list.getByRole('checkbox', { name: 'Alpha', exact: true }).check()
        await list.getByRole('searchbox').fill('beta')
        await page.keyboard.press('Enter')
      })
      await page.getByRole('button', { name: 'Modèles autorisés, Claude Code : 2 modèles', exact: true }).waitFor()
      await allow('Efforts autorisés', (list) => list.getByRole('checkbox', { name: /^(low|Faible|Bas)$/i }).check())
    }
    assert.equal(await page.getByRole('combobox', { name: 'Modèle par défaut', exact: true }).innerText(), 'Hériter du projet')
    await page.getByRole('spinbutton', { name: 'Budget maximal par session (USD)' }).fill('2')
    await page.screenshot({ path: join(shots, `${profile}-${name}-permissions.png`), fullPage: true })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (name === 'wide') {
      await page.getByRole('button', { name: 'Annuler', exact: true }).click()
      // What was filled in is not lost by one press.
      await page.getByRole('button', { name: 'Abandonner', exact: true }).click()
      await page.getByRole('heading', { name: 'Nouvelle clé d’accès' }).waitFor({ state: 'hidden' })
    }
    if (name === 'laptop') await keyOnLargeScreen()
  }
  const created = page.waitForResponse(response => response.url().endsWith('/api/tokens') && response.request().method() === 'POST')
  await page.getByRole('button', { name: 'Créer le jeton', exact: true }).click()
  const response = await created
  assert.equal(response.status(), 201, await response.text())
  const token = await response.json()
  assert.deepEqual(token.token.projectIds, [projects[0].id])
  assert.equal(token.token.executionPolicy.inheritProjectModel, true)
  assert.deepEqual(token.token.executionPolicy.agents, [{ agent: 'claude', models: ['alpha', 'beta'], efforts: ['low'], maxBudgetUsd: 2 }])
  await page.getByRole('heading', { name: 'Ton jeton', exact: true }).waitFor()
  assert.ok(await page.getByText(`Authorization: Bearer ${token.secret}`, { exact: true }).isVisible())
  // Do not put secrets into screenshot artifacts.
  await page.getByRole('button', { name: 'Terminé', exact: true }).click()
  await page.getByRole('button', { name: 'Modifier les permissions' }).click()
  await page.getByRole('checkbox', { name: 'Beta', exact: true }).uncheck()
  assert.equal(await page.getByRole('combobox', { name: 'Modèle par défaut', exact: true }).innerText(), 'Hériter du projet')
  const updated = page.waitForResponse(response => response.request().method() === 'PATCH' && response.url().endsWith(`/api/tokens/${token.token.id}`))
  await page.getByRole('button', { name: 'Enregistrer les permissions' }).click()
  assert.equal((await updated).status(), 200)
  await page.getByRole('button', { name: 'Modifier les permissions' }).waitFor()
  await page.screenshot({ path: join(shots, `${profile}-phone-saved.png`), fullPage: true })
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(shots, `${profile}-wide-saved.png`), fullPage: true })

  const headers = { authorization: `Bearer ${token.secret}` }
  const rpc = (body, session) => context.request.post(`${base}/api/v1/mcp`, { headers: { ...headers, ...(session ? { 'mcp-session-id': session } : {}) }, data: body })
  const init = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'ui-check', version: '1' } } })
  assert.equal(init.status(), 200, await init.text())
  const session = init.headers()['mcp-session-id']
  const mcpTools = (await (await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, session)).json()).result
  const restTools = await (await context.request.get(`${base}/api/v1/tools`, { headers })).json()
  assert.deepEqual(mcpTools, restTools)
  const access = await (await context.request.get(`${base}/api/v1/access`, { headers })).json()
  assert.deepEqual(access.executionPolicy.agents[0].models, ['alpha'])
  assert.equal(access.executionPolicy.inheritProjectModel, true)
  assert.deepEqual(errors, [])
  await context.close()
}

try {
  const apiPort = await freePort()
  const webPort = await freePort()
  const config = join(data, 'config.toml')
  await writeFile(config, '[agents.codex]\nenabled = false\n[agents.opencode]\nenabled = false\n[agents.grok]\nenabled = false\n[agents.antigravity]\nenabled = false\n')
  const env = { ...process.env, NODE_ENV: 'development', SILLAGE_PORT: String(apiPort), SILLAGE_HOST: '127.0.0.1', SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: join(data, 'server-data'), SILLAGE_WEB_ROOT: join(data, 'web') }
  delete env.SILLAGE_PROFILE
  delete env.SILLAGE_HANDSHAKE_FD
  const server = service('server', env)
  const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  const base = `http://127.0.0.1:${webPort}`
  await Promise.all([ready(`http://127.0.0.1:${apiPort}/api/health`, server), ready(base, vite)])
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  assert.equal((await once(seed, 'exit'))[0], 0, seed.diagnostics)
  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })
  const context = await browser.newContext({ locale: 'fr-FR', serviceWorkers: 'block' })
  await context.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
  assert.ok((await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())
  await exercise(context, base, 'server')

  const webDist = join(data, 'web-dist')
  const build = run([join(webDir, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', webDist], webDir, { ...env, NODE_ENV: 'production' })
  assert.equal((await once(build, 'exit'))[0], 0, build.diagnostics)
  const handshakeFile = join(data, 'handshake.json')
  const launcher = join(data, 'desktop-launch.mjs')
  await writeFile(launcher, `import { spawn } from 'node:child_process'; import { writeFileSync } from 'node:fs';
const child = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], { stdio: ['pipe', 'inherit', 'inherit', 'pipe'] });
let buffer = ''; child.stdio[3].on('data', chunk => { buffer += chunk; if (buffer.includes('\\n')) writeFileSync(${JSON.stringify(handshakeFile)}, buffer.split('\\n')[0]); });
process.stdin.pipe(child.stdin); child.on('exit', code => process.exit(code ?? 1));\n`)
  const desktop = service('desktop', { ...env, SILLAGE_PROFILE: 'desktop', SILLAGE_HANDSHAKE_FD: '3', SILLAGE_PORT: String(await freePort()), SILLAGE_DATA_DIR: join(data, 'desktop-data'), SILLAGE_WEB_ROOT: webDist }, launcher)
  let handshake
  for (let i = 0; i < 200; i++) {
    if (desktop.exitCode !== null) throw new Error(desktop.diagnostics)
    handshake = await readFile(handshakeFile, 'utf8').then(JSON.parse).catch(() => null)
    if (handshake) break
    await delay(100)
  }
  assert.ok(handshake, desktop.diagnostics)
  const desktopBase = `http://127.0.0.1:${handshake.port}`
  const desktopContext = await browser.newContext({ locale: 'fr-FR', serviceWorkers: 'block' })
  await desktopContext.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
  await desktopContext.addCookies([{ name: 'sillage_session', value: handshake.session, url: desktopBase }])
  assert.equal((await (await desktopContext.request.get(`${desktopBase}/api/system/instance`)).json()).profile, 'desktop')
  assert.equal((await desktopContext.request.get(`${desktopBase}/.well-known/oauth-authorization-server`)).status(), 404)
  await exercise(desktopContext, desktopBase, 'desktop')
  console.log(`api-mcp-ui-check: ok — captures in ${shots}`)
} catch (error) {
  await page?.screenshot({ path: join(shots, 'failure.png'), fullPage: true }).catch(() => {})
  console.error(`Screenshots: ${shots}`)
  throw error
} finally {
  await browser?.close()
  for (const unit of units) { try { execFileSync('systemctl', ['--user', 'stop', unit], { stdio: 'ignore' }) } catch {} }
  for (const child of processes) child.kill()
  await rm(data, { recursive: true, force: true })
}
