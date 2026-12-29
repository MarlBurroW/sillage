import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { disabledAgents, freePort, mountComponent, startStack, t, translator } from './checks/harness.mjs'

/**
 * Settings › <CLI>: one page per CLI, its tabs in `?section=`, on a seeded stack in French. The
 * settings list's Agents group and its search, each CLI's header, tabs and panels, the addresses
 * the per-kind pages had, Claude Code's commit signature and « Never ask » switch kept per account
 * through a reload, the thread's line for a request accepted that way, what a member sees, the
 * phone, and the Desktop profile.
 *
 * No CLI runs. The server has all six disabled, and the browser's list of them (/api/agents) is the
 * server's own with fixed states, so badges and buttons are the same on every machine. The routes
 * that would reach the host's CLIs or their sign-ins (models, usage, host sign-in, OpenCode's
 * providers, installs) are answered here and never reach a server.
 */
const shots = process.env.SILLAGE_SHOTS ?? '/var/tmp/sillage-cli-settings-shots'
await mkdir(shots, { recursive: true })
// Transitions finished: the list entry just left fades out over 150 ms and would still look selected.
const shoot = (page, name) => page.screenshot({ path: join(shots, name), animations: 'disabled' })

/** builtinAgentSchema's order (packages/protocol/src/events.ts), with agentMeta's names and vendors. */
const CLIS = [
  { agent: 'claude', label: 'Claude Code', vendor: 'Anthropic', state: 'current' },
  { agent: 'codex', label: 'Codex', vendor: 'OpenAI', state: 'outdated', installed: '0.150.0' },
  { agent: 'opencode', label: 'OpenCode', vendor: 'Anomaly', state: 'outdated', installed: '2.0.0' },
  { agent: 'grok', label: 'Grok Build', vendor: 'xAI', state: 'missing' },
  { agent: 'antigravity', label: 'Google Antigravity', vendor: 'Google', state: 'disabled' },
  { agent: 'copilot', label: 'GitHub Copilot', vendor: 'GitHub', state: 'newer', installed: '99.0.0' },
]
const cliOf = (agent) => CLIS.find((cli) => cli.agent === agent)
const STATUS = { current: 'cliUpdates.current', outdated: 'cliUpdates.available', missing: 'cliUpdates.missing', disabled: 'cliUpdates.disabled', newer: 'cliUpdates.newer' }
const TABS = ['general', 'defaults', 'accounts', 'endpoints', 'models']
const tabsOf = (agent, admin) => TABS.slice(0, agent === 'opencode' && admin ? 5 : 3)
const tabLabel = (agent, tab) => t(agent === 'opencode' && tab === 'accounts' ? 'cliSettings.tab.providers' : `cliSettings.tab.${tab}`)
const sectionOf = (url) => url.searchParams.get('section') ?? 'general'
const MEMBER = { username: 'sam', password: 'membre-sillage-2026' }
const REFUSED = 'Answered by the CLI settings UI check.'
const MODELS = {
  models: [{ value: 'test', displayName: 'Test model', description: '', hint: null, isDefault: true, efforts: [{ value: 'high', label: 'High' }], defaultEffort: 'high' }],
  modes: [], account: null, outputStyles: [], fastMode: null, agents: [],
}

/** The server's entry for a CLI in the state this check gives it; Antigravity stays disabled, as configured. */
function probed(entry) {
  const cli = cliOf(entry.agent)
  if (!cli || cli.state === 'disabled') return entry
  const found = cli.state !== 'missing'
  return {
    ...entry, enabled: true, installed: found, managed: found, installable: true, reason: found ? null : 'not_on_path',
    path: found ? '/usr/local/bin/cli' : null, version: found ? cli.installed ?? entry.preferredVersion : null, install: { status: 'idle' },
  }
}

/** Answers what `context` would ask the host's CLIs; returns what its pages tried to start. */
async function answerCliRoutes(context) {
  const asked = { signIns: 0, installs: 0 }
  const refuse = { status: 503, json: { error: { code: 'ui_check', message: REFUSED } } }
  await context.route((url) => url.pathname === '/api/agents', async (route) => {
    const response = await route.fetch()
    const { agents } = await response.json()
    await route.fulfill({ response, json: { agents: agents.map(probed) } })
  })
  await context.route((url) => /^\/api\/agents\/[^/]+\/(models|usage|install)$/.test(url.pathname), (route) => {
    const what = new URL(route.request().url()).pathname.split('/').at(-1)
    if (what === 'models') return route.fulfill({ json: { ...MODELS, fetchedAt: Date.now() } })
    if (what === 'usage') return route.fulfill({ json: { plan: null, limitsAvailable: false, windows: [], credits: null, fetchedAt: Date.now() } })
    asked.installs += 1
    return route.fulfill(refuse)
  })
  await context.route((url) => url.pathname === '/api/claude-accounts/host-login' || url.pathname.startsWith('/api/host-logins/'), (route) => {
    const { pathname } = new URL(route.request().url())
    if (route.request().method() !== 'GET') {
      asked.signIns += 1
      return route.fulfill(refuse)
    }
    return route.fulfill({ json: pathname.startsWith('/api/host-logins/')
      ? { agent: pathname.split('/').at(-1), state: 'connected', identity: null, login: { state: 'idle', verificationUrl: null, userCode: null, error: null } }
      : { state: 'connected', loginExpiresAt: null, email: null, checkedAt: Date.now() } })
  })
  await context.route((url) => ['/api/opencode/providers', '/api/opencode/provider-models'].includes(url.pathname), (route) => route.fulfill({ json: { providers: [] } }))
  return asked
}

