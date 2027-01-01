import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { t } from './checks/harness.mjs'
import { hasToolbarAction, railOffers } from './checks/toolbar.mjs'

// The welcome conversation (card 285) on a disposable server. Claude is a fake CLI written below:
// it answers each message with one line and asks to run a shell command, which the welcome policy
// must refuse without a permission card. The agent's tool calls are written to `agent_requests`,
// as the MCP server does, and settled by the daemon's sweep.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const require = createRequire(join(serverDir, 'package.json'))
const Database = require('better-sqlite3')
const { tsImport } = await import(pathToFileURL(require.resolve('tsx/esm/api')).href)
const { FEATURE_IDS, featureExists, featureOn } = await tsImport('../packages/protocol/src/features.ts', import.meta.url)
const data = await mkdtemp(join(tmpdir(), 'sillage-welcome-check-'))
const shots = process.env.SILLAGE_UI_SHOTS || '/var/tmp/sillage-welcome-shots'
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
  for (let i = 0; i < 150; i++) {
    const value = await check()
    if (value) return value
    await delay(100)
  }
  throw new Error(`Timed out waiting for ${label}`)
}

/** Speaks the SDK's stream-json well enough for one turn per message; every line it reads is traced. */
const FAKE_CLAUDE = (trace) => `#!${process.execPath}
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const trace = (message) => appendFileSync(${JSON.stringify(trace)}, JSON.stringify(message) + '\\n')
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.351 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'api-key' })); process.exit(0) }
trace({ type: 'launch', args })
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n')
const session = 'welcome-fixture'
let turn = 0
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line)
  trace(message)
  if (message.type === 'control_request') {
    // Like 2.1.327+: what initialize carries is confirmed, or the SDK ends the session.
    const extra = message.request.subtype === 'initialize' ? { settings_applied: true, mcp_servers_applied: true }
      : message.request.subtype === 'get_context_usage' ? { totalTokens: 1200, maxTokens: 200000, percentage: 0.6 } : {}
    send({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id,
      response: { commands: [], models: [], agents: [], mcpServers: [], added: [], removed: [], errors: {}, ...extra } } })
  } else if (message.type === 'user') {
    turn += 1
    send({ type: 'system', subtype: 'init', uuid: 'init-' + turn, session_id: session, permissionMode: 'default', cwd: process.cwd(), tools: ['Bash'], model: 'claude-fixture', mcp_servers: [], slash_commands: [] })
    // Outside Sillage's tools: the welcome policy answers before any card shows.
    send({ type: 'control_request', request_id: 'shell-' + turn, request: { subtype: 'can_use_tool', tool_name: 'Bash', tool_use_id: 'tool-' + turn, input: { command: 'ls ~' } } })
    send({ type: 'assistant', parent_tool_use_id: null, session_id: session, uuid: 'a-' + turn,
      message: { id: 'msg-' + turn, model: 'claude-fixture', role: 'assistant', content: [{ type: 'thinking', thinking: 'Je regarde ce qu’il a choisi.', signature: 'fixture' }, { type: 'tool_use', id: 'toolu-' + turn, name: 'mcp__sillage__read_guide', input: { page: 'features' } }, { type: 'text', text: 'Parfait, on continue.' }], usage: { input_tokens: 1, output_tokens: 4, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } })
    send({ type: 'result', subtype: 'success', is_error: false, result: 'Parfait, on continue.', session_id: session, uuid: 'r-' + turn, total_cost_usd: 0, num_turns: 1, duration_ms: 1, usage: { input_tokens: 1, output_tokens: 4, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } })
  }
}
`

/** Installed and nothing more: with two CLIs, About lets the person pick the welcome conversation's. */
const FAKE_CODEX = `#!${process.execPath}
if (process.argv.includes('--version')) { console.log('codex-cli 0.178.0'); process.exit(0) }
process.exit(1)
`

