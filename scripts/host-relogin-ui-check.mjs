import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// Renewing the host sign-in of Codex, Grok and Copilot from Sillage, on Server and Desktop: each
// CLI's Accounts tab shows a "Host CLI" group with its state and "Sign in again", which runs the
// CLI's device-code login in its own home and shows the code; a turn refused for the host sign-in
// offers the same button. The CLIs are fixtures that print a code as the real ones do (Codex
// 0.172.0 app-server, Grok 1.0.62, Copilot 1.0.120) and write their sign-in once the check
// "confirms" it: the real host sign-ins are never touched. Screenshots go to SHOTS when set.
// Desktop, whose origin guard refuses Vite, serves a production build made first in the scratch
// folder.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const scratch = await mkdtemp(join(tmpdir(), 'sillage-cli-relogin-ui-'))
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
  const file = join(serverDir, `.cli-relogin-check-${process.pid}.mts`)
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

// One fixture for the three CLIs, told apart by SILLAGE_FIXTURE_CLI. A login waits for the file
// `confirm-<cli>` (the user confirming the code in their browser), then writes the sign-in where
// the real CLI would.
const fixture = `#!/usr/bin/env node
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const cli = process.env.SILLAGE_FIXTURE_CLI
const args = process.argv.slice(2)
const confirmed = () => existsSync(join(process.env.SILLAGE_FIXTURE_DIR, 'confirm-' + cli))
const whenConfirmed = (done) => { const timer = setInterval(() => { if (confirmed()) { clearInterval(timer); done() } }, 100) }
if (args[0] === '--version') {
  console.log({ codex: 'codex-cli 0.172.0', grok: 'grok 1.0.62 (fixture) [stable]', copilot: 'GitHub Copilot CLI 1.0.120.' }[cli])
} else if (cli === 'codex' && args[0] === 'app-server') {
  const home = process.env.CODEX_HOME
  const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n')
  let buffer = ''
  process.stdin.on('data', (chunk) => {
    buffer += chunk
    let index
    while ((index = buffer.indexOf('\\n')) >= 0) {
      const message = JSON.parse(buffer.slice(0, index))
      buffer = buffer.slice(index + 1)
      if (message.id === undefined) continue
      if (message.method === 'initialize') send({ id: message.id, result: { userAgent: 'fixture', codexHome: home } })
      else if (message.method === 'account/read') {
        const signedIn = existsSync(join(home, 'auth.json'))
        send({ id: message.id, result: { account: signedIn ? { type: 'chatgpt', email: 'renewed@example.test', planType: 'plus' } : null, requiresOpenaiAuth: true } })
      } else if (message.method === 'account/login/start') {
        send({ id: message.id, result: { type: 'chatgptDeviceCode', loginId: 'l1', verificationUrl: 'https://auth.openai.com/codex/device', userCode: 'CDX1-2345' } })
        whenConfirmed(() => {
          writeFileSync(join(home, 'auth.json'), '{}')
          send({ method: 'account/login/completed', params: { loginId: 'l1', success: true, error: null } })
        })
      } else send({ id: message.id, error: { code: -32601, message: 'not in the fixture' } })
    }
  })
} else if (cli === 'grok' && args[0] === 'login') {
  process.stdout.write('To sign in, open this URL in your browser:\\n\\n  https://accounts.x.ai/oauth2/device?user_code=GRK1-2345\\n\\nConfirm this code in your browser:\\n\\n  GRK1-2345\\n')
  whenConfirmed(() => {
    writeFileSync(join(process.env.GROK_HOME, 'auth.json'), '{}')
    process.stdout.write('\\u2713 Signed in as renewed@example.test\\n', () => process.exit(0))
  })
} else if (cli === 'copilot' && args[0] === 'login') {
  process.stdout.write('To authenticate, visit https://github.com/login/device and enter code CPL1-2345\\nWaiting for authorization...\\n')
  whenConfirmed(() => {
    writeFileSync(join(process.env.COPILOT_HOME, 'config.json'), JSON.stringify({ lastLoggedInUser: { host: 'https://github.com', login: 'renewed-octo' } }))
    process.exit(0)
  })
} else {
  process.stderr.write('not in the fixture: ' + args.join(' ') + '\\n')
  process.exit(2)
}
`