const settingsOf = async (context) => (await context.request.get('/api/me/settings')).json()
/** The page's next save of `field` in the account's settings. */
const saved = (page, field) => page.waitForResponse((response) => new URL(response.url()).pathname === '/api/me/settings'
  && response.request().method() === 'PATCH' && field in (response.request().postDataJSON() ?? {}))

/** An invited or launcher-made account starts on its first run: finished here, this check is about Settings. */
async function finishFirstRun(context) {
  const { onboarding } = await settingsOf(context)
  const response = await context.request.patch('/api/me/settings', { data: { onboarding: { ...onboarding, pending: false, completedAt: Date.now() } } })
  assert.ok(response.ok(), await response.text())
}

/** The Agents group of the settings list: each entry's address, name, icon and update dot. */
async function agentEntries(page) {
  const list = page.locator('[data-settings-list]').getByRole('list', { name: t('settings.group.agents'), exact: true })
  await list.getByRole('link').first().waitFor()
  return list.getByRole('link').evaluateAll((links) => links.map((link) => ({
    to: new URL(link.href).pathname,
    name: link.innerText.trim().split('\n')[0],
    icon: link.querySelector('[aria-hidden] [aria-label]')?.getAttribute('aria-label') ?? null,
    dot: link.querySelector('.desk-side-dot') !== null,
  })))
}
const agentGroup = ({ admin }) => [
  // An administrator sees a dot on each CLI older than the version this release recommends.
  ...CLIS.map((cli) => ({ to: `/settings/${cli.agent}`, name: cli.label, icon: cli.label, dot: admin && cli.state === 'outdated' })),
  ...(admin ? [{ to: '/settings/other-agents', name: t('acp.settings.title'), icon: null, dot: false }] : []),
  { to: '/settings/limites', name: t('settings.section.usageLimits'), icon: null, dot: false },
  ...(admin ? [{ to: '/settings/outils-agents', name: t('settings.section.agentTools'), icon: null, dot: false }] : []),
]

/** The General tab, open: the version row (the header names the CLI, the row does not), the header, Claude's Git group. */
async function checkGeneral(page, cli, { admin }) {
  const phone = page.viewportSize().width < 768
  const tabs = page.getByRole('tablist', { name: cli.label, exact: true })
  if (!phone && cli.state === 'missing') return checkMissing(page, cli, { admin })
  await tabs.getByRole('tab', { name: t('cliSettings.tab.general'), selected: true, exact: true }).waitFor()
  assert.deepEqual(await tabs.getByRole('tab').allInnerTexts(), tabsOf(cli.agent, admin).map((tab) => tabLabel(cli.agent, tab)), cli.label)
  const panel = page.getByRole('tabpanel')
  const version = panel.getByRole('region', { name: t('cliSettings.version.title'), exact: true })
  const row = version.getByRole('listitem').first()
  // The title first; an up-to-date CLI's recommended version, under it, reads the same.
  await row.getByText(cli.version ?? t('cliUpdates.missing'), { exact: true }).first().waitFor()
  if (cli.state === 'missing') assert.equal(await row.getByText(t('cliUpdates.missing'), { exact: true }).count(), 1, 'no badge repeats the title')
  else await row.getByText(t(STATUS[cli.state]), { exact: true }).waitFor()
  // The version this release was made for: on a computer, only where it is not the one that runs.
  if (phone) await row.getByText(`${t('cliUpdates.recommended')} ${cli.preferred}`, { exact: true }).waitFor()
  else if (cli.state === 'outdated') await row.getByText(t('cliVersion.available', { version: cli.preferred }), { exact: true }).waitFor()
  else if (cli.state === 'newer') await row.getByText(t('cliVersion.newer', { version: cli.preferred }), { exact: true }).waitFor()
  // On a computer the state says it already: the button is the same as for a CLI that is not there.
  const updates = phone ? t('cliUpdates.update', { version: cli.preferred }) : t('agent.install.action', { version: cli.preferred })
  const action = !admin ? null : cli.state === 'outdated' ? updates
    : cli.state === 'missing' ? t('agent.install.action', { version: cli.preferred }) : null
  for (const name of [t('cliUpdates.update', { version: cli.preferred }), t('agent.install.action', { version: cli.preferred })]) {
    assert.equal(await row.getByRole('button', { name, exact: true }).count(), name === action ? 1 : 0, `${cli.label}: ${name}`)
  }
  // Where an administrator has the button, anyone else reads why there is none.
  const wanted = cli.state === 'outdated' || cli.state === 'missing'
  assert.equal(await row.getByText(t('cliUpdates.adminOnly.short'), { exact: true }).count(), wanted && !admin ? 1 : 0, `${cli.label}: administrators only`)
  assert.ok(!(await row.innerText()).includes(cli.label), `${cli.label}'s version row repeats its name`)
  assert.equal(await row.locator(`[aria-label="${cli.label}"]`).count(), 0, `${cli.label}'s version row repeats its icon`)
  // A missing CLI's row offering it on the new-conversation page, to the administrators that page
  // offers the install to; nothing to offer otherwise.
  const offer = version.getByRole('switch', { name: t('cliSettings.offerInstall.label', { label: cli.label }), exact: true })
  assert.equal(await offer.count(), cli.state === 'missing' && admin ? 1 : 0, `${cli.label}: offer to install`)
  assert.equal(await panel.getByRole('region', { name: t('cliSettings.git.title'), exact: true }).count(), cli.agent === 'claude' ? 1 : 0, `${cli.label}: Git group`)

  // A badge only when something needs doing; the vendor, and the version once there is one.
  const header = page.locator('header').filter({ has: page.getByRole('heading', { name: cli.label, exact: true }) })
  await header.getByText(cli.version ? `${cli.vendor} · ${t('cliSettings.header.version', { version: cli.version })}` : cli.vendor, { exact: true }).waitFor()
  for (const state of ['outdated', 'missing', 'disabled']) {
    assert.equal(await header.getByText(t(STATUS[state]), { exact: true }).count(), cli.state === state ? 1 : 0, `${cli.label}: header badge ${state}`)
  }
  return { panel, version, offer }
}

