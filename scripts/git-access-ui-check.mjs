import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// An agent's request for a git token (`request_git_access`), through a disposable server: the
// tool posts a card, the owner pastes a token there, git's Sillage helper then returns it, and a
// second request for the same host asks to replace it. No CLI enabled: agent calls are written to
// `agent_requests`, as the MCP server does.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const Database = createRequire(join(serverDir, 'package.json'))('better-sqlite3')
const data = await mkdtemp(join(tmpdir(), 'sillage-git-access-check-'))
const shots = process.env.SILLAGE_UI_SHOTS || '/var/tmp/sillage-git-access-shots'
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

async function until(label, check) {
  for (let i = 0; i < 100; i++) {
    const value = await check()
    if (value) return value
    await delay(100)
  }
  throw new Error(`Timed out waiting for ${label}`)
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

  const context = await (browser = await chromium.launch()).newContext({ viewport: { width: 1440, height: 1000 }, locale: 'fr-FR', serviceWorkers: 'block' })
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
    "db.insert(conversations).values({ id: c.id, title: 'Pousser la refonte', projectId: c.projectId, userId: c.userId, agent: 'codex', config: JSON.stringify(DEFAULT_CODEX_CONFIG), status: 'idle', createdAt: Date.now(), updatedAt: Date.now() }).run()",
    'sqlite.close()',
  ].join('\n'), join(data, 'data', 'sillage.db'), JSON.stringify(conversation)], serverDir, env)
  assert.equal((await once(setup, 'exit'))[0], 0, setup.diagnostics)

  // What the MCP server does for `request_git_access`, settled by the daemon's sweep.
  const ask = async (payload) => {
    const id = randomUUID()
    db.prepare('INSERT INTO agent_requests (id, project_id, conversation_id, user_id, kind, payload, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, conversation.projectId, conversation.id, conversation.userId, 'request_git_access', JSON.stringify(payload), Date.now())
    return until('request_git_access to be handled', () => {
      const row = db.prepare('SELECT settled_at, result, is_error FROM agent_requests WHERE id = ?').get(id)
      return row?.settled_at ? row : null
    })
  }
  const helper = (host) => spawnSync(join(data, 'data', 'bin', 'sillage-git-credential'), ['--owner', owner, 'get'], { input: `protocol=https\nhost=${host}\n\n`, encoding: 'utf8' }).stdout

  const ssh = await ask({ remote: 'git@github.com:acme/nimbus.git' })
  assert.equal(ssh.is_error, 1)
  assert.match(ssh.result, /SSH/)
  const asked = await ask({ remote: 'https://github.com/acme/nimbus.git', reason: 'git push refusé : aucun jeton pour github.com' })
  assert.equal(asked.is_error, 0, asked.result)
  assert.equal((await ask({ host: 'gitlab.com' })).is_error, 1, 'one request at a time')
  assert.equal(helper('github.com'), '', 'no token yet')

  const errors = []
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`${base}/p/${project.id}/c/${conversation.id}`)
  const card = page.locator('[data-git-access]').last()
  await card.getByText("L'agent a besoin d'un jeton pour github.com", { exact: true }).waitFor()
  await card.getByText('git push refusé : aucun jeton pour github.com').waitFor()
  // The forge's page opens prefilled with the scopes a push needs.
  assert.equal(await card.locator('[data-git-access-create]').getAttribute('href'), 'https://github.com/settings/tokens/new?scopes=repo,workflow&description=Sillage')
  assert.equal(await card.getByRole('textbox', { name: "Nom d'utilisateur" }).count(), 0, 'GitHub needs no username')
  // Said where the token is typed: the agent never gets it.
  await card.getByText('Chiffré, jamais transmis à l’agent ni au fil', { exact: true }).waitFor()
  // The app's password field: what was pasted can be shown before saving.
  await card.getByRole('button', { name: 'Afficher le mot de passe' }).waitFor()
  await delay(700) // the thread fades cards in
  await page.screenshot({ path: join(shots, 'desktop-request.png') })
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' })
  await mobile.addCookies(await context.cookies())
  await mobile.addInitScript(() => { localStorage.setItem('sillage.locale', 'fr'); localStorage.setItem('sillage.theme', 'dark') })
  const phone = await mobile.newPage()
  phone.setDefaultTimeout(12000)
  phone.on('pageerror', (error) => errors.push(error.message))
  await phone.goto(`${base}/p/${project.id}/c/${conversation.id}`)
  await phone.locator('[data-git-access]').last().getByText('git push refusé : aucun jeton pour github.com').waitFor()
  await delay(700) // the thread fades cards in
  await phone.screenshot({ path: join(shots, 'phone-github.png') })
  await card.locator('[data-git-access-token]').fill('ghp_check_token')
  await card.locator('[data-git-access-token]').press('Enter')
  await card.getByText('Jeton enregistré', { exact: true }).waitFor()
  assert.equal(await card.locator('[data-git-access-token]').count(), 0)
  const listed = (await (await context.request.get(`${base}/api/git-credentials`)).json()).credentials
  assert.deepEqual(listed.map((entry) => [entry.host, entry.username]), [['github.com', 'x-access-token']])
  // git now gets the token from Sillage's helper, as in the session.
  assert.match(helper('github.com'), /^username=x-access-token\npassword=ghp_check_token$/m)
  assert.ok(db.prepare("SELECT 1 FROM events WHERE conversation_id = ? AND type = 'git.access_resolved'").get(conversation.id), 'answered')
  await delay(700) // the thread fades cards in
  await page.screenshot({ path: join(shots, 'desktop-added.png') })

  // A token that exists but lacks a scope: the card asks to replace it; declining tells the agent.
  assert.equal((await ask({ host: 'github.com', reason: 'Le push touche .github/workflows : il faut la portée workflow.' })).is_error, 0)
  const replace = page.locator('[data-git-access]').last()
  await replace.getByText("L'agent a besoin d'un nouveau jeton pour github.com", { exact: true }).waitFor()
  await replace.getByRole('button', { name: 'Refuser', exact: true }).click()
  await replace.getByText('Refusé', { exact: true }).waitFor()
  assert.match(helper('github.com'), /password=ghp_check_token/, 'declining keeps the token')

  // A forge Sillage does not know: the username is asked, and there is no token page to offer.
  assert.equal((await ask({ host: 'git.example.org', reason: 'git fetch refusé' })).is_error, 0)
  const wide = page.locator('[data-git-access]').last()
  await wide.getByText("L'agent a besoin d'un jeton pour git.example.org", { exact: true }).waitFor()
  await wide.scrollIntoViewIfNeeded()
  await delay(700) // the thread fades cards in
  await page.screenshot({ path: join(shots, 'desktop-two-fields.png') })
  const other = phone.locator('[data-git-access]').last()
  await other.getByText("L'agent a besoin d'un jeton pour git.example.org", { exact: true }).waitFor()
  assert.equal(await other.locator('[data-git-access-create]').count(), 0)
  await other.scrollIntoViewIfNeeded()
  const bounds = await other.boundingBox()
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390, 'card fits the phone')
  await delay(700) // the thread fades cards in
  await phone.screenshot({ path: join(shots, 'phone-request.png') })
  await other.getByRole('textbox', { name: "Nom d'utilisateur" }).fill('alex')
  await other.locator('[data-git-access-token]').fill('forge_token')
  await other.locator('[data-git-access-save]').tap()
  await other.getByText('Jeton enregistré', { exact: true }).waitFor()
  assert.match(helper('git.example.org'), /^username=alex\npassword=forge_token$/m)
  await mobile.close()

  assert.deepEqual(errors, [])
  db.close()
  console.log(`git access UI check passed. Screenshots: ${shots}`)
} finally {
  await browser?.close()
  for (const child of processes) child.kill()
  await delay(300)
  await rm(data, { recursive: true, force: true })
}
