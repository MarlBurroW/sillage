import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { chmod, copyFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { DEMO_LOGIN, disabledAgents, freePort, startStack, translator, waitReady } from './checks/harness.mjs'

// Guided reviews end to end, without a model: a scripted Grok holds each turn open, the check edits
// the files in its place, and publishes the guide through the real MCP server as the reader would.
const root = join(import.meta.dirname, '..')
const web = join(root, 'apps/web')
const stack = await startStack({ server: false, web: 'none' })
const shots = process.env.REVIEW_SHOTS
const wide = { width: 1440, height: 1000 }
const phone = { width: 360, height: 760 }
const errors = []
const active = []

async function until(label, check) {
  for (let i = 0; i < 120; i++) {
    const value = await check()
    if (value) return value
    await delay(100)
  }
  throw new Error(`Timed out waiting for ${label}`)
}

const THROTTLE = [
  'const failures = new Map<string, { count: number; until?: number }>()', '',
  'export function registerFailure(key: string) {', '  const entry = failures.get(key) ?? { count: 0 }', '  entry.count += 1',
  '  if (entry.count >= 5) entry.until = Date.now() + 15 * 60_000', '  failures.set(key, entry)', '}', '',
].join('\n')
const LOGIN = ['export async function login(email: string, password: string) {', '  const user = await verify(email, password)', '  return user', '}', ''].join('\n')

async function instance(profile, webRoot) {
  const desktop = profile === 'desktop'
  const request = desktop ? 'Lock an account after five failed sign-ins.' : 'Bloque un compte après cinq connexions ratées.'
  const dir = join(stack.data, profile)
  const agent = join(dir, 'grok.mjs')
  const home = join(dir, 'home')
  const workspacePath = join(dir, 'nimbus')
  await mkdir(join(home, '.grok/sessions'), { recursive: true })
  await mkdir(join(workspacePath, 'src'), { recursive: true })
  await copyFile(join(root, 'apps/server/test/fixtures/grok-agent.mjs'), agent)
  await chmod(agent, 0o700)
  await writeFile(join(home, '.grok/config.toml'), '[cli]\n')
  const config = join(dir, 'config.toml')
  await writeFile(config, disabledAgents('claude', 'codex', 'opencode', 'antigravity', 'copilot') + `[agents.grok]\nbinary = ${JSON.stringify(agent)}\n`)
  const port = await freePort()
  const data = join(dir, 'data')
  const env = {
    ...stack.env, HOME: home, GROK_HOME: join(home, '.grok'), SILLAGE_PROFILE: profile, SILLAGE_PORT: String(port),
    SILLAGE_WEB_ROOT: webRoot, SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: data, GIT_CONFIG_NOSYSTEM: '1',
    // The reader's prompt quotes the request: its turn is held open too.
    FIXTURE_NAMED_PROMPT: JSON.stringify({ match: request, steps: [
      { wait: 4000 }, { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'OK.' } } },
    ] }),
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.org', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.org',
  }
  delete env.SILLAGE_HANDSHAKE_FD
  if (desktop) env.SILLAGE_HANDSHAKE_FD = '3'
  const server = stack.run(profile, ['--import', 'tsx', 'src/main.ts'], { env, stdio: desktop ? ['pipe', 'pipe', 'pipe', 'pipe'] : 'pipe' })
  const handshake = desktop ? await new Promise((resolve, reject) => {
    let line = ''
    server.stdio[3].on('data', (chunk) => { line += chunk; if (line.includes('\n')) resolve(JSON.parse(line.split('\n')[0])) })
    server.once('exit', () => reject(new Error(server.diagnostics)))
  }) : null
  const baseURL = `http://127.0.0.1:${handshake?.port ?? port}`
  await waitReady(`${baseURL}/api/health`, server)
  if (!desktop) {
    const seed = stack.run('seed', ['--import', 'tsx', 'src/cli/demo-seed.ts'], { env })
    assert.equal((await once(seed, 'exit'))[0], 0, seed.diagnostics)
  }
  const lang = desktop ? 'en' : 'fr'
  const t = translator(lang)
  const context = await stack.browser.newContext({ baseURL, viewport: wide, locale: desktop ? 'en-US' : 'fr-FR', serviceWorkers: 'block' })
  await context.addInitScript((value) => localStorage.setItem('sillage.locale', value), lang)
  if (desktop) await context.addCookies([{ name: 'sillage_session', value: handshake.session, url: baseURL }])
  else await stack.signIn(context, DEMO_LOGIN)
  const page = await context.newPage()
  active.push({ page, profile })
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(12_000)
  const api = async (method, path, body) => {
    const response = await context.request.fetch(path, { method, data: body })
    assert.ok(response.ok(), `${method} ${path} ${response.status()} ${(await response.text()).slice(0, 400)}`)
    return response.status() === 204 ? null : response.json()
  }
  const settings = await api('GET', '/api/me/settings')
  await api('PATCH', '/api/me/settings', {
    interfaceLanguage: lang, onboarding: { ...settings.onboarding, completedAt: Date.now(), pending: false },
    appearance: { ...(settings.appearance ?? { syntax: null, values: {} }), theme: desktop ? 'light' : 'dark' },
  })
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
  git(workspacePath, 'init', '-q', '-b', 'main')
  await writeFile(join(workspacePath, 'src/login.ts'), LOGIN)
  git(workspacePath, 'add', '-A')
  git(workspacePath, 'commit', '-q', '-m', 'Initial')
  const project = await api('POST', '/api/projects', { name: 'Nimbus Mobile', workspacePath, visibility: 'private' })
  const tree = await api('POST', `/api/projects/${project.id}/worktrees`, { name: 'feat/login-throttle' })

  /** One call to the reader's own MCP server, settled by the running daemon. */
  const tool = async (writerId, name, args) => {
    const child = spawn(process.execPath, [join(root, 'apps/server/src/mcp/sillage-mcp.mjs')], {
      env: { ...env, SILLAGE_MCP_DB: join(data, 'sillage.db'), SILLAGE_MCP_PROJECT: project.id, SILLAGE_MCP_CONVERSATION: writerId, SILLAGE_MCP_REVIEW: '1' },
    })
    let out = ''
    child.stdout.on('data', (chunk) => { out += chunk })
    child.stderr.on('data', (chunk) => { child.diagnostics = (child.diagnostics ?? '') + chunk })
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })}\n`)
    await until(`${name} (${child.diagnostics ?? ''})`, () => out.includes('\n'))
    child.kill()
    const { result, error } = JSON.parse(out)
    assert.ok(result && !result.isError, JSON.stringify(result ?? error))
    return result.content[0].text
  }
  const capture = async (name) => {
    await page.evaluate(() => document.fonts.ready)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Layout overflow in ${name}`)
    if (shots) await page.screenshot({ path: join(shots, `${profile}-${name}.png`), animations: 'disabled' })
  }
  const button = (key, scope = page, vars) => scope.getByRole('button', { name: t(key, vars), exact: true })

  // The turn: files change while the agent works.
  const conversation = await api('POST', `/api/projects/${project.id}/conversations`, {
    agent: 'grok', config: settings.agentDefaults.grok, worktreeId: tree.id, title: desktop ? 'Sign-in throttling' : 'Blocage des connexions',
    firstMessage: { clientMessageId: randomUUID(), text: request },
  })
  await until('turn running', async () => (await api('GET', `/api/conversations/${conversation.id}`)).status === 'running')
  await delay(800)
  await writeFile(join(tree.path, 'src/throttle.ts'), THROTTLE)
  await writeFile(join(tree.path, 'src/login.ts'), LOGIN.replace('  const user', '  if (blockedFor(email) > 0) throw tooMany()\n  const user'))
  await writeFile(join(tree.path, 'src/index.ts'), "export * from './throttle'\n")
  await page.goto(`/p/${project.id}/c/${conversation.id}`)

  // Reviewing the turn, from its line in the thread.
  const strip = page.locator('[data-checkpoint]')
  await strip.getByRole('button', { name: t('review.title') }).click()
  const dialog = page.getByRole('dialog', { name: t('review.title') })
  await dialog.waitFor()
  await capture('launch')
  await button('review.launch.action', dialog).click()
  const panel = page.locator('[data-review]')
  await panel.getByRole('status').getByText(t('review.writing')).waitFor()
  await dialog.waitFor({ state: 'hidden' })
  await capture('writing')
  const guides = () => api('GET', `/api/conversations/${conversation.id}/review-guides`)
  const [writing] = await guides()
  assert.deepEqual(writing.files.map((file) => file.path).sort(), ['src/index.ts', 'src/login.ts', 'src/throttle.ts'])
  const writer = await api('GET', `/api/conversations/${writing.writerId}`)
  assert.equal(writer.config.permissionMode, 'default', 'the reader asks before acting, so that Sillage can refuse')
  assert.match(await tool(writing.writerId, 'read_review_change', { path: 'src/login.ts' }), /2 \+ {3}if \(blockedFor/)
  const words = desktop
    ? { core: 'Five failures lock the account for 15 minutes', why: 'Each failure is counted per key; the fifth sets an end date.', eye: 'The counter lives in memory: a restart resets it.', route: 'Sign-in checks the lock first', routeWhy: 'The password is no longer verified while the account is locked.' }
    : { core: 'Cinq échecs bloquent le compte 15 minutes', why: 'Chaque échec est compté par clé ; le cinquième pose une date de fin.', eye: 'Le compteur vit en mémoire : un redémarrage le remet à zéro.', route: 'La connexion consulte le blocage en premier', routeWhy: 'Le mot de passe n’est plus vérifié tant que le compte est bloqué.' }
  const steps = [
    { title: words.core, summary: words.why, attention: words.eye, excerpts: [{ path: 'src/throttle.ts', start: 3, end: 8 }] },
    { title: words.route, summary: words.routeWhy, excerpts: [{ path: 'src/login.ts', start: 1, end: 3 }] },
  ]
  await tool(writing.writerId, 'publish_review_guide', { steps })

  // Published: the panel follows without a reload, the forgotten file has its own step.
  const step = (name) => panel.getByRole('button', { name })
  await step(words.core).waitFor()
  assert.equal(await panel.getByRole('listitem').count(), 3)
  await step(t('review.rest.title')).waitFor()
  assert.equal(await step(words.core).getAttribute('aria-expanded'), 'true')
  await panel.getByText(words.eye).waitFor()
  await until('quoted lines', async () => (await panel.innerText()).includes('entry.count >= 5'))
  assert.ok(!(await panel.innerText()).includes('new Map'), 'only the quoted lines show')
  await capture('ready')
  await button('review.file.whole', panel).click()
  await panel.getByText('new Map').waitFor()
  await button('review.file.excerpt', panel).click()

  // A remark, kept across a reload, then the next step.
  await button('review.remark.on', panel, { line: 6 }).click()
  await panel.getByRole('textbox').fill(desktop ? 'Make the limit configurable.' : 'Rends la limite réglable.')
  await capture('remark')
  await button('review.remark.add', panel).click()
  await button('review.send.one', panel, { count: 1 }).waitFor()
  await button('review.read.mark', panel).click()
  await until('next step open', async () => (await step(words.route).getAttribute('aria-expanded')) === 'true')
  assert.equal(await step(words.core).getAttribute('aria-expanded'), 'false')
  await until('progress saved', async () => (await guides())[0].read.length === 1)
  await until('reader put away', async () => (await api('GET', `/api/conversations/${writing.writerId}`)).archivedAt !== null)
  await page.setViewportSize(phone)
  // The panel becomes a layer of the phone, with an entry in the history: reloaded once it is there.
  await delay(300)
  await page.reload()
  // On a phone, where it would cover the thread, the panel does not come back with a reload.
  await strip.getByRole('button', { name: `${t('review.title')} 1/3` }).click()
  await button('review.send.one', panel, { count: 1 }).waitFor()
  await capture('phone')
  await button('review.remark.on', panel, { line: 2 }).click()
  await panel.getByRole('textbox').fill('OK')
  const box = await panel.getByRole('textbox').boundingBox()
  assert.ok(box.x >= 0 && box.x + box.width <= phone.width, 'the remark fits the phone')
  await capture('phone-remark')
  await button('dialog.cancel', panel).click()
  await button('review.send.one', panel, { count: 1 }).click()
  await button('review.send.one', panel, { count: 1 }).waitFor({ state: 'hidden' })
  await page.setViewportSize(wide)
  await page.reload()
  const sent = page.locator('p, pre').filter({ hasText: desktop ? 'Make the limit configurable.' : 'Rends la limite réglable.' }).first()
  await sent.waitFor()
  await capture('sent')

  // Reviewing the whole branch, from the worktree bar.
  const bar = page.getByRole('region', { name: t('worktrees.conversation.label') })
  await button('review.launch.action', bar).click()
  await button('review.launch.action', dialog).click()
  await panel.getByRole('status').waitFor()
  const branch = (await guides()).find((guide) => guide.target.scope === 'branch')
  assert.deepEqual([branch.branch, branch.base], ['feat/login-throttle', 'main'])
  await tool(branch.writerId, 'publish_review_guide', { steps: [{ ...steps[0], files: ['src/login.ts', 'src/index.ts'] }] })
  await step(words.core).waitFor()
  await writeFile(join(tree.path, 'src/index.ts'), '// moved on\n')
  await button('checkpoint.view.close', panel).click()
  await panel.waitFor({ state: 'hidden' })
  await delay(5_100) // past the detail's freshness: reopening looks at the repository again
  await button('review.open', bar).click()
  await panel.getByText(t('review.stale')).waitFor()
  await capture('stale')

  // A reader that ends without publishing.
  await panel.getByRole('button', { name: t('review.again') }).first().click()
  await button('review.launch.action', dialog).click()
  await panel.getByRole('status').waitFor()
  await panel.getByText(t('review.failed')).waitFor()
  await button('crash.retry', panel).waitFor()
  await capture('failed')

  await api('PATCH', '/api/me/settings', { features: { git: false } })
  await page.reload()
  await strip.waitFor()
  // The settings kept on the device show first, until the server gives this one.
  await strip.getByRole('button', { name: t('review.title') }).waitFor({ state: 'detached' })
  await context.close()
  server.kill('SIGTERM')
  await once(server, 'exit')
  console.log(`OK ${profile}: turn and branch reviews, live guide, remarks sent, stale and failed states, phone and desktop.`)
}