/**
 * A CLI that is not there, on a computer: one state with its install, the switch that hides it from
 * new conversations, and no tab, nothing of it being settable yet.
 */
async function checkMissing(page, cli, { admin }) {
  const main = page.locator('main')
  await main.getByText(t('cliMissing.title', { label: cli.label }), { exact: true }).waitFor()
  assert.equal(await page.getByRole('tablist', { name: cli.label, exact: true }).count(), 0, `${cli.label}: no tab before it is installed`)
  assert.equal(await main.getByRole('button', { name: t('agent.install.action', { version: cli.preferred }), exact: true }).count(), admin ? 1 : 0, `${cli.label}: install`)
  if (!admin) await main.getByText(t('cliMissing.member'), { exact: true }).waitFor()
  // Anyone may ask again, once it was installed by hand; whoever cannot install it here reads which version to get.
  assert.equal(await main.getByText(`${t('cliUpdates.recommended')} ${cli.preferred}`, { exact: true }).count(), admin ? 0 : 1, `${cli.label}: the version to get`)
  const asks = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/agents' && new URL(request.url()).search.includes('refresh'))
  await main.getByRole('button', { name: t('cliVersion.check'), exact: true }).click()
  await asks
  const offer = main.getByRole('switch', { name: t('cliSettings.offerInstall.label', { label: cli.label }), exact: true })
  assert.equal(await offer.count(), admin ? 1 : 0, `${cli.label}: offer to install`)
  return { offer }
}

/** One tab's panel: the groups it shows, in order. */
async function checkPanel(page, agent, tab, { admin }) {
  const panel = page.getByRole('tabpanel')
  const group = (key) => panel.getByRole('region', { name: t(key), exact: true })
  if (tab === 'defaults') {
    await group('cliDefaults.group.title').getByText(t('cliDefaults.mcp.label'), { exact: true }).waitFor()
  } else if (tab === 'accounts' && agent === 'opencode') {
    if (admin) await group('opencodeProviders.connected.title').waitFor()
    else await panel.getByText(t('opencodeProviders.adminOnly.title'), { exact: true }).waitFor()
  } else if (tab === 'accounts') {
    const own = agent === 'claude' ? 'claudeAccounts' : 'accounts'
    // The add button sits in the group's heading, the empty state inside the group.
    await group(`${own}.existing.title`).getByRole('button', { name: t(`${own}.create.open`), exact: true }).waitFor()
    await group(`${own}.existing.title`).getByText(t(`${own}.empty.title`), { exact: true }).waitFor()
    // The host CLI's sign-in comes first, for administrators, on the CLIs that have one.
    const host = !admin || agent === 'antigravity' ? [] : [t(agent === 'claude' ? 'claudeAccounts.host.group' : 'hostLogin.group')]
    const groups = await panel.getByRole('region').evaluateAll((sections) => sections.map((section) => section.getAttribute('aria-label')))
    assert.deepEqual(groups, [...host, t(`${own}.existing.title`)], `${agent}'s accounts`)
  } else if (tab === 'endpoints') {
    await group('opencodeProviders.custom.title').waitFor()
  } else if (tab === 'models') {
    await panel.getByText(t('opencodeProviders.models.empty.title'), { exact: true }).waitFor()
  }
}

/** Every tab after General, by a click: each one writes `?section=` and shows its own groups. */
async function checkTabs(page, cli, { admin }) {
  const tabs = page.getByRole('tablist', { name: cli.label, exact: true })
  for (const tab of tabsOf(cli.agent, admin).slice(1)) {
    await tabs.getByRole('tab', { name: tabLabel(cli.agent, tab), exact: true }).click()
    await page.waitForURL((url) => url.pathname === `/settings/${cli.agent}` && sectionOf(url) === tab)
    await tabs.getByRole('tab', { name: tabLabel(cli.agent, tab), selected: true, exact: true }).waitFor()
    await checkPanel(page, cli.agent, tab, { admin })
  }
}

