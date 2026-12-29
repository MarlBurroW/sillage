import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { createServer as createHttpServer } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// MCP OAuth sign-in: declaring an OAuth server, signing in through a provider's consent and the
// real callback page, the card's state, and signing out. A local fake provider stands in for
// Atlassian (authorization server metadata, dynamic registration, PKCE). Server and Desktop each
// use a disposable database; no real agent is launched.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-mcp-oauth-check-'))
const shots = process.env.MCP_OAUTH_SHOTS ?? await mkdtemp(join(tmpdir(), 'sillage-mcp-oauth-shots-'))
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
  const unit = `sillage-app-mcp-oauth-${name}-${process.pid}`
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

/** Fake provider: metadata without protected resource metadata, like Atlassian, plus a guarded endpoint. */
const challenges = new Map()
const tokens = new Set()
let registrations = 0
const provider = createHttpServer(async (request, response) => {
  const url = new URL(request.url, providerBase)
  let body = ''
  for await (const chunk of request) body += chunk
  const json = (status, value) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)) }
  if (url.pathname === '/.well-known/oauth-authorization-server') {
    return json(200, { issuer: providerBase, authorization_endpoint: `${providerBase}/authorize`, token_endpoint: `${providerBase}/token`, registration_endpoint: `${providerBase}/register`, response_types_supported: ['code'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'] })
  }
  if (url.pathname === '/register') { registrations += 1; return json(201, { ...JSON.parse(body), client_id: `client-${registrations}` }) }
  if (url.pathname === '/authorize') {
    // A consent page the user clicks through, then the redirect the provider would make.
    const code = randomUUID()
    challenges.set(code, url.searchParams.get('code_challenge'))
    const back = new URL(url.searchParams.get('redirect_uri'))
    back.searchParams.set('code', code)
    back.searchParams.set('state', url.searchParams.get('state'))
    response.writeHead(200, { 'content-type': 'text/html' })
    return response.end(`<!doctype html><title>Fake provider</title><a id="allow" href="${back}">Allow</a>`)
  }
  if (url.pathname === '/token') {
    const form = new URLSearchParams(body)
    if (createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') !== challenges.get(form.get('code'))) return json(400, { error: 'invalid_grant' })
    const token = randomUUID()
    tokens.add(token)
    return json(200, { access_token: token, token_type: 'Bearer', expires_in: 3600, refresh_token: randomUUID() })
  }
  response.writeHead(404)
  response.end()
})
provider.listen(0, '127.0.0.1')
await once(provider, 'listening')
const providerBase = `http://127.0.0.1:${provider.address().port}`
/** Opens the form of a server: the button of the page's bar on a computer, « Nouveau serveur », and that of a phone's header. */
const declareServer = (page) => page.locator('main').getByRole('button', { name: /^(Nouveau serveur|Déclarer un serveur)$/ }).first().click()
async function exercise(context, base, profile) {
  page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await context.request.patch(`${base}/api/me/settings`, { data: { onboarding: { pending: false } } })
  for (const [label, viewport] of [['wide', { width: 1920, height: 1080 }], ['phone', { width: 390, height: 844 }]]) {
    const name = `atlassian-${profile}-${label}`
    await page.setViewportSize(viewport)
    await page.goto(`${base}/settings/mcp`)
    await declareServer(page)
    await page.getByRole('textbox', { name: 'Nom', exact: true }).fill(name)
    await page.getByRole('combobox', { name: 'Transport' }).click()
    await page.getByRole('option', { name: 'HTTP', exact: true }).click()
    await page.getByRole('textbox', { name: 'URL' }).fill(`${providerBase}/mcp`)
    await page.getByRole('combobox', { name: 'Authentification' }).click()
    await page.getByRole('option', { name: 'Connexion OAuth' }).click()
    await page.screenshot({ path: join(shots, `${profile}-${label}-form.png`), fullPage: true })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    const created = page.waitForResponse(response => response.url().endsWith('/api/mcp/servers') && response.request().method() === 'POST')
    await page.getByRole('button', { name: 'Déclarer le serveur' }).click()
    const server = await (await created).json()
    assert.deepEqual(server.transport.oauth, {})
    assert.deepEqual(server.transport.headers, {})

    const card = page.locator('li', { has: page.getByText(name, { exact: true }) })
    await card.getByRole('button', { name: 'Se connecter' }).waitFor()
    await page.screenshot({ path: join(shots, `${profile}-${label}-card.png`), fullPage: true })

    // The consent opens in a new tab; the provider sends it back to Sillage's callback page.
    const popupPromise = context.waitForEvent('page')
    await card.getByRole('button', { name: 'Se connecter' }).click()
    const popup = await popupPromise
    await popup.waitForURL(url => url.toString().startsWith(`${providerBase}/authorize`))
    await popup.click('#allow')
    await popup.getByRole('heading', { name: `Connecté à ${name}` }).waitFor()
    await popup.screenshot({ path: join(shots, `${profile}-${label}-callback.png`) })
    await popup.close()

    // Polling brings the state back without a reload.
    await card.getByText('Connecté', { exact: true }).filter({ visible: true }).waitFor({ timeout: 15000 })
    await page.screenshot({ path: join(shots, `${profile}-${label}-connected.png`), fullPage: true })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

    const list = await (await context.request.get(`${base}/api/mcp/servers`)).json()
    assert.ok(list.connections[server.id], 'connection listed')

    await card.getByRole('button', { name: 'Se déconnecter' }).click()
    await card.getByRole('button', { name: 'Se connecter' }).waitFor()
  }
  assert.equal(registrations > 0, true)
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
  await exercise(desktopContext, desktopBase, 'desktop')
  console.log(`mcp-oauth-ui-check: ok — captures in ${shots}`)
} catch (error) {
  await page?.screenshot({ path: join(shots, 'failure.png'), fullPage: true }).catch(() => {})
  console.error(`Screenshots: ${shots}`)
  throw error
} finally {
  await browser?.close()
  provider.close()
  for (const unit of units) { try { execFileSync('systemctl', ['--user', 'stop', unit], { stdio: 'ignore' }) } catch {} }
  for (const child of processes) child.kill()
  await rm(data, { recursive: true, force: true })
}