try {
  await mkdir(shots, { recursive: true })
  const apiPort = await freePort()
  const webPort = await freePort()
  const traceFile = join(data, 'claude-trace.jsonl')
  const fakeClaude = join(data, 'claude')
  await writeFile(fakeClaude, FAKE_CLAUDE(traceFile))
  await chmod(fakeClaude, 0o755)
  const fakeCodex = join(data, 'codex')
  await writeFile(fakeCodex, FAKE_CODEX)
  await chmod(fakeCodex, 0o755)
  const config = join(data, 'config.toml')
  await writeFile(config, `[agents.claude]\nbinary = ${JSON.stringify(fakeClaude)}\n[agents.codex]\nbinary = ${JSON.stringify(fakeCodex)}\n`
    + ['opencode', 'grok', 'antigravity', 'copilot'].map((agent) => `[agents.${agent}]\nenabled = false\n`).join(''))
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
  await context.addInitScript(() => { localStorage.setItem('sillage.locale', 'fr') })
  assert.ok((await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())
  const settings = await (await context.request.get(`${base}/api/me/settings`)).json()
  // No post-update window over the conversation.
  assert.ok((await context.request.patch(`${base}/api/me/settings`, { data: {
    whatsNew: { lastSeenVersion: null, showAfterUpdate: false },
    onboarding: { ...settings.onboarding, pending: false },
    appearance: { theme: 'light', syntax: null, values: {} },
  } })).ok())
  const userId = (await (await context.request.get(`${base}/api/auth/me`)).json()).id

  const errors = []
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', (error) => errors.push(error.message))

  // About › the welcome conversation opens with Sillage's greeting and its first question. Two CLIs
  // are installed: the person picks the one it runs on, the last one they used first.
  await page.goto(`${base}/settings/a-propos`)
  const welcomeCli = page.getByRole('combobox', { name: 'CLI de la discussion de bienvenue' })
  await welcomeCli.click()
  assert.deepEqual((await page.getByRole('option').allTextContents()).map((text) => text.trim()).sort(), ['Claude Code', 'Codex'])
  await page.getByRole('option', { name: 'Claude Code' }).click()
  const startWelcome = page.locator('[data-start-welcome]')
  assert.equal(await startWelcome.getAttribute('aria-label'), 'Ouvrir la discussion de bienvenue avec Claude Code')
  await startWelcome.scrollIntoViewIfNeeded()
  await delay(300)
  await page.screenshot({ path: join(shots, 'desktop-0-about.png') })
  await startWelcome.click()
  await page.waitForURL(/\/discussions\//)
  const conversationId = page.url().split('/discussions/')[1].split(/[/?#]/)[0]
  await page.locator('[data-welcome-greeting]').getByText('Bienvenue dans Sillage !').waitFor()
  const profile = page.locator('[data-welcome-card="profile"]')
  await profile.getByText('Où en es-tu avec la technique ?').waitFor()
  await delay(700) // the thread fades cards in
  await page.screenshot({ path: join(shots, 'desktop-1-opening.png') })
  const db = new Database(join(data, 'data', 'sillage.db'))
  const row = db.prepare('SELECT welcome, project_id AS projectId, status, config FROM conversations WHERE id = ?').get(conversationId)
  assert.deepEqual({ welcome: row.welcome, projectId: row.projectId, mode: JSON.parse(row.config).permissionMode }, { welcome: 1, projectId: null, mode: 'manual' })
  // Sillage probes the CLI on its own (catalog, usage, sandbox); the conversation itself waits.
  const sentToCli = async () => (await readFile(traceFile, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean)
    .map((line) => JSON.parse(line)).filter((message) => message.type === 'user')
  assert.deepEqual(await sentToCli(), [], 'no turn before the first answer')
  assert.equal(row.status, 'idle')

  // Without a profile, everything is on; the answer presets the interface without a word. The rail
  // offers them in view or in its « More », as the account keeps them.
  await railOffers(page, 'radio').waitFor()
  await railOffers(page, 'benchmarks').waitFor()

  // One click answers: the person's words go to the agent, which starts.
  await profile.getByText('Je suis à l’aise avec la technique', { exact: true }).click()
  await page.getByText('Je suis à l’aise avec la technique : je ne code pas, mais les réglages ne me font pas peur.').first().waitFor()
  await profile.getByText('Fait', { exact: true }).waitFor()
  // A technical person's preset leaves the radio and the benchmarks out.
  await railOffers(page, 'radio').waitFor({ state: 'detached' })
  await railOffers(page, 'benchmarks').waitFor({ state: 'detached' })
  await page.getByText('Parfait, on continue.').first().waitFor({ timeout: 30000 })
  const refusal = await until('the shell request to be answered', async () => (await readFile(traceFile, 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
    .find((message) => message.type === 'control_response' && message.response?.request_id === 'shell-1'))
  assert.equal(refusal.response.response?.behavior, 'deny', JSON.stringify(refusal))
  const [first] = await sentToCli()
  assert.ok(first, 'the answer reached the CLI')
  assert.doesNotMatch(JSON.stringify(first), /browser/i, 'no browser in the welcome conversation')
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM events WHERE conversation_id = ? AND type = 'permission.requested'").get(conversationId).n, 0, 'no permission card')
  assert.equal(await page.locator('[data-permission-card], [data-request-card="permission"]').count(), 0)
  // What the agent says, not how it works: its reasoning and the call it made stay in the journal,
  // out of the thread, and the composer shows no model, effort, context or status line.
  const journaled = db.prepare("SELECT type, payload FROM events WHERE conversation_id = ? AND type IN ('message.completed', 'tool.started')").all(conversationId)
  assert.ok(journaled.some((event) => event.type === 'tool.started'), 'the fixture called a tool')
  assert.ok(journaled.some((event) => event.type === 'message.completed' && event.payload.includes('"thinking"')), 'the fixture reasoned')
  assert.equal(await page.locator('.sg-thinking, [data-tool-id], [data-tool-sequence]').count(), 0, 'no reasoning or tool call in the welcome thread')
  assert.equal(await page.locator('[data-status-bar]:visible').count(), 0, 'no status line')
  assert.equal(await page.getByRole('button', { name: /^Réglages de la conversation/ }).count(), 0, 'no model or effort')
  assert.equal(await page.locator('[data-tour="composer"]').getByText(/^\d+\s?%$/).count(), 0, 'no context gauge')
  // The header keeps to the path too (third audit): nothing to share, hand over or summarize, and a
  // project starts from the recap's short form rather than from this discussion.
  const toolbar = page.locator('[data-conversation-toolbar]')
  await toolbar.getByRole('button', { name: 'Créer un projet' }).waitFor()
  for (const label of ['Exporter et partager', 'Continuer dans un autre CLI...', 'Compacter le contexte']) {
    assert.equal(await hasToolbarAction(page, label), false, label)
  }
  const headerPage = await context.newPage()
  headerPage.on('pageerror', (error) => errors.push(error.message))
  await headerPage.goto(`${base}/discussions/${conversationId}`)
  await headerPage.locator('[data-conversation-toolbar]').getByRole('button', { name: 'Créer un projet' }).click()
  await headerPage.waitForURL(/\/projects\/new$/)
  await headerPage.getByLabel('Nom du projet', { exact: true }).waitFor()
  await headerPage.close()

  // An event as the daemon would have journaled it; the page reads it on its next load.
  const appendEvent = (event) => db.transaction(() => {
    const { lastSeq } = db.prepare('SELECT last_seq AS lastSeq FROM conversations WHERE id = ?').get(conversationId)
    db.prepare('INSERT INTO events (conversation_id, seq, ts, type, payload) VALUES (?, ?, ?, ?, ?)').run(conversationId, lastSeq + 1, Date.now(), event.type, JSON.stringify(event))
    db.prepare('UPDATE conversations SET last_seq = ? WHERE id = ?').run(lastSeq + 1, conversationId)
  })()

  // What the MCP server does for the agent's tools, settled by the daemon's sweep.
  const callIn = async (conversation, user, kind, payload) => {
    const id = randomUUID()
    db.prepare('INSERT INTO agent_requests (id, project_id, conversation_id, user_id, kind, payload, created_at) VALUES (?, NULL, ?, ?, ?, ?, ?)')
      .run(id, conversation, user, kind, JSON.stringify(payload), Date.now())
    return until(`${kind} to be handled`, () => {
      const settled = db.prepare('SELECT settled_at, result, is_error FROM agent_requests WHERE id = ?').get(id)
      return settled?.settled_at ? settled : null
    })
  }
  const call = (kind, payload) => callIn(conversationId, userId, kind, payload)

  // Appearance: chosen on the card, live, then said to the agent.
  assert.equal((await call('show_welcome_card', { card: 'appearance' })).is_error, 0)
  const appearance = page.locator('[data-welcome-card="appearance"]')
  await appearance.getByText('Choisis l’apparence de Sillage').waitFor()
  await appearance.getByRole('button', { name: 'Sombre', exact: true }).click()
  await until('the dark theme', () => page.evaluate(() => document.documentElement.dataset.theme === 'dark'))
  await delay(700)
  await page.screenshot({ path: join(shots, 'desktop-2-appearance.png') })
  await appearance.locator('[data-welcome-confirm]').click()
  await page.getByText(/^Apparence : thème Sombre/).first().waitFor()
  await until('the theme to be saved', async () => (await (await context.request.get(`${base}/api/me/settings`)).json()).appearance?.theme === 'dark')

  // The agent sets something for the person: the open tab follows without a reload.
  const applied = await call('apply_user_setting', { setting: 'theme', value: 'light' })
  assert.equal(applied.is_error, 0, applied.result)
  await until('the light theme in the open tab', () => page.evaluate(() => document.documentElement.dataset.theme === 'light'))
  assert.equal((await call('apply_user_setting', { setting: 'permission', value: 'bypass' })).is_error, 1, 'never without safeguards')

  // The agent points at the palette: the page dims around it, with its caption.
  const shown = await call('show_interface', { element: 'palette', caption: 'Tout Sillage se retrouve d’ici : Ctrl+K.' })
  assert.match(shown.result, /sees it highlighted/)
  const highlight = page.locator('[data-interface-highlight="palette"]')
  await highlight.getByText('Tout Sillage se retrouve d’ici : Ctrl+K.').waitFor()
  await delay(500)
  await page.screenshot({ path: join(shots, 'desktop-3-highlight.png') })
  await page.locator('[data-highlight-close]').click()
  await highlight.waitFor({ state: 'detached' })

  // Personal instructions: the agent's draft, edited and saved by the person.
  assert.equal((await call('show_welcome_card', { card: 'instructions', content: '- Réponds en français, en tutoyant.\n- Va droit au but.' })).is_error, 0)
  const instructions = page.locator('[data-welcome-card="instructions"]')
  const draft = instructions.locator('[data-welcome-instructions]')
  await draft.waitFor()
  assert.equal(await draft.inputValue(), '- Réponds en français, en tutoyant.\n- Va droit au but.')
  await draft.fill('- Réponds en français, en tutoyant.\n- Va droit au but.\n- Je travaille sur des apps web.')
  await delay(500)
  await page.screenshot({ path: join(shots, 'desktop-4-instructions.png') })
  await instructions.locator('[data-welcome-confirm]').click()
  await page.getByText('J’ai modifié et enregistré mes consignes personnelles.').first().waitFor()
  const saved = await (await context.request.get(`${base}/api/instructions/personal`)).json()
  assert.match(saved.content, /Je travaille sur des apps web\./)

  // What Sillage can do, nothing to decide: what the profile turned on, the rest behind one line.
  assert.equal((await call('show_welcome_card', { card: 'features' })).is_error, 0)
  const featuresCard = page.locator('[data-welcome-card="features"]')
  await featuresCard.getByText('Ce que Sillage sait faire').waitFor()
  assert.equal(await featuresCard.locator('[role="switch"]').count(), 0, 'an overview, without switches')
  const shownOn = async (id) => featuresCard.locator(`[data-welcome-feature="${id}"]`).getAttribute('data-on')
  // Two branches can each add a switch. Check the whole catalog as well as the defaults below.
  const technical = await (await context.request.get(`${base}/api/me/settings`)).json()
  assert.equal(technical.onboarding.answers.profile, 'technical')
  const { capabilities } = await (await context.request.get(`${base}/api/system/instance`)).json()
  const available = FEATURE_IDS.filter((id) => featureExists(id, capabilities))
  const total = available.length
  const on = available.filter((id) => featureOn(technical, id)).length
  const overview = t('welcome.features.detail', { on, total })
  await featuresCard.getByText(overview, { exact: false }).waitFor()
  assert.equal(await shownOn('threadGoals'), 'true', 'the technical preset includes Codex goals')
  assert.equal(await shownOn('consumption'), 'true', 'the technical preset')
  assert.equal(await shownOn('pullRequestWatch'), 'true', 'GitHub watches are on for all profiles')
  assert.equal(await featuresCard.locator('[data-on="false"]').count(), 0, 'what is off waits behind its line')
  // A name explains itself on hover.
  await featuresCard.locator('[data-welcome-feature="consumption"] button').hover()
  await page.getByRole('tooltip').filter({ hasText: 'Jetons et coût par jour' }).waitFor()
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('tooltip.open')))
  await page.getByRole('tooltip').waitFor({ state: 'detached' })

  // On a phone, while it waits, the card fits between the header and the composer: at the bottom
  // of the thread, its title is in view with its button. Measured with all of them shown, so that it
  // holds for every profile.
  const pocket = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' })
  await pocket.addCookies(await context.cookies())
  await pocket.addInitScript(() => { localStorage.setItem('sillage.locale', 'fr') })
  const pocketPage = await pocket.newPage()
  pocketPage.setDefaultTimeout(15000)
  pocketPage.on('pageerror', (error) => errors.push(error.message))
  await pocketPage.goto(`${base}/discussions/${conversationId}`)
  const pocketCard = pocketPage.locator('[data-welcome-card="features"]')
  await pocketCard.getByText(overview, { exact: false }).waitFor()
  await delay(700)
  await pocketPage.screenshot({ path: join(shots, 'phone-5-features-card.png') })
  await pocketCard.locator('[data-welcome-features-off]').tap()
  await pocketCard.locator('[data-welcome-feature="radio"]').waitFor()
  await pocketCard.scrollIntoViewIfNeeded()
  await delay(500)
  const room = await pocketPage.evaluate(() => {
    const card = document.querySelector('[data-welcome-card="features"]').getBoundingClientRect()
    const headers = [...document.querySelectorAll('header')].map((header) => header.getBoundingClientRect()).filter((box) => box.height > 0 && box.top < 1)
    const top = Math.max(0, ...headers.map((box) => box.bottom))
    const bottom = document.querySelector('[data-tour="composer"]').getBoundingClientRect().top
    return { card: Math.round(card.height), room: Math.round(bottom - top) }
  })
  await pocketPage.screenshot({ path: join(shots, 'phone-6-features-all.png') })
  assert.ok(room.card <= room.room, `the features card fits the phone: ${JSON.stringify(room)}`)
  await pocket.close()

  const offLine = featuresCard.locator('[data-welcome-features-off]')
  assert.equal(await offLine.textContent(), t('welcome.features.offCount', { count: total - on }))
  await offLine.click()
  await featuresCard.locator('[data-welcome-feature="machines"]').waitFor()
  const listed = await featuresCard.locator('[data-welcome-feature]').evaluateAll(nodes => nodes.map(node => node.dataset.welcomeFeature))
  assert.deepEqual(listed.sort(), available.sort(), 'every available feature appears exactly once')
  assert.equal(await shownOn('machines'), 'false', 'linking a machine is opt-in')
  assert.deepEqual({ benchmarks: await shownOn('benchmarks'), voice: await shownOn('voice'), worktrees: await shownOn('worktrees') },
    { benchmarks: 'false', voice: 'false', worktrees: 'false' }, 'the technical preset')
  await featuresCard.scrollIntoViewIfNeeded()
  await delay(500)
  await page.screenshot({ path: join(shots, 'desktop-5-features.png'), fullPage: false })

  // "Turn on voice for me": asked for in words, it is on at once; the card says so and opens what
  // it still needs. The overview follows, still open to go on from.
  const asked = await call('propose_feature', { feature: 'voice', asked: true })
  assert.equal(asked.is_error, 0, asked.result)
  // No speech service on this instance: on, and never called ready.
  assert.match(asked.result, /on in their interface, but it does nothing yet: it needs a speech service/)
  const voiceCard = page.locator('[data-feature-proposal="voice"]')
  await voiceCard.getByText('Activée à ta demande : Voix').waitFor()
  assert.equal(await voiceCard.locator('[data-feature-proposal-accept]').count(), 0, 'nothing left to answer')
  // It ends its turn, as the welcome cards do: the agent's next words, which point to the card
  // "below", stay above it (third audit).
  appendEvent({ type: 'message.completed', messageId: 'after-voice', role: 'assistant', blocks: [{ type: 'text', text: 'Le bouton de la carte ci-dessous ouvre ses réglages.' }], parentToolCallId: null })
  await page.reload()
  const afterVoice = page.locator('[data-seq]').filter({ hasText: 'Le bouton de la carte ci-dessous ouvre ses réglages.' })
  await afterVoice.waitFor()
  await voiceCard.waitFor()
  assert.ok(await afterVoice.evaluate((text, card) => Boolean(text.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING), await voiceCard.elementHandle()),
    'the proposal under what the agent wrote after it')
  await until('the overview to follow', async () => (await shownOn('voice')) === 'true')
  const withVoice = { on: on + 1, total }
  await featuresCard.getByText(t('welcome.features.detail', withVoice)).waitFor()
  await voiceCard.scrollIntoViewIfNeeded()
  await delay(500)
  await page.screenshot({ path: join(shots, 'desktop-6-asked.png') })
  // Straight onto voice mode's own window: provider and key, no window in between.
  await voiceCard.locator('[data-feature-proposal-setup]').click()
  const voiceSetup = page.getByRole('dialog')
  await voiceSetup.getByText('Configurer le mode vocal', { exact: true }).waitFor()
  assert.equal(await voiceSetup.count(), 1, 'a single window')
  await delay(400)
  await page.screenshot({ path: join(shots, 'desktop-7-asked-setup.png') })
  await page.keyboard.press('Escape')
  await voiceSetup.waitFor({ state: 'detached' })
  await featuresCard.locator('[data-welcome-confirm]').click()
  await page.getByText(t('welcome.features.message', withVoice)).first().waitFor()
  assert.deepEqual((await (await context.request.get(`${base}/api/me/settings`)).json()).features, { voice: true }, 'only what was asked is stored')

  // An agent offers what the preset left out, from a card: declined, it stays off for good;
  // accepted, it comes on at once.
  const radioOffer = await call('propose_feature', { feature: 'radio', reason: 'Pour travailler en musique pendant que tu règles tes projets.' })
  assert.equal(radioOffer.is_error, 0, radioOffer.result)
  const radioCard = page.locator('[data-feature-proposal="radio"]')
  await radioCard.getByText('L’agent te propose d’activer Radio').waitFor()
  await radioCard.getByText('Pour travailler en musique pendant que tu règles tes projets.').waitFor()
  await radioCard.scrollIntoViewIfNeeded()
  await delay(500)
  await page.screenshot({ path: join(shots, 'desktop-8-proposal.png') })
  await radioCard.locator('[data-feature-proposal-decline]').click()
  await radioCard.getByText('Refusé', { exact: true }).waitFor()
  assert.equal((await call('propose_feature', { feature: 'radio' })).is_error, 1, 'never offered again')
  assert.equal((await call('propose_feature', { feature: 'benchmarks', reason: 'Pour comparer les modèles sur ta tâche.' })).is_error, 0)
  const benchmarksCard = page.locator('[data-feature-proposal="benchmarks"]')
  await benchmarksCard.locator('[data-feature-proposal-accept]').click()
  await benchmarksCard.getByText('Activée', { exact: true }).waitFor()
  await railOffers(page, 'benchmarks').waitFor()
  await until('every answer saved', async () => {
    const { features } = await (await context.request.get(`${base}/api/me/settings`)).json()
    return features?.radio === false && features?.voice === true && features?.benchmarks === true
  })
  // The answered overview keeps where to change things, not a count that has moved since.
  // Behind the line that an answered request leaves in the thread.
  await featuresCard.getByRole('button', { name: /Ce que Sillage sait faire/ }).click()
  await featuresCard.getByText('Tout se change dans Réglages › Fonctionnalités.').waitFor()
  assert.equal(await featuresCard.getByText(/sur \d+ activées/).count(), 0)

  // The address and the phone: the administrator confirms the address there. An untouched local
  // one is not saved, and the agent learns how it is reached, to explain what HTTPS would change.
  assert.equal((await call('show_welcome_card', { card: 'address' })).is_error, 0)
  const addressCard = page.locator('[data-welcome-card="address"]')
  await addressCard.getByText('Adresse et téléphone').waitFor()
  await addressCard.getByLabel('Adresse publique').waitFor()
  await addressCard.getByText('Réseau local, sans HTTPS').waitFor()
  await addressCard.locator('[data-welcome-phone]').getByText('Installer comme une app').waitFor()
  await addressCard.getByAltText('Code QR de l’adresse de l’instance').waitFor()
  // What confirming does sits behind the badge's hint, with the advice, not as text under the field.
  assert.equal(await addressCard.getByText(/Rien n’est enregistré/).count(), 0, 'no permanent explanation under the field')
  await addressCard.getByRole('button', { name: 'Joignable seulement sur ton réseau.' }).hover()
  await page.getByRole('tooltip').filter({ hasText: /Hors de chez toi.*Rien n’est enregistré pour une adresse locale/ }).waitFor()
  // The event Radix uses to have one tooltip close the others (`closeTooltips`).
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('tooltip.open')))
  await page.getByRole('tooltip').waitFor({ state: 'detached' })
  await addressCard.scrollIntoViewIfNeeded()
  await delay(500)
  await page.screenshot({ path: join(shots, 'desktop-8b-address.png') })
  await addressCard.locator('[data-welcome-confirm]').click()
  await page.getByText(/^C’est noté : ce Sillage est à l’adresse http:\/\/127\.0\.0\.1:\d+ \(Réseau local, sans HTTPS\)\.$/).first().waitFor()
  assert.equal((await (await context.request.get(`${base}/api/settings`)).json()).publicUrl, '', 'an untouched local address is not saved')

  // A usage limit stops a session of an account that never asked for the resume: one click asks
  // for it there, for next time.
  appendEvent({ type: 'agent.notice', code: 'usage_limit_stop', message: 'Usage limit reached', level: 'warning', details: { resetsAt: Date.now() + 3_600_000, resumeAt: null, reason: 'disabled' } })
  await page.reload()
  const nudge = page.locator('[data-usage-resume-nudge]')
  await nudge.waitFor()
  await nudge.scrollIntoViewIfNeeded()
  await delay(400)
  await page.screenshot({ path: join(shots, 'desktop-9-usage-nudge.png') })
  await nudge.getByRole('button').click()
  await page.locator('[data-usage-resume-nudge="done"]').getByText('Reprise après une limite activée').waitFor()
  assert.equal((await (await context.request.get(`${base}/api/me/settings`)).json()).usageLimitResume.enabled, true)

  // Switched off again in Settings, then asked for in words: the one feature with a setting of its
  // own is turned on like the others, and the agent learns where its settings live.
  assert.ok((await context.request.patch(`${base}/api/me/settings`, { data: { features: { usageResume: false } } })).ok())
  assert.equal((await call('propose_feature', { feature: 'usageResume' })).is_error, 1, 'never offered unasked')
  const resumeAsked = await call('propose_feature', { feature: 'usageResume', asked: true })
  assert.equal(resumeAsked.is_error, 0, resumeAsked.result)
  assert.match(resumeAsked.result, /usage limits section/)
  await page.locator('[data-feature-proposal="usageResume"]').getByText('Activée à ta demande : Reprise après une limite d’usage').waitFor()
  assert.equal((await (await context.request.get(`${base}/api/me/settings`)).json()).usageLimitResume.enabled, true)

  // A card left unanswered is closed by the next one.
  assert.equal((await call('show_welcome_card', { card: 'work' })).is_error, 0)
  assert.equal((await call('show_welcome_card', { card: 'recap' })).is_error, 0)
  await page.locator('[data-welcome-card="work"]').getByText('Fermée', { exact: true }).waitFor()
  const recap = page.locator('[data-welcome-card="recap"]')
  await recap.getByText('Tout est prêt').waitFor()
  // The agent writes after the card all the same, as Opus 5.5 did in a real run: the card still
  // closes its turn, under that text.
  appendEvent({ type: 'message.completed', messageId: 'after-recap', role: 'assistant', blocks: [{ type: 'text', text: 'Voilà tout ce qu’on a réglé ensemble.' }], parentToolCallId: null })
  await page.reload()
  const afterRecap = page.locator('[data-seq]').filter({ hasText: 'Voilà tout ce qu’on a réglé ensemble.' })
  await afterRecap.waitFor()
  assert.ok(await afterRecap.evaluate((text, card) => Boolean(text.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING), await recap.elementHandle()),
    'the card under what the agent wrote after it')
  await recap.scrollIntoViewIfNeeded()
  await delay(700)
  await page.screenshot({ path: join(shots, 'desktop-10-recap.png') })
  // Voice was asked for and has no speech service: on is not ready, and the recap says so. What the
  // profile turned on (the extension, a Git token) waits in Settings › Features instead.
  assert.deepEqual(await recap.locator('[data-welcome-recap-setup]').evaluateAll((links) => links.map((link) => link.dataset.welcomeRecapSetup)), ['voice'])
  await recap.locator('[data-welcome-recap-setup="voice"]').click()
  const recapSetup = page.getByRole('dialog')
  await recapSetup.getByText('Configurer le mode vocal', { exact: true }).waitFor()
  assert.equal(await recapSetup.count(), 1, 'a single window')
  await page.keyboard.press('Escape')
  await recapSetup.waitFor({ state: 'detached' })

  // On a phone: the cards fit, and the column is shown through the menu that opens it.
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' })
  await mobile.addCookies(await context.cookies())
  await mobile.addInitScript(() => { localStorage.setItem('sillage.locale', 'fr') })
  const phone = await mobile.newPage()
  phone.setDefaultTimeout(15000)
  phone.on('pageerror', (error) => errors.push(error.message))
  await phone.goto(`${base}/discussions/${conversationId}`)
  const phoneRecap = phone.locator('[data-welcome-card="recap"]')
  await phoneRecap.getByText('Tout est prêt').waitFor()
  await phoneRecap.scrollIntoViewIfNeeded()
  // Read back from the journal, every event of the conversation is readable.
  assert.equal(await phone.getByText('Événement illisible').count(), 0)
  const bounds = await phoneRecap.boundingBox()
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390, 'the card fits the phone')
  // A finger finds the setup link: 44 px high on a touch screen, the line itself unchanged.
  const target = await phoneRecap.locator('[data-welcome-recap-setup="voice"]').boundingBox()
  assert.ok(target.height >= 44 && target.width >= 44, `setup link target: ${JSON.stringify(target)}`)
  await delay(700)
  await phone.screenshot({ path: join(shots, 'phone-1-recap.png') })
  await call('show_interface', { element: 'column', caption: 'Tes projets et tes sessions sont ici.' })
  const phoneHighlight = phone.locator('[data-interface-highlight="column"]')
  await phoneHighlight.getByText('Tes projets et tes sessions sont ici.').waitFor()
  await delay(500)
  await phone.screenshot({ path: join(shots, 'phone-2-highlight.png') })
  const framed = await phone.evaluate(() => {
    const frame = document.querySelector('[data-interface-highlight] [data-highlight-frame]')?.getBoundingClientRect()
    return frame ? { x: frame.x, width: frame.width, height: frame.height } : null
  })
  assert.ok(!framed || (framed.width > 0 && framed.x >= -8 && framed.x + framed.width <= 398), `frame in the window: ${JSON.stringify(framed)}`)
  await phone.locator('[data-highlight-close]').tap()
  await phoneHighlight.waitFor({ state: 'detached' })

  // Every open window on the conversation showed it, the wide one too.
  await page.locator('[data-interface-highlight="column"]').waitFor()
  await page.locator('[data-highlight-close]').click()

  // About on a phone: the CLI choice and its button fit beside the row's name.
  await phone.goto(`${base}/settings/a-propos`)
  await phone.locator('[data-start-welcome]').scrollIntoViewIfNeeded()
  const aboutWidth = await phone.evaluate(() => document.documentElement.scrollWidth)
  assert.ok(aboutWidth <= 390, `About fits the phone: ${aboutWidth}`)
  await delay(400)
  await phone.screenshot({ path: join(shots, 'phone-0-about.png') })

  // Settings › Features on a phone: the same switches, one tab per group.
  await phone.goto(`${base}/settings/fonctionnalites`)
  await phone.locator('[data-feature-switch="benchmarks"] [role="switch"][aria-checked="true"]').waitFor()
  const phoneWidth = await phone.evaluate(() => document.documentElement.scrollWidth)
  assert.ok(phoneWidth <= 390, `the page fits the phone: ${phoneWidth}`)
  await delay(500)
  await phone.screenshot({ path: join(shots, 'phone-3-features.png') })

  // The recap leads to the first project; coming back finds it whole, its ways out only navigate.
  await recap.getByRole('button', { name: 'Créer mon premier projet' }).click()
  await page.waitForURL(/\/projects\/new/)
  await page.goBack()
  await recap.getByText('Fait', { exact: true }).waitFor()
  await recap.getByRole('button', { name: 'Essayer le projet d’exemple' }).click()
  await page.waitForURL(/\/projects\/new\?mode=sample/)
  await mobile.close()

  // A member follows from a phone too: the same card, on the phone itself, the address read-only.
  const createdMember = await context.request.post(`${base}/api/users`, { data: { username: 'bob', displayName: 'Bob', password: 'provisoire-123', isAdmin: false } })
  assert.ok(createdMember.ok(), await createdMember.text())
  const memberContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' })
  await memberContext.addInitScript(() => { localStorage.setItem('sillage.locale', 'fr') })
  assert.ok((await memberContext.request.post(`${base}/api/auth/login`, { data: { username: 'bob', password: 'provisoire-123' } })).ok())
  const memberId = (await (await memberContext.request.get(`${base}/api/auth/me`)).json()).id
  const memberStart = await memberContext.request.post(`${base}/api/welcome`, { data: { agent: 'claude', title: 'Bienvenue' } })
  assert.ok(memberStart.ok(), await memberStart.text())
  const memberConversation = (await memberStart.json()).id
  const shownToMember = await callIn(memberConversation, memberId, 'show_welcome_card', { card: 'address' })
  assert.equal(shownToMember.is_error, 0, shownToMember.result)
  const memberPage = await memberContext.newPage()
  memberPage.setDefaultTimeout(15000)
  memberPage.on('pageerror', (error) => errors.push(error.message))
  await memberPage.goto(`${base}/discussions/${memberConversation}`)
  const memberCard = memberPage.locator('[data-welcome-card="address"]')
  await memberCard.getByText('Depuis ton téléphone').waitFor()
  await memberCard.locator('[data-welcome-address]').waitFor()
  // The address keeps a line of its own: beside the badge, a phone cut it in three.
  const addressLine = await memberCard.locator('[data-welcome-address]').boundingBox()
  assert.ok(addressLine.height < 30, `the address on one line: ${JSON.stringify(addressLine)}`)
  assert.equal(await memberCard.getByLabel('Adresse publique').count(), 0, 'the address is the administrator’s')
  await memberCard.locator('[data-welcome-phone]').getByText('Installer comme une app').waitFor()
  // On the phone itself, the steps are enough: no code to scan.
  assert.equal(await memberCard.getByAltText('Code QR de l’adresse de l’instance').isVisible(), false)
  await memberCard.scrollIntoViewIfNeeded()
  const memberBounds = await memberCard.boundingBox()
  assert.ok(memberBounds.x >= 0 && memberBounds.x + memberBounds.width <= 390, 'the card fits the phone')
  await delay(600)
  await memberPage.screenshot({ path: join(shots, 'phone-4-address-member.png') })
  await memberCard.locator('[data-welcome-confirm]').tap()
  await memberPage.getByText(/^C’est noté : ce Sillage est à l’adresse http:\/\/127\.0\.0\.1:\d+ /).first().waitFor()
  await memberContext.close()

  // Settings › Features: what was declined comes back from here; a feature turned on without what
  // it needs opens its setup at once.
  await page.goto(`${base}/settings/fonctionnalites`)
  const pageSwitch = (id) => page.locator(`[data-feature-switch="${id}"] [role="switch"]`)
  await pageSwitch('benchmarks').click()
  await railOffers(page, 'benchmarks').waitFor({ state: 'detached' })
  await pageSwitch('radio').click()
  await railOffers(page, 'radio').waitFor()
  await delay(400)
  await page.screenshot({ path: join(shots, 'desktop-11-features-page.png') })
  await page.getByRole('tab', { name: 'Arrière-plan' }).click()
  await delay(800) // whether a browser is linked, read when the row shows
  // On for everyone: linking a browser is enough. Off, then on again without one, asks for it.
  await pageSwitch('userBrowser').click()
  await page.locator('[data-feature-switch="userBrowser"] [role="switch"][aria-checked="false"]').waitFor()
  await pageSwitch('userBrowser').click()
  const extensionDialog = page.getByRole('dialog')
  await extensionDialog.locator('[data-feature-setup-action]').waitFor()
  await delay(400)
  await page.screenshot({ path: join(shots, 'desktop-12-feature-setup.png') })
  await page.keyboard.press('Escape')
  await extensionDialog.waitFor({ state: 'detached' })
  await page.locator('[data-feature-setup="userBrowser"]').waitFor()
  // Its own settings page carries the same switch.
  await page.goto(`${base}/settings/navigateur`)
  await page.locator('[data-feature-switch="userBrowser"] [role="switch"][aria-checked="true"]').waitFor()
  await until('every switch saved', async () => {
    const { features } = await (await context.request.get(`${base}/api/me/settings`)).json()
    return features?.benchmarks === false && features?.radio === true && features?.userBrowser === true
  })

  // Someone who does not code: no sample project in the recap, a first project that takes a name.
  const before = await (await context.request.get(`${base}/api/me/settings`)).json()
  assert.ok((await context.request.patch(`${base}/api/me/settings`, { data: {
    projectsDir: null,
    onboarding: { ...before.onboarding, answers: { ...before.onboarding.answers, profile: 'nonTechnical' } },
  } })).ok())
  await page.goto(`${base}/discussions/${conversationId}`)
  await page.locator('[data-welcome-card="recap"]').getByRole('button', { name: 'Créer mon premier projet' }).waitFor()
  assert.equal(await page.locator('[data-welcome-sample]').count(), 0, 'no sample project for them')
  await page.goto(`${base}/projects/new`)
  // Nothing remembered yet: the folder proposed is projects in the home folder, shown, not asked.
  await page.getByText('Dans ~/projects', { exact: true }).waitFor()
  const origin = page.getByRole('radiogroup', { name: 'Origine du workspace' })
  assert.equal(await origin.count(), 0, 'no choice of origin')
  assert.equal(await page.getByLabel(/^Dossier des projets/).count(), 0, 'no folder to choose')
  await page.getByLabel('Nom du projet', { exact: true }).fill('Carnet de recettes')
  await delay(300)
  await page.screenshot({ path: join(shots, 'desktop-13-first-project.png') })
  // « More options » keeps the name and shows the whole form, the sample still left out.
  await page.locator('[data-project-more]').click()
  await origin.waitFor()
  assert.equal(await page.getByLabel('Nom du projet', { exact: true }).inputValue(), 'Carnet de recettes')
  assert.equal(await origin.getByRole('radio', { name: /Projet d’essai/ }).count(), 0, 'no sample choice either')
  assert.equal(await origin.getByRole('radio').count(), 3, 'the other three origins')
  const { homeDir } = await (await context.request.get(`${base}/api/system/instance`)).json()
  // Nothing there yet: the window that finds another folder keeps that one, and shows where it will be.
  await page.getByRole('button', { name: 'Dossier des projets, ~/projects' }).click()
  assert.equal(await page.getByLabel('Chemin absolu du dossier').inputValue(), `${homeDir}/projects`)
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  // Created for real, through the short form, in a folder that does not exist yet: the server makes
  // it, one level deep (never in the real home: the remembered folder points into this check's data).
  const parentDir = join(data, 'mes-projets')
  assert.ok((await context.request.patch(`${base}/api/me/settings`, { data: { projectsDir: parentDir } })).ok())
  // Their first conversation goes on with the agent they last talked to: made Codex here, a seeded
  // conversation of theirs, so that the default (Claude Code) cannot pass for it.
  const lastTalked = db.prepare("UPDATE conversations SET updated_at = ? WHERE id = (SELECT id FROM conversations WHERE agent = 'codex' AND user_id = ? AND welcome = 0 LIMIT 1)").run(Date.now() + 60_000, userId)
  assert.equal(lastTalked.changes, 1, 'a Codex conversation of theirs')
  const pocketFirst = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' })
  await pocketFirst.addInitScript(() => { localStorage.setItem('sillage.locale', 'fr') })
  assert.ok((await pocketFirst.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())
  const phoneFirst = await pocketFirst.newPage()
  phoneFirst.setDefaultTimeout(15000)
  phoneFirst.on('pageerror', (error) => errors.push(error.message))
  await phoneFirst.goto(`${base}/projects/new`)
  await phoneFirst.getByText(`Dans ${parentDir}`, { exact: true }).waitFor()
  await phoneFirst.getByLabel('Nom', { exact: true }).fill('Carnet de recettes')
  assert.ok(await phoneFirst.evaluate(() => document.documentElement.scrollWidth) <= 390, 'the form fits the phone')
  await delay(300)
  await phoneFirst.screenshot({ path: join(shots, 'phone-7-first-project.png') })
  // The fake Codex lists no model: the draft's composer reads that answer.
  const noModels = phoneFirst.waitForResponse((response) => response.url().includes('/api/agents/codex/models'))
  await phoneFirst.getByRole('button', { name: 'Créer le projet' }).tap()
  await phoneFirst.waitForURL(/\/p\/[^/]+\/c\/new/)
  const created = (await (await context.request.get(`${base}/api/projects`)).json()).find((project) => project.name === 'Carnet de recettes')
  assert.equal(created?.workspacePath, join(parentDir, 'carnet-de-recettes'))
  assert.ok(existsSync(created.workspacePath), 'its folder exists')
  // The agent and the field, the rest behind « More options »: the third audit found the field pushed
  // out of reach on this phone, under six agents, a version notice, an install, the account and a topic.
  await phoneFirst.locator('[data-draft-simple]').getByText('Avec Codex', { exact: true }).waitFor()
  assert.equal(await phoneFirst.locator('[data-draft-chip]').count(), 0, 'nothing to choose')
  // A composer without a model picker says nothing of a model list it could not read.
  assert.ok(!(await noModels).ok(), 'the model list failed')
  await delay(300)
  assert.equal(await phoneFirst.getByText('Liste des modèles indisponible', { exact: false }).count(), 0, 'no model list notice')
  const draftField = await phoneFirst.getByPlaceholder('Écris ton message…').boundingBox()
  assert.ok(draftField && draftField.y > 700 && draftField.y + draftField.height <= 844, `the field under the thumb: ${JSON.stringify(draftField)}`)
  await delay(300)
  await phoneFirst.screenshot({ path: join(shots, 'phone-8-first-conversation.png') })
  const typed = 'Trois rubriques pour la lettre du quartier'
  await phoneFirst.getByPlaceholder('Écris ton message…').fill(typed)
  const options = phoneFirst.locator('[data-draft-more]')
  await options.tap()
  await phoneFirst.locator('[data-draft-chip=agent]').getByText('Codex', { exact: true }).waitFor()
  await phoneFirst.locator('[data-draft-chip=topic]').waitFor()
  await phoneFirst.locator('[data-draft-chip=agent]').tap()
  assert.equal(await phoneFirst.getByRole('radio', { name: /^Codex/ }).getAttribute('aria-checked'), 'true', 'the same agent, now among the others')
  await phoneFirst.keyboard.press('Escape')
  await phoneFirst.getByRole('dialog').waitFor({ state: 'detached' })
  await phoneFirst.getByText('Liste des modèles indisponible', { exact: false }).waitFor()
  // The same button folds them back, with what was typed (fourth audit: it was one way only).
  assert.equal(await options.getAttribute('aria-expanded'), 'true')
  assert.equal(await options.textContent(), 'Moins d’options')
  await options.tap()
  await phoneFirst.locator('[data-draft-simple]').getByText('Avec Codex', { exact: true }).waitFor()
  assert.equal(await phoneFirst.locator('[data-draft-chip]').count(), 0, 'the choices fold back')
  assert.equal(await options.getAttribute('aria-expanded'), 'false')
  assert.equal(await phoneFirst.getByPlaceholder('Écris ton message…').inputValue(), typed, 'what was typed stays')
  await pocketFirst.close()

  // Their threads say what agents did, not how: no reasoning and one line per sequence of calls,
  // nor model or effort under the field, until they choose otherwise in Appearance.
  const worked = db.prepare("SELECT id, project_id AS projectId FROM conversations c WHERE user_id = ? AND welcome = 0 AND project_id IS NOT NULL AND EXISTS (SELECT 1 FROM events e WHERE e.conversation_id = c.id AND e.type = 'tool.started') LIMIT 1").get(userId)
  const appendTo = (id, event) => db.transaction(() => {
    const { lastSeq } = db.prepare('SELECT last_seq AS lastSeq FROM conversations WHERE id = ?').get(id)
    db.prepare('INSERT INTO events (conversation_id, seq, ts, type, payload) VALUES (?, ?, ?, ?, ?)').run(id, lastSeq + 1, Date.now(), event.type, JSON.stringify(event))
    db.prepare('UPDATE conversations SET last_seq = ? WHERE id = ?').run(lastSeq + 1, id)
  })()
  appendTo(worked.id, { type: 'message.completed', messageId: 'novice-thought', role: 'assistant', blocks: [{ type: 'thinking', text: 'Je relis les fichiers touchés.' }, { type: 'text', text: 'C’est en place.' }], parentToolCallId: null })
  await page.goto(`${base}/p/${worked.projectId}/c/${worked.id}`)
  await page.getByText('C’est en place.').waitFor()
  await page.locator('[data-tool-sequence]').first().waitFor()
  assert.equal(await page.locator('[data-tool-sequence]:not(.sg-tools-sober)').count(), 0, 'minimal tool lines')
  assert.equal(await page.locator('.sg-thinking').count(), 0, 'no reasoning')
  assert.equal(await page.getByRole('button', { name: /^Réglages de la conversation/ }).count(), 0, 'no model or effort')
  // Not the welcome conversation's header: sharing is theirs here.
  assert.ok(await hasToolbarAction(page, 'Exporter et partager'))
  await delay(300)
  await page.screenshot({ path: join(shots, 'desktop-14-novice-thread.png') })
  // A choice made in Appearance wins, even one matching everyone else's default.
  const kept = (await (await context.request.get(`${base}/api/me/settings`)).json()).appearance
  assert.equal(kept?.toolStyle ?? null, null, 'the profile default is not stored as a choice')
  assert.ok((await context.request.patch(`${base}/api/me/settings`, { data: { appearance: { ...kept, toolStyle: 'inline', thinkingDisplay: 'folded' } } })).ok())
  await page.reload()
  await page.locator('.sg-tools-inline').first().waitFor()
  await page.locator('.sg-thinking').first().waitFor()

  // The profile behind all this is chosen again in Settings › Features, which the settings search
  // finds by that word (fourth audit: nothing in Settings led back to it).
  await page.goto(`${base}/settings`)
  await page.getByLabel('Rechercher un réglage').fill('profil')
  await page.locator('[data-settings-list]').getByRole('link', { name: 'Fonctionnalités' }).first().click()
  // In the page's bar, which says the one in effect.
  const profileChoice = page.getByRole('button', { name: /^Profil : / })
  await profileChoice.waitFor()
  assert.equal((await profileChoice.textContent()).trim(), 'Profil : Je ne suis pas technique')
  await delay(300)
  await page.screenshot({ path: join(shots, 'desktop-15-profile-setting.png') })
  await profileChoice.click()
  await page.getByRole('menuitemradio', { name: /^Je suis à l’aise avec la technique/ }).click()
  const savedProfile = async () => (await (await context.request.get(`${base}/api/me/settings`)).json()).onboarding.answers.profile
  for (let i = 0; i < 50 && (await savedProfile()) !== 'technical'; i++) await delay(100)
  assert.equal(await savedProfile(), 'technical')
  // The composer is whole again: the profile, not the welcome, decided its simplicity.
  await page.goto(`${base}/p/${worked.projectId}/c/${worked.id}`)
  await page.getByRole('button', { name: /^Réglages de la conversation/ }).waitFor()

  assert.deepEqual(errors, [])
  db.close()
  console.log(`welcome UI check passed. Screenshots: ${shots}`)
} catch (err) {
  // What the fake CLI read and what the journal holds, to see where the flow stopped.
  console.error((await readFile(join(data, 'claude-trace.jsonl'), 'utf8').catch(() => '')).split('\n').slice(-12).join('\n'))
  try {
    const journal = new Database(join(data, 'data', 'sillage.db'), { readonly: true })
    for (const event of journal.prepare('SELECT type, substr(payload, 1, 300) AS payload FROM events WHERE conversation_id IN (SELECT id FROM conversations WHERE welcome = 1) ORDER BY seq DESC LIMIT 12').all().reverse()) console.error(event.type, event.payload)
    journal.close()
  } catch {}
  console.error((processes[0]?.diagnostics ?? '').split('\n').filter((line) => /WARN|ERROR|rror/.test(line)).slice(-20).join('\n'))
  throw err
} finally {
  await browser?.close()
  for (const child of processes) child.kill()
  await delay(300)
  // SILLAGE_KEEP_DATA=1 keeps the database and the fake CLI's trace, to look at after a failure.
  if (process.env.SILLAGE_KEEP_DATA) console.error(`Kept: ${data}`)
  else await rm(data, { recursive: true, force: true })
}