/** The Version group's explanation, whose first line is the only text that differs between the Server and Desktop editions. */
async function checkVersionHint(page, edition) {
  const version = page.getByRole('tabpanel').getByRole('region', { name: t('cliSettings.version.title'), exact: true })
  await version.getByRole('button', { name: t('cliSettings.version.title'), exact: true }).hover()
  // By the text both editions share: the switch under the pointer may have its own tooltip.
  const hint = page.getByRole('tooltip').filter({ hasText: t('cliUpdates.explanation') })
  await hint.waitFor({ state: 'attached' })
  const text = await hint.textContent()
  await page.mouse.move(0, 0)
  // Behind which copy runs, since the location is read there too.
  const other = edition === 'desktop' ? 'server' : 'desktop'
  assert.ok(text.includes(t(`cliUpdates.description.${edition}`)) && !text.includes(t(`cliUpdates.description.${other}`)), `${edition} version hint: ${text}`)
}

/** Claude Code's General tab: the commit signature switch, once the account's settings are read. */
async function signatureSwitch(page) {
  const git = page.getByRole('tabpanel').getByRole('region', { name: t('cliSettings.git.title'), exact: true })
  await git.getByText(t('cliSettings.attribution.title'), { exact: true }).waitFor()
  const signature = git.getByRole('switch', { name: t('cliSettings.attribution.label'), exact: true })
  // Disabled until the account's settings arrive, showing the default meanwhile.
  await git.locator('[role="switch"]:enabled').waitFor()
  return signature
}

/** « Never ask in Allow everything », ready to use, with the risk one tap or hover away. */
async function neverAskSwitch(page, say = t) {
  const group = page.getByRole('tabpanel').getByRole('region', { name: say('cliSettings.permissions.title'), exact: true })
  await group.locator('[role="switch"]:enabled').waitFor()
  return { group, toggle: group.getByRole('switch', { name: say('cliSettings.neverAsk.label'), exact: true }) }
}
async function checkNeverAskRisk(page, group, shot, say = t) {
  const info = group.getByRole('button', { name: say('cliSettings.neverAsk.title'), exact: true })
  await info.scrollIntoViewIfNeeded()
  await (page.viewportSize().width < 500 ? info.tap() : info.hover())
  const hint = page.getByText(say('cliSettings.neverAsk.hint'), { exact: true }).first()
  await hint.waitFor()
  const box = await hint.boundingBox()
  const { width, height } = page.viewportSize()
  assert.ok(box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= height, `the risk leaves the screen: ${JSON.stringify(box)}`)
  await shoot(page, shot)
  await page.keyboard.press('Escape')
  await page.mouse.move(0, 0)
}

/** The thread's line for a request accepted by itself: readable without opening anything, within the screen. */
async function checkAcceptedLine(context, name) {
  const view = current = await context.newPage()
  view.on('pageerror', (error) => errors.push(`${name}: ${error.message}`))
  const reason = 'Dangerous rm operation on possibly-empty variable path: $BUILD_OUTPUT_DIRECTORY/*.log in `rm -f $BUILD_OUTPUT_DIRECTORY/*.log` (rewrite it as "${BUILD_OUTPUT_DIRECTORY:?}"/*.log or use a literal path)'
  const notice = (id, reason) => ({ kind: 'item', key: id, item: { kind: 'notice', id, code: 'claude_permission_auto_accepted', text: 'Accepted automatically', details: { tool: 'Bash', reason } } })
  for (const locale of ['fr', 'en']) {
    const say = translator(locale)
    await mountComponent(view, 'src/components/chat/ChatThread.tsx', { conversationId: 'fixture', rows: [notice('a', reason), notice('b', null)] }, { locale })
    const lines = view.locator('[data-auto-accepted]')
    await lines.getByText(say('claude.notice.autoAcceptedReason', { reason }), { exact: true }).waitFor()
    await lines.getByText(say('claude.notice.autoAccepted'), { exact: true }).waitFor()
    assert.ok(await view.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: the line overflows`)
    await shoot(view, `accepted-${name}-${locale}.png`)
  }
  await view.close()
}

/**
 * The Desktop edition's server, started as its launcher does it (apps/desktop/src/server.ts):
 * SILLAGE_PROFILE=desktop, the session handed over on descriptor 3, a database of its own.
 */
async function startDesktop() {
  const env = { ...stack.env, SILLAGE_PROFILE: 'desktop', SILLAGE_HANDSHAKE_FD: '3', SILLAGE_PORT: String(await freePort()), SILLAGE_DATA_DIR: join(stack.data, 'desktop') }
  const server = stack.run('desktop server', ['--import', 'tsx', 'src/main.ts'], { env, stdio: ['pipe', 'pipe', 'pipe', 'pipe'] })
  return new Promise((resolve, reject) => {
    let line = ''
    server.stdio[3].on('data', (chunk) => {
      line += chunk
      if (!line.includes('\n')) return
      const { port, session } = JSON.parse(line.slice(0, line.indexOf('\n')))
      resolve({ base: `http://127.0.0.1:${port}`, session })
    })
    server.once('exit', (code) => reject(new Error(`The desktop server exited (${code}):\n${server.diagnostics}`)))
  })
}

