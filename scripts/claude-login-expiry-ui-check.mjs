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

// Real HTTP, cookies, notification WebSocket, providers and hooks; only the CLI is a fixture.
// Server runs Vite to exercise its origin-preserving proxy. Desktop, whose origin guard answers
// its own address only, serves a production build made first in the scratch folder.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const scratch = await mkdtemp(join(tmpdir(), 'sillage-host-expiry-ui-'))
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
  const binary = join(dir, 'claude-fixture.mjs')
  const setDate = async (days) => {
    const date = new Date(Date.now() + days * 86_400_000).toISOString()
    await writeFile(statusFile, JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', loginExpiresAt: date, email: 'host@example.test' }))
    return date
  }
  const initialDate = await setDate(9)
  await writeFile(binary, `#!/usr/bin/env node
import { readFileSync } from 'node:fs'
if (process.argv.includes('--version')) console.log('2.1.325 (Claude Code)')
else if (process.argv.slice(2).join(' ') === 'auth status') process.stdout.write(readFileSync(process.env.SILLAGE_FIXTURE_AUTH_STATUS))
`, { mode: 0o700 })
  const config = join(dir, 'config.toml')
  await writeFile(config, `[agents.claude]\nbinary = ${JSON.stringify(binary)}\n` + ['codex', 'opencode', 'grok', 'antigravity', 'copilot'].map((kind) => `[agents.${kind}]\nenabled = false\n`).join(''))
  const env = {
    ...process.env, NODE_ENV: 'development', SILLAGE_PORT: String(apiPort), SILLAGE_HOST: '127.0.0.1',
    SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: join(dir, 'data'), SILLAGE_PROFILE: profile,
    SILLAGE_WEB_ROOT: webRoot ?? join(dir, 'web'),
    CLAUDE_CONFIG_DIR: join(dir, 'empty-claude-home'), SILLAGE_FIXTURE_AUTH_STATUS: statusFile,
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
  const status = await context.request.get(`${base}/api/claude-accounts/host-login`)
  assert.equal(status.status(), 200, await status.text())
  assert.deepEqual(Object.keys(await status.json()).sort(), ['checkedAt', 'email', 'loginExpiresAt', 'state'])
  assert.equal((await status.json()).loginExpiresAt, initialDate)

  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`${base}/settings/claude?section=accounts`)
  await page.getByText('Connexion du CLI hôte', { exact: true }).first().waitFor()
  await page.getByText('Renouvelle la connexion avant que', { exact: false }).waitFor()
  // The host card names the account it is signed into.
  await page.getByText('host@example.test', { exact: true }).waitFor()
  // The warning is a message, not a question: the rail's bell has it unread, and its line in the
  // space opens it in full, which reads it.
  const bell = page.locator('[data-nav-space="notifications"]')
  const bellSays = (label) => page.waitForFunction((expected) => document.querySelector('[data-nav-space="notifications"]')?.getAttribute('aria-label') === expected, `Notifications — ${label}`)
  await bellSays('1 non lue')
  await bell.click()
  const row = page.locator('main [data-notification-row="credentialExpiry"]')
  // Beside the list on a computer, with its buttons at its foot; a page of its own on a phone.
  const message = page.locator('main [data-message-pane], main [data-notification-detail="credentialExpiry"]').first()
  await row.first().getByRole('link').click()
  await message.getByRole('heading', { name: 'Connexion Claude à renouveler', exact: true }).waitFor()
  await bellSays('Rien de nouveau')
  await message.getByRole('link', { name: 'Voir les comptes de Claude Code', exact: true }).click()
  await page.waitForURL(`${base}/settings/claude?section=accounts`)
  await page.getByRole('button', { name: 'Ajouter un compte', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Nouveau compte', exact: true })
  await dialog.waitFor()
  await dialog.getByRole('textbox', { name: 'Nom', exact: true }).waitFor()
  await dialog.getByRole('button', { name: 'Annuler', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })

  // Read on the server: a reload keeps the bell quiet…
  const reloaded = page.waitForResponse((response) => response.url().includes('/api/notifications/inbox'))
  await page.goto(`${base}/settings/claude?section=accounts`)
  await reloaded
  await bellSays('Rien de nouveau')
  // …and the message stays in the list, its button landing on the accounts page with the sign-in
  // already started.
  await bell.click()
  await row.first().getByRole('link').click()
  await message.getByRole('button', { name: 'Se reconnecter', exact: true }).click()
  const signIn = page.getByRole('dialog', { name: 'Reconnecter le CLI Claude' })
  await signIn.waitFor()
  assert.equal(new URL(page.url()).pathname, '/settings/claude')
  assert.equal(new URL(page.url()).searchParams.get('section'), 'accounts')
  assert.equal(new URL(page.url()).searchParams.get('reconnect'), null, 'Started once: a reload starts nothing')
  // The sign-in of this fixture succeeds at once: its window may close by itself under the pointer.
  await signIn.getByRole('button', { name: /^(Annuler|Fermer)$/ }).first().click({ timeout: 5000 }).catch(() => {})
  await signIn.waitFor({ state: 'hidden' })
  // Outside the dialog, which hides the page from assistive technology while it is open.
  await page.getByRole('tab', { name: 'Comptes', exact: true, selected: true }).waitFor()
  // The address from before each CLI had its page (/settings/comptes-claude?reconnect=1) is checked
  // by cli-settings-ui-check, whose route refuses the sign-in. Not here: this fixture's sign-in
  // succeeds at once, refreshing the host status and releasing its runners, and a second one raced
  // the session preview below.

  // With an extra account, a session preview says which account it runs on, the CLI sign-in by its address.
  await context.route('**/api/claude-accounts', (route) => route.fulfill({ json: { accounts: [{ id: 'acc-pro', label: 'pro', kind: 'oauth', createdAt: 1, updatedAt: 1 }] } }))
  const conversations = await (await context.request.get(`${base}/api/conversations`)).json()
  const session = conversations.find((entry) => entry.agent === 'claude' && entry.projectId && entry.isOwner && !entry.archived && !entry.scheduleId)
  assert.ok(session, 'a seeded Claude session')
  await page.goto(`${base}/p/${session.projectId}/c/${session.id}`)
  const sessionRow = page.locator(`[data-sidebar-session="${session.id}"]`)
  const preview = page.locator('.session-preview-popover')
  // The page just opened: a list still arriving moves the row from under the pointer, and its key only answers there.
  for (let left = 4; !await preview.isVisible(); left -= 1) {
    await sessionRow.hover()
    await sessionRow.locator('[data-session-details]').click({ timeout: 3_000 }).catch((error) => { if (left === 0) throw error })
    await preview.waitFor({ timeout: 2_000 }).catch((error) => { if (left === 0) throw error })
  }
  await preview.locator('[data-preview-account]').getByText('host@example.test', { exact: true }).waitFor().catch(async (error) => {
    throw new Error(`the preview says: ${await preview.allInnerTexts()}`, { cause: error })
  })
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${profile}-preview-account.png`), animations: 'disabled' })
  await page.keyboard.press('Escape')
  // The account setting names the CLI sign-in by its address too.
  await page.getByRole('button', { name: /^Réglages de la conversation/ }).click()
  const settings = page.getByRole('dialog', { name: 'Réglages de la conversation' })
  await settings.getByText('host@example.test', { exact: true }).first().waitFor()
  await page.keyboard.press('Escape')
  await settings.waitFor({ state: 'hidden' })
  await context.unroute('**/api/claude-accounts')

  await page.goto(`${base}/settings/claude?section=accounts`)
  await page.getByText('Connexion du CLI hôte', { exact: true }).first().waitFor()

  // A new native expiry causes a real server notification, delivered over /api/ws.
  await setDate(2)
  await page.getByRole('button', { name: 'Revérifier la connexion de l’hôte', exact: true }).click()
  await page.getByText('Renouvelle la connexion maintenant', { exact: false }).waitFor()
  await page.getByRole('button', { name: 'Voir les comptes de Claude Code', exact: true }).waitFor()
  // The toast carries the notification's own button beside the page link.
  await page.getByRole('status').getByRole('button', { name: 'Se reconnecter', exact: true }).waitFor()
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${profile}-expiry-toast.png`), animations: 'disabled' })
  await page.getByRole('button', { name: 'Voir les comptes de Claude Code', exact: true }).click()
  // …and comes back unread once the expiry gets closer, a new message beside the read one.
  await bellSays('1 non lue')
  await bell.click()
  await row.nth(1).waitFor()
  assert.equal(await row.count(), 2)
  await row.first().getByRole('link').click()
  await message.getByRole('heading', { name: 'Connexion Claude à renouveler', exact: true }).waitFor()
  await message.getByRole('link', { name: 'Voir les comptes de Claude Code', exact: true }).click()
  await page.getByText('Connexion du CLI hôte', { exact: true }).first().waitFor()
  if (process.env.SHOTS) {
    await mkdir(process.env.SHOTS, { recursive: true })
    await page.screenshot({ path: join(process.env.SHOTS, `${profile}-host-expiry-wide.png`), animations: 'disabled' })
  }

  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.getByRole('button', { name: 'Ajouter un compte', exact: true }).click()
  await dialog.waitFor()
  const box = await dialog.boundingBox()
  assert.ok(box.width <= 390 && box.x >= 0, 'the account flow must fit a phone')
  await dialog.getByRole('button', { name: 'Annuler', exact: true }).click()
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${profile}-host-expiry-phone.png`), animations: 'disabled' })

  // Reconnecting updates the date and settles the warning.
  await setDate(30)
  await page.getByRole('button', { name: 'Revérifier la connexion de l’hôte', exact: true }).click()
  await page.getByText('Renouvelle la connexion maintenant', { exact: false }).waitFor({ state: 'hidden' })
  // The bell belongs to the rail, which a phone does not have: its bottom bar is checked below.
  await page.setViewportSize({ width: 1440, height: 900 })
  await bellSays('Rien de nouveau')
  await page.setViewportSize({ width: 390, height: 844 })
  // The settings say what alerts the account in both editions; only Server, which has push, adds
  // the devices tab.
  await page.goto(`${base}/settings/notifications`)
  await page.getByRole('switch', { name: 'Expiration de la connexion du CLI : Dans Sillage', exact: true }).waitFor()
  // A device column only where pushes exist.
  assert.equal(await page.getByRole('switch', { name: 'Expiration de la connexion du CLI : Appareils', exact: true }).count(), profile === 'desktop' ? 0 : 1)
  await page.locator('[data-alert-place="messages"]').getByText('Dans Notifications', { exact: true }).waitFor()
  assert.equal(await page.getByRole('tab', { name: 'Appareils', exact: true }).count(), profile === 'desktop' ? 0 : 1)
  // A phone gets the list as a page; the message says the renewal settled it.
  await page.goto(`${base}/notifications`)
  await page.locator('[data-bottom-bar-root]').getByRole('link', { name: 'Notifications', exact: true }).waitFor()
  await page.locator('main [data-notification-row="credentialExpiry"]').first().click()
  await message.getByText('Résolue', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'the message fits a phone')
  assert.deepEqual(errors, [])
  await context.close()
  console.log(`OK ${profile}: actual CLI fixture, admin status, Notifications (bell, message, read state, list), notification WebSocket, account dialog, renewal, 1440px and 390px.`)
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
