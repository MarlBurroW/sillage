import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// Agent-proposed skills: the proposal lands in the conversation with the skill's SKILL.md and
// files, the user picks the scope and installs or declines it. The proposal is deposited the way
// the Sillage MCP server does it (an `agent_requests` row) so no CLI runs; every agent is disabled
// in the disposable server so the follow-up message to the agent cannot start one. The repository
// is a local one registered as a source directly in the database, as routes refuse local paths.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-skill-install-check-'))
const shots = process.env.SKILL_INSTALL_SHOTS ?? await mkdtemp(join(tmpdir(), 'sillage-skill-install-shots-'))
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
function service(name, env) {
  const unit = `sillage-app-skill-install-${name}-${process.pid}`
  units.push(unit)
  return capture(spawn('systemd-run', ['--user', '--wait', '--pipe', '--collect', `--unit=${unit}`, `--working-directory=${serverDir}`,
    ...Object.entries(env).filter(([key]) => key.startsWith('SILLAGE_') || ['PATH', 'NODE_ENV'].includes(key)).map(([key, value]) => `--setenv=${key}=${value}`),
    process.execPath, '--import', 'tsx', 'src/main.ts'], { stdio: 'pipe' }))
}
async function ready(url, child) {
  for (let i = 0; i < 200; i++) {
    if (child.exitCode !== null) throw new Error(child.diagnostics)
    if (await fetch(url).then(response => response.ok).catch(() => false)) return
    await delay(100)
  }
  throw new Error(`Server did not start: ${child.diagnostics}`)
}