try {
  if (shots) await mkdir(shots, { recursive: true })
  const webRoot = process.env.REVIEW_WEB_ROOT ?? join(stack.data, 'web')
  if (!process.env.REVIEW_WEB_ROOT) {
    const build = stack.run('private web build', [join(web, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', webRoot],
      { cwd: web, env: { ...stack.env, NODE_ENV: 'production' } })
    assert.equal((await once(build, 'exit'))[0], 0, build.diagnostics)
  }
  // One after the other, like the other two-profile checks: each server's timings stay its own.
  for (const profile of process.env.REVIEW_PROFILE ? [process.env.REVIEW_PROFILE] : ['server', 'desktop']) await instance(profile, webRoot)
  assert.deepEqual(errors, [])
} catch (error) {
  console.error(error)
  for (const { page, profile } of active) {
    if (page.isClosed()) continue
    // The other profile may be mid-navigation: its page must not hide the error above.
    if (shots) await page.screenshot({ path: join(shots, `${profile}-failure.png`) }).catch(() => {})
    console.error(profile, (await page.locator('body').innerText().catch(() => '')).slice(-1200))
  }
  for (const child of stack.processes) if (child.diagnostics && child.exitCode === null) console.error(child.diagnostics.slice(-1500))
  throw error
} finally {
  await stack.stop()
}
