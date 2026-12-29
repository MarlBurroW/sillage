import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// Renewing the host Claude sign-in from Sillage, on Server and Desktop: the settings card and the
// thread error both open the guided dialog, a refused code brings a new link, a good one updates
// the card. The CLI is a fixture answering `auth status` and `auth login` as 2.1.334 does: the
// real host sign-in is never touched. The thread error is journaled directly, as a refused turn
// would leave it. Screenshots go to SHOTS when set. Desktop, whose origin guard refuses Vite,
// serves a production build made first in the scratch folder.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const scratch = await mkdtemp(join(tmpdir(), 'sillage-host-relogin-ui-'))
const children = []
let browser

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  await new Promise((resolve) => server.close(resolve))
  return port
}

function run(args, cwd, env, stdio = 'pipe') {
  const child = spawn(process.execPath, args, { cwd, env, stdio })
  children.push(child)
  child.diagnostics = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { child.diagnostics = (child.diagnostics + chunk).slice(-6000) })
  return child
}

async function ready(url, child) {
  for (let i = 0; i < 200; i++) {
    if (child.exitCode !== null) throw new Error(child.diagnostics)
    if (await fetch(url).then((response) => response.ok).catch(() => false)) return
    await delay(100)
  }
  throw new Error(`Fixture did not start: ${child.diagnostics}`)
}

/** Appends journal events from a second process on the same database, as a runner would. */
async function journal(env, conversationId, events) {
  const file = join(serverDir, `.host-relogin-check-${process.pid}.mts`)
  await writeFile(file, `
    import { openDatabase } from '@sillage/db'
    import { EventLog } from './src/events/event-log.js'
    const { db, sqlite } = openDatabase(${JSON.stringify(join(env.SILLAGE_DATA_DIR, 'sillage.db'))})
    const log = new EventLog(db)
    for (const event of ${JSON.stringify(events)}) log.append(${JSON.stringify(conversationId)}, event)
    sqlite.close()
  `)
  try {
    const child = run(['--import', 'tsx', file], serverDir, env)
    const [code] = await once(child, 'exit')
    assert.equal(code, 0, child.diagnostics)
  } finally {
    await rm(file, { force: true })
  }
}

const fixture = `#!/usr/bin/env node
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
const args = process.argv.slice(2).join(' ')
const statusFile = process.env.SILLAGE_FIXTURE_AUTH_STATUS
if (args === '--version') console.log('2.1.334 (Claude Code)')
else if (args === 'auth status') process.stdout.write(readFileSync(statusFile))
else if (args === 'auth login --claudeai') {
  appendFileSync(process.env.SILLAGE_FIXTURE_LOGIN_LOG, JSON.stringify({ configDir: process.env.CLAUDE_CONFIG_DIR ?? null }) + '\\n')
  const url = 'https://claude.ai/oauth/authorize?flow' + process.pid
  process.stdout.write("Opening browser to sign in…\\r\\nIf the browser didn't open, visit:\\r\\n\\x1b]8;;" + url + '\\x07' + url + '\\x1b]8;;\\x07\\r\\nPaste code here if prompted > ')
  let input = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (chunk) => {
    input += chunk
    const line = /^([^\\r\\n]*)[\\r\\n]/.exec(input)
    if (!line) return
    process.stdout.write('\\r\\nSigning in…\\r\\n')
    if (line[1] !== 'good-code') {
      process.stderr.write("Couldn't log in: That code wasn't accepted. Sign in again to get a new code.\\r\\n", () => process.exit(1))
      return
    }
    const renewed = new Date(Date.now() + 30 * 86400000).toISOString()
    writeFileSync(statusFile, JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', loginExpiresAt: renewed, email: 'renewed@example.test' }))
    process.stdout.write('Login successful.\\r\\n', () => process.exit(0))
  })
}
`

/**
 * The current sources built for the desktop profile, in the scratch folder: never apps/web/dist,
 * which may predate them and which other checks may be serving.
 */