const PAGES = { codex: 'codex?section=accounts', grok: 'grok?section=accounts', copilot: 'copilot?section=accounts' }
const LABELS = { codex: 'Codex', grok: 'Grok Build', copilot: 'GitHub Copilot' }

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
  const homes = { codex: join(dir, 'codex-home'), grok: join(dir, 'grok-home'), copilot: join(dir, 'copilot-home') }
  for (const home of Object.values(homes)) await mkdir(home)
  const binaries = {}
  for (const cli of ['codex', 'grok', 'copilot']) {
    // A wrapper per CLI so that the fixture knows which one it plays.
    binaries[cli] = join(dir, `${cli}-fixture`)
    await writeFile(binaries[cli], `#!/bin/sh\nSILLAGE_FIXTURE_CLI=${cli} exec ${JSON.stringify(process.execPath)} ${JSON.stringify(join(dir, 'fixture.mjs'))} "$@"\n`, { mode: 0o700 })
  }
  await writeFile(join(dir, 'fixture.mjs'), fixture, { mode: 0o700 })
  const config = join(dir, 'config.toml')
  await writeFile(config, ['codex', 'grok', 'copilot'].map((cli) => `[agents.${cli}]\nbinary = ${JSON.stringify(binaries[cli])}\n`).join('') + ['opencode', 'antigravity'].map((kind) => `[agents.${kind}]\nenabled = false\n`).join(''))
  const env = {
    ...process.env, NODE_ENV: 'development', SILLAGE_PORT: String(apiPort), SILLAGE_HOST: '127.0.0.1',
    SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: join(dir, 'data'), SILLAGE_PROFILE: profile,
    SILLAGE_WEB_ROOT: webRoot ?? join(dir, 'web'),
    CODEX_HOME: homes.codex, GROK_HOME: homes.grok, COPILOT_HOME: homes.copilot, SILLAGE_FIXTURE_DIR: dir,
    ...(desktop ? { SILLAGE_HANDSHAKE_FD: '3' } : {}),
  }
  // Copilot would report the server's token variables instead of its home.
  for (const name of ['COPILOT_GITHUB_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN']) delete env[name]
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
  const shot = async (page, name) => {
    if (!process.env.SHOTS) return
    await mkdir(process.env.SHOTS, { recursive: true })
    await page.screenshot({ path: join(process.env.SHOTS, `${profile}-${name}.png`), animations: 'disabled' })
  }

  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))

  // A Codex turn the host sign-in refused offers the fix under the error, as Claude's does.
  const conversations = await (await context.request.get(`${base}/api/conversations`)).json()
  const session = conversations.find((entry) => entry.agent === 'codex' && entry.projectId && entry.isOwner && !entry.archived && !entry.scheduleId)
  assert.ok(session, 'a seeded Codex session')
  await journal(env, session.id, [{
    type: 'error', code: 'codex_host_auth_failed', recoverable: true,
    message: 'unexpected status 401 Unauthorized: Missing bearer or basic authentication in header, url: https://api.openai.com/v1/responses',
  }])
  await page.goto(`${base}/p/${session.projectId}/c/${session.id}`)
  const failure = page.locator('[data-thread-error]').filter({ hasText: 'La connexion de Codex ne fonctionne plus' })
  await failure.waitFor()
  await failure.scrollIntoViewIfNeeded()
  await shot(page, 'thread-error')
  await failure.getByRole('button', { name: 'Se reconnecter', exact: true }).click()
  let dialog = page.getByRole('dialog', { name: 'Reconnecter Codex', exact: true })
  await dialog.getByText('CDX1-2345', { exact: true }).waitFor()
  assert.equal(await dialog.getByRole('link', { name: /Ouvrir la page de connexion/ }).getAttribute('href'), 'https://auth.openai.com/codex/device')
  await shot(page, 'codex-dialog')
  await writeFile(join(dir, 'confirm-codex'), '')
  // The window closes by itself, with a word in the corner.
  await page.getByText('Le CLI est reconnecté', { exact: false }).waitFor()
  await dialog.waitFor({ state: 'hidden' })
  assert.ok(existsSync(join(homes.codex, 'auth.json')), 'Codex wrote its sign-in in the host home')

  for (const cli of ['codex', 'grok', 'copilot']) {
    await page.setViewportSize({ width: 1440, height: 900 })
    // Grok goes through its accounts' address from before each CLI had its page, which must
    // still land on its Accounts tab.
    await page.goto(`${base}/settings/${cli === 'grok' ? 'comptes-grok' : PAGES[cli]}`)
    await page.waitForURL(`${base}/settings/${PAGES[cli]}`)
    await page.getByRole('tab', { name: 'Comptes', exact: true, selected: true }).waitFor()
    await page.getByRole('heading', { name: 'CLI de l’hôte', exact: true }).waitFor()
    const row = page.getByRole('listitem').filter({ hasText: 'Connexion du CLI hôte' })
    if (cli === 'codex') {
      // Signed in above: the row names the account.
      await row.getByText('Connecté', { exact: true }).waitFor()
      await row.getByText('renewed@example.test', { exact: true }).waitFor()
      await shot(page, 'codex-settings-wide')
      continue
    }
    await row.getByText('Déconnecté', { exact: true }).waitFor()
    await shot(page, `${cli}-settings-signed-out`)
    await row.getByRole('button', { name: 'Se reconnecter', exact: true }).click()
    dialog = page.getByRole('dialog', { name: `Reconnecter ${LABELS[cli]}`, exact: true })
    const code = cli === 'grok' ? 'GRK1-2345' : 'CPL1-2345'
    await dialog.getByText(code, { exact: true }).waitFor({ timeout: 15_000 }).catch(async (error) => {
      await page.screenshot({ path: join(process.env.SILLAGE_MEDIA_DIR ?? scratch, `debug-${cli}.png`) })
      throw new Error(`${cli}: ${await dialog.innerText().catch(() => '(no dialog)')} | ${await page.getByRole('dialog').allInnerTexts()}`, { cause: error })
    })
    if (cli === 'copilot') {
      // Phone: the page and the dialog fit; closing it stops the CLI.
      await page.setViewportSize({ width: 390, height: 844 })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      const box = await dialog.boundingBox()
      assert.ok(box.width <= 390 && box.x >= 0, 'the sign-in dialog must fit a phone')
      await shot(page, 'copilot-dialog-phone')
      await dialog.getByRole('button', { name: 'Annuler', exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
      const state = await (await context.request.get(`${base}/api/host-logins/copilot`)).json()
      assert.equal(state.login.state, 'idle', 'cancelled')
      assert.equal(existsSync(join(homes.copilot, 'config.json')), false, 'nothing written on cancel')
      await shot(page, 'copilot-settings-phone')
      // Again, confirmed this time.
      await row.getByRole('button', { name: 'Se reconnecter', exact: true }).click()
      await dialog.getByText(code, { exact: true }).waitFor()
    } else {
      await shot(page, 'grok-dialog')
    }
    await writeFile(join(dir, `confirm-${cli}`), '')
    // Copilot is on a phone by now, where the window stays to say it.
    await (cli === 'copilot' ? dialog : page).getByText('Le CLI est reconnecté', { exact: false }).first().waitFor()
    if (cli === 'copilot') await dialog.getByText('Fermer', { exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await row.getByText('Connecté', { exact: true }).waitFor()
    if (cli === 'copilot') await row.getByText('renewed-octo', { exact: true }).waitFor()
  }

  assert.deepEqual(errors, [])
  await context.close()
  console.log(`OK ${profile}: Codex thread error → device code → signed in; Grok and Copilot from settings; 1440px and 390px.`)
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