try {
  const apiPort = await freePort()
  const webPort = await freePort()
  const config = join(data, 'config.toml')
  await writeFile(config, ['claude', 'codex', 'opencode', 'grok', 'antigravity', 'copilot'].map(agent => `[agents.${agent}]\nenabled = false\n`).join(''))
  const dataDir = join(data, 'server-data')
  const env = { ...process.env, NODE_ENV: 'development', SILLAGE_PORT: String(apiPort), SILLAGE_HOST: '127.0.0.1', SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: dataDir, SILLAGE_WEB_ROOT: join(data, 'web') }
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
  await context.request.patch(`${base}/api/me/settings`, { data: { onboarding: { pending: false } } })
  const project = (await (await context.request.get(`${base}/api/projects`)).json())[0]
  const conversation = (await (await context.request.get(`${base}/api/projects/${project.id}/conversations`)).json()).find(entry => entry.status === 'idle')
  assert.ok(conversation, 'the demo seed must provide an idle conversation')

  // A team repository with one skill that ships a script, registered as a library source.
  const upstream = join(data, 'upstream')
  await mkdir(join(upstream, 'skills/pdf-forms/scripts'), { recursive: true })
  await writeFile(join(upstream, 'skills/pdf-forms/SKILL.md'), '---\nname: pdf-forms\ndescription: Fill PDF forms from structured data.\n---\n\n# PDF forms\n\nRead the form fields, then run `scripts/fill.py` with the values.\n')
  await writeFile(join(upstream, 'skills/pdf-forms/scripts/fill.py'), 'print("fill")\n')
  await mkdir(join(upstream, 'skills/changelog'), { recursive: true })
  await writeFile(join(upstream, 'skills/changelog/SKILL.md'), '---\nname: changelog\ndescription: Write release notes.\n---\n\nGroup changes by theme.\n')
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: upstream, stdio: 'pipe' })
  git('init', '-q', '-b', 'main')
  git('add', '-A')
  git('commit', '-q', '-m', 'init')

  const Database = createRequire(join(serverDir, 'package.json'))('better-sqlite3')
  const db = new Database(join(dataDir, 'sillage.db'))
  db.prepare('INSERT INTO skill_sources (id, name, url, ref, subpath, builtin, enabled, created_at, updated_at) VALUES (?, ?, ?, NULL, NULL, 0, 1, ?, ?)')
    .run('team', 'team/skills', upstream, Date.now(), Date.now())
  // Conversation mode carries no account: the session identifies the requester, as in sillage-mcp.mjs.
  const propose = async (payload, conversationId = conversation.id) => {
    const id = randomUUID()
    db.prepare('INSERT INTO agent_requests (id, project_id, conversation_id, user_id, kind, payload, created_at) VALUES (?, ?, ?, NULL, ?, ?, ?)')
      .run(id, project.id, conversationId, 'install_skill', JSON.stringify(payload), Date.now())
    for (let i = 0; i < 200; i++) {
      const row = db.prepare('SELECT settled_at AS settledAt, result, is_error AS isError FROM agent_requests WHERE id = ?').get(id)
      if (row?.settledAt) {
        assert.equal(row.isError, 0, row.result)
        return row.result
      }
      await delay(100)
    }
    throw new Error('the daemon did not process the proposal')
  }
  await propose({ repository: 'team/skills', skill: 'pdf-forms', purpose: 'Remplir le formulaire de déclaration à partir du tableau.' })

  page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.setViewportSize({ width: 1440, height: 1100 })
  await page.goto(`${base}/p/${project.id}/c/${conversation.id}`)
  const title = page.getByText('L’agent propose d’installer le skill pdf-forms')
  await title.waitFor({ timeout: 15000 })
  await page.getByText('Remplir le formulaire de déclaration').waitFor()
  await page.getByText(/^Depuis team\/skills, commit [0-9a-f]{7}$/).waitFor()
  await page.getByText('Fill PDF forms from structured data.', { exact: true }).waitFor()
  await page.getByText('Embarque des scripts', { exact: false }).first().waitFor()
  assert.equal(await page.getByRole('textbox', { name: 'Nom', exact: true }).inputValue(), 'pdf-forms')
  await page.getByRole('radio', { name: /^Projet/, checked: true }).waitFor()
  await page.getByRole('radio', { name: /^Global/ }).waitFor()
  // The content is one click away, with every file listed.
  await page.getByText('Lire SKILL.md et les fichiers (2)').click()
  await page.getByText('scripts/fill.py', { exact: true }).waitFor()
  await page.getByText('Read the form fields, then run', { exact: false }).waitFor()

  const card = () => page.locator('.sg-request').filter({ has: title })
  for (const [label, viewport] of [['wide', { width: 1440, height: 1100 }], ['phone', { width: 390, height: 844 }]]) {
    await page.setViewportSize(viewport)
    await page.reload()
    await title.waitFor()
    await page.getByText('Lire SKILL.md et les fichiers (2)').click()
    await card().screenshot({ path: join(shots, `prompt-${label}.png`) })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${label}: horizontal overflow`)
  }
  await page.setViewportSize({ width: 1440, height: 1100 })
  await page.reload()
  await title.waitFor()

  // Renamed on the way in, installed in the project.
  await page.getByRole('textbox', { name: 'Nom', exact: true }).fill('tax-forms')
  const installed = page.waitForResponse(response => response.url().includes('/skill-installs/') && response.request().method() === 'POST')
  await page.getByRole('button', { name: 'Installer', exact: true }).click()
  const answer = await installed
  assert.ok(answer.ok(), await answer.text())
  await page.getByText('Installé', { exact: true }).waitFor()
  // Answered, it is a line of the thread that opens on what was installed, and where.
  await page.getByRole('button', { name: /^Skill tax-forms proposé par l’agent/ }).click()
  await page.getByText(`Portée projet : disponible dans toutes les conversations de ${project.name}.`).waitFor()
  await page.screenshot({ path: join(shots, 'installed.png') })
  const library = await (await context.request.get(`${base}/api/skill-library?projectId=${project.id}`)).json()
  const skill = library.skills.find(entry => entry.name === 'tax-forms')
  assert.ok(skill)
  assert.equal(skill.projectId, project.id)
  assert.equal(skill.origin?.path, 'skills/pdf-forms')
  await page.getByRole('link', { name: 'Ouvrir le skill' }).click()
  await page.waitForURL(`**/skills/${skill.id}`)

  // A second proposal, declined: nothing written.
  await propose({ repository: 'team/skills', skill: 'changelog', scope: 'global' })
  await page.goto(`${base}/p/${project.id}/c/${conversation.id}`)
  await page.getByText('L’agent propose d’installer le skill changelog').waitFor({ timeout: 15000 })
  await page.getByRole('radio', { name: /^Global/, checked: true }).waitFor()
  const declined = page.waitForResponse(response => response.url().includes('/skill-installs/') && response.request().method() === 'POST')
  await page.getByRole('button', { name: 'Refuser', exact: true }).click()
  assert.ok((await declined).ok())
  await page.getByText('Refusé', { exact: true }).waitFor()
  assert.equal((await (await context.request.get(`${base}/api/skill-library?projectId=${project.id}`)).json()).skills.some(entry => entry.name === 'changelog'), false)

  // A member who neither owns the project nor administers the instance may only decline.
  assert.ok((await context.request.post(`${base}/api/users`, { data: { username: 'sam', displayName: 'Sam', password: 'sillage-member', isAdmin: false } })).ok())
  assert.ok((await context.request.patch(`${base}/api/projects/${project.id}`, { data: { visibility: 'shared' } })).ok())
  const sam = db.prepare('SELECT id FROM users WHERE username = ?').get('sam')
  const seeded = db.prepare('SELECT agent, config FROM conversations WHERE id = ?').get(conversation.id)
  const samConversation = randomUUID()
  db.prepare('INSERT INTO conversations (id, project_id, user_id, title, agent, config, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(samConversation, project.id, sam.id, 'Session de Sam', seeded.agent, seeded.config, 'idle', Date.now(), Date.now())
  await propose({ repository: 'team/skills', skill: 'changelog' }, samConversation)
  const memberContext = await browser.newContext({ locale: 'fr-FR', serviceWorkers: 'block' })
  await memberContext.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
  assert.ok((await memberContext.request.post(`${base}/api/auth/login`, { data: { username: 'sam', password: 'sillage-member' } })).ok())
  await memberContext.request.patch(`${base}/api/me/settings`, { data: { onboarding: { pending: false } } })
  page = await memberContext.newPage()
  page.on('pageerror', error => errors.push(error.message))
  await page.setViewportSize({ width: 1440, height: 1100 })
  await page.goto(`${base}/p/${project.id}/c/${samConversation}`)
  await page.getByText('L’agent propose d’installer le skill changelog').waitFor({ timeout: 15000 })
  await page.getByText('Installer en portée projet revient au propriétaire du projet').waitFor()
  assert.equal(await page.getByRole('button', { name: 'Installer', exact: true }).count(), 0)
  assert.equal(await page.getByRole('radio').count(), 0)
  await page.getByText('L’agent propose d’installer le skill changelog').scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(shots, 'member-prompt.png') })
  const requestId = JSON.parse(db.prepare("SELECT payload FROM events WHERE conversation_id = ? AND type = 'skill_install.requested'").get(samConversation).payload).requestId
  const forced = await memberContext.request.post(`${base}/api/conversations/${samConversation}/skill-installs/${requestId}`, { data: { decision: 'installed', name: 'changelog', scope: 'project' } })
  assert.equal(forced.status(), 403)
  assert.equal((await forced.json()).error.code, 'project_edit_forbidden')
  await memberContext.close()

  assert.deepEqual(errors, [])
  db.close()
  console.log(`skill-install-ui-check: ok — captures in ${shots}`)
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