async function buildWeb() {
  const outDir = join(scratch, 'web-dist')
  const build = run([join(webDir, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', outDir], webDir, { ...process.env, NODE_ENV: 'production' })
  const [code] = await once(build, 'exit')
  assert.equal(code, 0, build.diagnostics)
  return outDir
}

async function check(profile, webRoot) {
  const desktop = profile === 'desktop'
  const dir = join(scratch, profile)
  await mkdir(dir)
  const apiPort = await freePort()
  const webPort = await freePort()
  const statusFile = join(dir, 'status.json')
  const loginLog = join(dir, 'logins.jsonl')
  const binary = join(dir, 'claude-fixture.mjs')
  // Signed out: the turn below failed for it.
  await writeFile(statusFile, JSON.stringify({ loggedIn: false }))
  await writeFile(loginLog, '')
  await writeFile(binary, fixture, { mode: 0o700 })
  const config = join(dir, 'config.toml')
  await writeFile(config, `[agents.claude]\nbinary = ${JSON.stringify(binary)}\n` + ['codex', 'opencode', 'grok', 'antigravity', 'copilot'].map((kind) => `[agents.${kind}]\nenabled = false\n`).join(''))
  const env = {
    ...process.env, NODE_ENV: 'development', SILLAGE_PORT: String(apiPort), SILLAGE_HOST: '127.0.0.1',
    SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: join(dir, 'data'), SILLAGE_PROFILE: profile,
    SILLAGE_WEB_ROOT: webRoot ?? join(dir, 'web'),
    CLAUDE_CONFIG_DIR: join(dir, 'empty-claude-home'), SILLAGE_FIXTURE_AUTH_STATUS: statusFile, SILLAGE_FIXTURE_LOGIN_LOG: loginLog,
    ...(desktop ? { SILLAGE_HANDSHAKE_FD: '3' } : {}),
  }
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  const [seedCode] = await once(seed, 'exit')
  assert.equal(seedCode, 0, seed.diagnostics)
  const server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env, desktop ? ['pipe', 'pipe', 'pipe', 'pipe'] : 'pipe')
  const handshake = desktop ? new Promise((resolve, reject) => {
    let received = ''
    server.stdio[3].on('data', (chunk) => {
      received += chunk
      if (received.includes('\n')) resolve(JSON.parse(received.split('\n')[0]))
    })
    server.once('exit', () => reject(new Error(server.diagnostics)))
  }) : null
  const base = `http://127.0.0.1:${desktop ? apiPort : webPort}`
  const vite = desktop ? null : run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  await Promise.all([ready(`http://127.0.0.1:${apiPort}/api/health`, server), ...(vite ? [ready(base, vite)] : [])])
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR', serviceWorkers: 'block' })
  await context.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
  if (desktop) await context.addCookies([{ name: 'sillage_session', value: (await handshake).session, url: base }])
  else assert.ok((await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())

  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))

  // A turn the host sign-in refused offers the fix right under the error.
  const conversations = await (await context.request.get(`${base}/api/conversations`)).json()
  const session = conversations.find((entry) => entry.agent === 'claude' && entry.projectId && entry.isOwner && !entry.archived && !entry.scheduleId)
  assert.ok(session, 'a seeded Claude session')
  await journal(env, session.id, [{
    type: 'error', code: 'claude_host_auth_failed', recoverable: true,
    message: 'Failed to authenticate: OAuth session expired and could not be refreshed',
  }])
  await page.goto(`${base}/p/${session.projectId}/c/${session.id}`)
  const failure = page.locator('[data-thread-error]').filter({ hasText: 'La connexion Claude ne fonctionne plus' })
  await failure.waitFor()
  await failure.getByText('OAuth session expired', { exact: false }).waitFor()
  await failure.scrollIntoViewIfNeeded()
  if (process.env.SHOTS) {
    await mkdir(process.env.SHOTS, { recursive: true })
    await page.screenshot({ path: join(process.env.SHOTS, `${profile}-thread-error.png`), animations: 'disabled' })
  }
  await failure.getByRole('button', { name: 'Se reconnecter', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Reconnecter le CLI Claude', exact: true })
  await dialog.waitFor()
  const link = dialog.getByRole('link', { name: /Ouvrir la page d'autorisation/ })
  await link.waitFor()
  const firstUrl = await link.getAttribute('href')
  assert.match(firstUrl, /^https:\/\/claude\.ai\/oauth\/authorize\?flow\d+$/)
  // A wrong code: the CLI exits, a fresh one brings a new link.
  await dialog.getByRole('textbox', { name: 'Colle ce code', exact: true }).fill('bad-code')
  await dialog.getByRole('button', { name: 'Valider le code', exact: true }).click()
  await dialog.getByText('Code refusé. Le lien ci-dessus est nouveau', { exact: false }).waitFor()
  await dialog.getByRole('button', { name: 'Ses dernières lignes de sortie', exact: true }).click()
  await dialog.getByText("That code wasn't accepted", { exact: false }).waitFor()
  assert.notEqual(await link.getAttribute('href'), firstUrl)
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${profile}-dialog-refused.png`), animations: 'disabled' })
  await dialog.getByRole('textbox', { name: 'Colle ce code', exact: true }).fill('good-code')
  await dialog.getByRole('button', { name: 'Valider le code', exact: true }).click()
  // The window closes by itself, with a word in the corner.
  await page.getByText('Le CLI est reconnecté', { exact: false }).waitFor()
  await dialog.waitFor({ state: 'hidden' })

  const logins = (await readFile(loginLog, 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
  assert.equal(logins.length, 2, 'one CLI per link')
  // The server's own CLAUDE_CONFIG_DIR passes through untouched: no disposable directory for the host.
  for (const login of logins) assert.equal(login.configDir, env.CLAUDE_CONFIG_DIR)

  // The settings card reads the new sign-in at once, not after the five-minute cache.
  await page.goto(`${base}/settings/claude?section=accounts`)
  await page.getByRole('heading', { name: 'CLI de l’hôte', exact: true }).waitFor()
  await page.getByText('Connexion du CLI hôte', { exact: true }).waitFor()
  await page.getByText('renewed@example.test', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Se reconnecter', exact: true }).waitFor()
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${profile}-settings-wide.png`), animations: 'disabled' })

  // Phone: the card and the dialog fit; cancelling stops the CLI.
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.getByRole('button', { name: 'Se reconnecter', exact: true }).click()
  await dialog.waitFor()
  await link.waitFor()
  const box = await dialog.boundingBox()
  assert.ok(box.width <= 390 && box.x >= 0, 'the sign-in dialog must fit a phone')
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${profile}-dialog-phone.png`), animations: 'disabled' })
  await dialog.getByRole('button', { name: 'Annuler', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })

  assert.deepEqual(errors, [])
  await context.close()
  console.log(`OK ${profile}: thread error → dialog, refused code → new link, success → card refreshed, 1440px and 390px.`)
}

try {
  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })
  await check('server')
  await check('desktop', await buildWeb())
} finally {
  await browser?.close()
  await Promise.all(children.map(async (child) => {
    if (child.exitCode !== null) return
    const stopped = once(child, 'exit')
    child.kill('SIGTERM')
    const timer = setTimeout(() => child.kill('SIGKILL'), 3000)
    await stopped
    clearTimeout(timer)
  }))
  await rm(scratch, { recursive: true, force: true })
}