const stack = await startStack({ config: disabledAgents(...CLIS.map((cli) => cli.agent)) })
const errors = []
let current = stack.page
try {
  const { page, context } = stack
  page.setDefaultTimeout(15_000)
  // Booted while the Server edition is checked, used last.
  const desktop = startDesktop()
  desktop.catch(() => {})
  const asked = await answerCliRoutes(context)
  // The page's requests go through the routes above; the API context's reach the server.
  const served = (await (await context.request.get('/api/agents')).json()).agents
  for (const cli of CLIS) {
    cli.preferred = served.find((entry) => entry.agent === cli.agent).preferredVersion
    cli.version = cli.state === 'current' ? cli.preferred : cli.installed ?? null
  }
  const created = await context.request.post('/api/users', { data: { ...MEMBER, displayName: 'Sam', isAdmin: false } })
  assert.ok(created.ok(), await created.text())

  // 1. The list: the six CLIs in the Agents group, in builtinAgentSchema's order, before the usage
  //    limits and the agents' tools; a vendor's name finds its CLI.
  await page.goto('/settings')
  const list = page.locator('[data-settings-list]')
  const agents = list.getByRole('list', { name: t('settings.group.agents'), exact: true })
  // The dots wait for the CLIs' versions, which come after the list.
  await agents.locator('a[href="/settings/codex"] .desk-side-dot').waitFor()
  assert.deepEqual(await agentEntries(page), agentGroup({ admin: true }))
  const search = page.getByRole('searchbox', { name: t('settings.search'), exact: true })
  // Grok's vendor; Voice, whose providers include xAI, matches it too.
  // What a search finds, category by category, the best first; their settings stand under them.
  const clis = async () => (await list.locator('a:not([data-setting])').allInnerTexts()).filter((name) => CLIS.some((cli) => cli.label === name))
  await search.fill('xAI')
  await list.getByRole('link', { name: 'Claude Code', exact: true }).waitFor({ state: 'detached' })
  assert.deepEqual(await clis(), ['Grok Build'])
  // The words of the entries these pages replaced still find them: the plans and services each
  // accounts entry named, and the plurals of the versions and accounts entries, which search, as
  // a substring, cannot reach from a singular.
  const every = CLIS.map((cli) => cli.label)
  for (const [words, found] of [['ChatGPT', ['Codex']], ['Gemini', ['Google Antigravity']], ['SuperGrok', ['Grok Build']], ['clés API', every], ['versions', every]]) {
    await search.fill(words)
    // A dot's words are read after the name.
    await list.getByRole('link', { name: new RegExp(`^${found[0]}`) }).first().waitFor()
    assert.deepEqual(await clis(), found, words)
  }
  await search.press('Escape')
  await agents.getByRole('link', { name: 'Claude Code', exact: true }).waitFor()

  // 2. Each CLI's page from its entry: header, tabs, each tab's panel.
  for (const cli of CLIS) {
    await agents.locator(`a[href="/settings/${cli.agent}"]`).click()
    await page.waitForURL((url) => url.pathname === `/settings/${cli.agent}` && !url.search)
    await agents.locator(`a[href="/settings/${cli.agent}"][aria-current="page"]`).waitFor()
    assert.equal(await list.locator('a[aria-current="page"]').count(), 1)
    const { offer } = await checkGeneral(page, cli, { admin: true })
    if (cli.state === 'missing') {
      // The new-conversation page's « hide » on a missing CLI, readable and reversible here.
      assert.equal(await offer.getAttribute('aria-checked'), 'true')
      for (const hidden of [[cli.agent], []]) {
        const hiding = saved(page, 'hiddenAgents')
        await offer.click()
        assert.ok((await hiding).ok())
        assert.deepEqual((await settingsOf(context)).hiddenAgents, hidden)
        await page.waitForFunction(([name, checked]) => document.querySelector(`[role="switch"][aria-label="${name}"]`)?.getAttribute('aria-checked') === checked,
          [t('cliSettings.offerInstall.label', { label: cli.label }), String(hidden.length === 0)])
      }
    }
    if (cli.agent === 'codex') await shoot(page, 'codex-general.png')
    if (cli.state !== 'missing') await checkTabs(page, cli, { admin: true })
  }
  await shoot(page, 'copilot-accounts.png')

  // A tab replaces the page's history entry instead of adding one (CliSettingsPage.tsx, as on the
  // voice and instructions pages): Back does not return to the previous tab, it leaves the CLI page
  // for the page, and tab, before it.
  await agents.getByRole('link', { name: 'Claude Code', exact: true }).click()
  await page.waitForURL((url) => url.pathname === '/settings/claude')
  const claudeTabs = page.getByRole('tablist', { name: 'Claude Code', exact: true })
  for (const tab of ['defaults', 'accounts', 'general']) {
    await claudeTabs.getByRole('tab', { name: tabLabel('claude', tab), exact: true }).click()
    await page.waitForURL((url) => url.pathname === '/settings/claude' && sectionOf(url) === tab)
    await checkPanel(page, 'claude', tab, { admin: true })
  }
  await page.goBack()
  await page.waitForURL((url) => url.pathname === '/settings/copilot' && sectionOf(url) === 'accounts')
  await page.getByRole('tablist', { name: 'GitHub Copilot', exact: true }).getByRole('tab', { name: tabLabel('copilot', 'accounts'), selected: true, exact: true }).waitFor()
  // A section the CLI has no tab for opens General: an unknown one, or OpenCode's Endpoints on Claude.
  for (const unknown of ['xyz', 'endpoints']) {
    await page.goto(`/settings/claude?section=${unknown}`)
    await checkGeneral(page, cliOf('claude'), { admin: true })
  }

  // OpenCode's endpoints come from Sillage's database: neither a read on its way nor a failed one
  // may pass for an empty list, whose next step would be declaring an endpoint again.
  const endpoints = page.getByRole('tabpanel').getByRole('region', { name: t('opencodeProviders.custom.title'), exact: true })
  const noEndpoint = endpoints.getByText(t('opencodeProviders.custom.empty.title'), { exact: true })
  const declaredPath = (url) => url.pathname === '/api/opencode/custom-providers'
  let release
  const held = new Promise((resolve) => { release = resolve })
  await page.route(declaredPath, async (route) => { await held; await route.fallback() })
  await page.goto('/settings/opencode?section=endpoints')
  await endpoints.getByRole('status', { name: t('desk.state.loading'), exact: true }).waitFor()
  assert.equal(await noEndpoint.count(), 0, 'no empty state while the endpoints load')
  release()
  await noEndpoint.waitFor()
  await page.unroute(declaredPath)
  await page.route(declaredPath, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: REFUSED } } }))
  await page.goto('/settings/opencode?section=endpoints')
  const failed = endpoints.getByRole('alert')
  await failed.getByText(t('opencodeProviders.custom.loadFailed'), { exact: true }).waitFor()
  assert.equal(await noEndpoint.count(), 0, 'no empty state after a failed read')
  assert.equal(await page.getByRole('button', { name: t('opencodeProviders.custom.add.open'), exact: true }).isDisabled().catch(() => true), true)
  await page.unroute(declaredPath)
  await failed.getByRole('button', { name: t('editor.retry'), exact: true }).click()
  await noEndpoint.waitFor()

  // 3. The addresses the per-kind pages had lead to the CLI's page, on the tab that replaced them.
  const firstOutdated = served.find((entry) => cliOf(entry.agent)?.state === 'outdated').agent
  for (const [from, to] of [
    ['/settings/cli', '/settings/claude?section=defaults'],
    // The versions page listed every CLI: an administrator lands on the first one to update.
    ['/settings/cli-versions', `/settings/${firstOutdated}`],
    ['/settings/comptes-grok', '/settings/grok?section=accounts'],
    ['/settings/fournisseurs-opencode', '/settings/opencode?section=accounts'],
  ]) {
    await page.goto(from)
    await page.waitForURL((url) => url.pathname + url.search === to)
    const target = new URL(to, stack.base)
    const agent = target.pathname.split('/').at(-1)
    // One that is not there yet has nobody to sign in: its page says so, and offers to install it.
    if (cliOf(agent).state === 'missing') { await checkMissing(page, cliOf(agent), { admin: true }); continue }
    await page.getByRole('tablist', { name: cliOf(agent).label, exact: true })
      .getByRole('tab', { name: tabLabel(agent, sectionOf(target)), selected: true, exact: true }).waitFor()
    await checkPanel(page, agent, sectionOf(target), { admin: true })
  }
  // The query string carries over: `reconnect=1` (the Claude sign-in expiry notification's button)
  // reaches the Accounts tab. There an administrator's page uses it up: it starts the host CLI's
  // sign-in once, in its window (this check's route refuses it), and drops the parameter so a
  // reload does not start another. A member's page keeps it, below.
  const visited = []
  const visit = (frame) => { if (frame === page.mainFrame()) visited.push(new URL(frame.url())) }
  page.on('framenavigated', visit)
  const started = page.waitForRequest((request) => request.method() === 'POST' && new URL(request.url()).pathname === '/api/claude-accounts/host-login')
  await page.goto('/settings/comptes-claude?reconnect=1')
  await started
  const signIn = page.getByRole('dialog', { name: t('claudeAccounts.hostLogin.title'), exact: true })
  await signIn.waitFor()
  await page.waitForURL((url) => url.pathname === '/settings/claude' && url.search === '?section=accounts')
  page.off('framenavigated', visit)
  assert.ok(visited.some((url) => url.pathname === '/settings/claude' && url.search === '?section=accounts&reconnect=1'),
    `the redirect keeps reconnect=1: ${visited.map((url) => url.pathname + url.search).join(' → ')}`)
  assert.equal(asked.signIns, 1)
  // Not the refusal itself: under the dev server's StrictMode the window started on arrival keeps
  // saying it is starting (see the report on HostSignInButton); a production build shows it.
  await signIn.getByRole('button', { name: t('common.close'), exact: true }).click()
  await signIn.waitFor({ state: 'detached' })

  // 4. Claude Code's commit signature: on by default, off survives a reload, stored for this account only.
  await page.goto('/settings/claude')
  let signature = await signatureSwitch(page)
  assert.equal(await signature.getAttribute('aria-checked'), 'true')
  const settingsPath = (url) => url.pathname === '/api/me/settings'
  let send
  const sending = new Promise((resolve) => { send = resolve })
  await page.route(settingsPath, async (route) => {
    if (route.request().method() === 'PATCH') await sending
    await route.fallback()
  })
  const signing = saved(page, 'cliOptions')
  // Handled now, awaited below: an assertion failing in between closes the browser, and this wait's
  // rejection would otherwise replace the assertion's message with "page closed".
  signing.catch(() => {})
  await signature.click()
  // Shown off at once, and held until the server answers: a second change could come back first.
  await page.waitForFunction((name) => document.querySelector(`[role="switch"][aria-label="${name}"]`)?.getAttribute('aria-checked') === 'false',
    t('cliSettings.attribution.label'))
  assert.equal(await signature.isDisabled(), true, 'the switch waits for its save')
  send()
  const response = await signing
  assert.ok(response.ok(), await response.text())
  await page.unroute(settingsPath)
  await page.waitForFunction((name) => document.querySelector(`[role="switch"][aria-label="${name}"]`)?.disabled === false,
    t('cliSettings.attribution.label'))
  assert.deepEqual(response.request().postDataJSON(), { cliOptions: { claude: { attribution: false } } })
  await page.reload()
  signature = await signatureSwitch(page)
  assert.equal(await signature.getAttribute('aria-checked'), 'false')
  assert.equal((await settingsOf(context)).cliOptions.claude.attribution, false)
  await shoot(page, 'claude-general.png')

  // Its « Never ask » switch: off by default, the risk in its hint, on survives a reload beside the signature.
  let never = await neverAskSwitch(page)
  assert.equal(await never.toggle.getAttribute('aria-checked'), 'false')
  await checkNeverAskRisk(page, never.group, 'never-ask-hint.png')
  const accepting = saved(page, 'cliOptions')
  await never.toggle.click()
  const accepted = await accepting
  assert.ok(accepted.ok(), await accepted.text())
  assert.deepEqual(accepted.request().postDataJSON(), { cliOptions: { claude: { neverAskInBypass: true } } })
  await page.reload()
  never = await neverAskSwitch(page)
  assert.equal(await never.toggle.getAttribute('aria-checked'), 'true')
  assert.deepEqual((await settingsOf(context)).cliOptions.claude, { attribution: false, neverAskInBypass: true })
  await checkAcceptedLine(context, 'desktop')
  current = page
  await checkVersionHint(page, 'server')
  // Reading the version again probes every CLI.
  const probing = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/agents' && new URL(request.url()).searchParams.has('refresh'))
  // In words on a computer when nothing else is to be done about the version, an icon beside an install.
  const probe = page.locator('main').getByRole('button', { name: t('cliVersion.check'), exact: true }).or(page.locator('main').getByRole('button', { name: t('cliUpdates.check'), exact: true }))
  await probe.click()
  await probing
  await probe.waitFor()

  // A member: the same six entries without the administrator's dots or tools, no install button,
  // OpenCode's providers left to administrators, and its own signature, still on.
  const member = await stack.newContext({ signIn: false })
  await stack.signIn(member, MEMBER)
  const memberAsked = await answerCliRoutes(member)
  await finishFirstRun(member)
  assert.equal((await settingsOf(member)).cliOptions.claude.attribution, true)
  const view = current = await member.newPage()
  view.setDefaultTimeout(15_000)
  view.on('pageerror', (error) => errors.push(`member: ${error.message}`))
  await view.goto('/settings/codex')
  await checkGeneral(view, cliOf('codex'), { admin: false })
  assert.deepEqual(await agentEntries(view), agentGroup({ admin: false }))
  await view.goto('/settings/opencode')
  await checkGeneral(view, cliOf('opencode'), { admin: false })
  await checkTabs(view, cliOf('opencode'), { admin: false })
  await view.goto('/settings/opencode?section=endpoints')
  await checkGeneral(view, cliOf('opencode'), { admin: false })
  await view.goto('/settings/comptes-claude?reconnect=1')
  await view.waitForURL((url) => url.pathname + url.search === '/settings/claude?section=accounts&reconnect=1')
  await checkPanel(view, 'claude', 'accounts', { admin: false })
  assert.equal(new URL(view.url()).search, '?section=accounts&reconnect=1', 'nothing on a member\'s page uses reconnect=1')
  assert.equal(memberAsked.signIns, 0)
  await view.goto('/settings/claude')
  assert.equal(await (await signatureSwitch(view)).getAttribute('aria-checked'), 'true')
  assert.equal(await (await neverAskSwitch(view)).toggle.getAttribute('aria-checked'), 'false', 'another account keeps its own choice')
  await member.close()

  // 5. A phone: OpenCode's five tabs scroll in a row of chips and its update button stays within reach.
  const phone = await stack.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const phoneAsked = await answerCliRoutes(phone)
  const small = current = await phone.newPage()
  small.setDefaultTimeout(15_000)
  small.on('pageerror', (error) => errors.push(`phone: ${error.message}`))
  await small.goto('/settings/opencode')
  await checkGeneral(small, cliOf('opencode'), { admin: true })
  const fits = async () => {
    const width = await small.evaluate(() => innerWidth)
    const overflow = await small.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert.ok(overflow <= 0, `the page scrolls sideways by ${overflow}px at ${width}px`)
    // Each label inside its own chip, on one line, and the chosen one whole on the screen: the
    // row scrolls sideways for the others, which the one cut by the edge says (Tabs.tsx).
    const tabs = await small.getByRole('tablist', { name: 'OpenCode', exact: true }).getByRole('tab').evaluateAll((nodes) => nodes.map((tab) => {
      const range = document.createRange()
      range.selectNodeContents(tab)
      const box = tab.getBoundingClientRect()
      const text = range.getBoundingClientRect()
      return { label: tab.textContent, selected: tab.getAttribute('aria-selected') === 'true', top: box.top, left: box.left, right: box.right, textLeft: text.left, textRight: text.right }
    }))
    assert.equal(tabs.length, 5)
    for (const tab of tabs) {
      assert.equal(tab.top, tabs[0].top, `${tab.label} is on a line of its own at ${width}px`)
      if (tab.selected) assert.ok(tab.left >= 0 && tab.right <= width, `tab ${tab.label} leaves the ${width}px screen: ${JSON.stringify(tab)}`)
      assert.ok(tab.textLeft >= tab.left && tab.textRight <= tab.right, `${tab.label} spills out of its tab at ${width}px: ${JSON.stringify(tab)}`)
    }
  }
  await fits()
  // The narrower phones too, where equal columns ran « Fournisseurs » into « Adresses ».
  await small.setViewportSize({ width: 360, height: 780 })
  await fits()
  await small.setViewportSize({ width: 390, height: 844 })
  const update = small.getByRole('button', { name: t('cliUpdates.update', { version: cliOf('opencode').preferred }), exact: true })
  await update.scrollIntoViewIfNeeded()
  const box = await update.boundingBox()
  assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 844, `update button at ${JSON.stringify(box)}`)
  // A trial click: visible, enabled and not covered, without starting an install.
  await update.click({ trial: true })
  await shoot(small, 'phone-opencode.png')
  await small.getByRole('tablist', { name: 'OpenCode', exact: true }).getByRole('tab', { name: tabLabel('opencode', 'models'), exact: true }).tap()
  await small.waitForURL((url) => sectionOf(url) === 'models')
  await checkPanel(small, 'opencode', 'models', { admin: true })
  await fits()
  await small.goto('/settings/claude')
  await checkNeverAskRisk(small, (await neverAskSwitch(small)).group, 'phone-never-ask-hint.png')
  await checkAcceptedLine(phone, 'phone')
  await phone.close()
  const abroad = await stack.newContext({ locale: 'en', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  await answerCliRoutes(abroad)
  const translated = current = await abroad.newPage()
  translated.on('pageerror', (error) => errors.push(`English phone: ${error.message}`))
  await translated.goto('/settings/claude')
  const english = translator('en')
  await checkNeverAskRisk(translated, (await neverAskSwitch(translated, english)).group, 'phone-never-ask-hint-en.png', english)
  await translated.setViewportSize({ width: 1280, height: 800 })
  await shoot(translated, 'never-ask-en.png')
  await abroad.close()

  // 6. The Desktop edition: its server only answers its own address (Host and Origin checks refuse
  //    Vite's proxy), so the window opens on that address and this check fetches the page's modules
  //    from the stack's Vite dev server: the same web, no build.
  const { base, session } = await desktop
  const launcher = await stack.newContext({ baseURL: base, signIn: false })
  await launcher.addCookies([{ name: 'sillage_session', value: session, url: base }])
  await launcher.route((url) => url.origin === base && !/^\/(api|s)\//.test(url.pathname), async (route) => {
    const { pathname, search } = new URL(route.request().url())
    await route.fulfill({ response: await route.fetch({ url: `${stack.base}${pathname}${search}` }) })
  })
  const desktopAsked = await answerCliRoutes(launcher)
  assert.equal((await (await launcher.request.get('/api/system/instance')).json()).profile, 'desktop')
  await finishFirstRun(launcher)
  const desk = current = await launcher.newPage()
  desk.setDefaultTimeout(20_000)
  desk.on('pageerror', (error) => errors.push(`desktop: ${error.message}`))
  await desk.goto('/settings/claude')
  await checkGeneral(desk, cliOf('claude'), { admin: true })
  // The launcher's account administers its machine: the same entries, pages and tabs.
  assert.deepEqual(await agentEntries(desk), agentGroup({ admin: true }))
  for (const cli of CLIS.slice(1)) {
    await desk.locator(`[data-settings-list] a[href="/settings/${cli.agent}"]`).click()
    await desk.waitForURL((url) => url.pathname === `/settings/${cli.agent}`)
    await checkGeneral(desk, cli, { admin: true })
  }
  await desk.locator('[data-settings-list]').getByRole('link', { name: 'Claude Code', exact: true }).click()
  signature = await signatureSwitch(desk)
  assert.equal(await signature.getAttribute('aria-checked'), 'true')
  const desktopSigning = saved(desk, 'cliOptions')
  await signature.click()
  assert.ok((await desktopSigning).ok())
  assert.equal((await settingsOf(launcher)).cliOptions.claude.attribution, false)
  await desk.waitForFunction((name) => document.querySelector(`[role="switch"][aria-label="${name}"]`)?.getAttribute('aria-checked') === 'false', t('cliSettings.attribution.label'))
  await checkVersionHint(desk, 'desktop')
  assert.equal(await (await neverAskSwitch(desk)).toggle.getAttribute('aria-checked'), 'false')
  await shoot(desk, 'desktop-claude.png')
  await launcher.close()

  assert.deepEqual([...stack.errors, ...errors], [])
  assert.deepEqual([asked, memberAsked, phoneAsked, desktopAsked].map(({ installs }) => installs), [0, 0, 0, 0], 'no install was attempted')
  console.log(`CLI settings UI check passed: list, six pages and their tabs, old addresses, commit signature, never ask, member, phone, Desktop. Shots in ${shots}`)
} catch (error) {
  await current?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await stack.stop()
}
