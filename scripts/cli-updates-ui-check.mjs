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

// Exercise both profiles with isolated databases and deterministic CLI installation states.
// Queue safety and access control are covered by cli-updates.test.ts; no host CLI is installed here.
// Each CLI has a settings page of its own (/settings/<cli>): its version sits on the General tab,
// and the settings list puts a dot on the entry of a CLI an administrator has to update.
const root = fileURLToPath(new URL('../', import.meta.url))
const scratch = await mkdtemp(join(tmpdir(), 'sillage-cli-updates-ui-'))
const children = []
const shots = join(scratch, 'screenshots')
await mkdir(shots, { recursive: true })
let browser

const AGENTS = ['claude', 'codex', 'opencode', 'grok', 'antigravity', 'copilot']
const LABELS = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', grok: 'Grok Build', antigravity: 'Google Antigravity', copilot: 'GitHub Copilot' }
/** Every state a version row or a CLI page's header can name. */
const STATES = ['À jour', 'Mise à jour disponible', 'Version plus récente', 'Version non vérifiée', 'Non installé', 'Désactivé']
/** The update dot at the corner of a settings entry's icon: `UpdateDot` on a phone, the Side part's own on a computer. */
const DOT = '.rounded-full.bg-accent, .desk-side-dot'
/** What a computer's version line says under the version, where a phone names the recommended one. */
const DETAILS = {
  'À jour': () => 'À jour',
  'Mise à jour disponible': (version) => `La ${version} est la version vérifiée avec Sillage`,
  'Version plus récente': (version) => `Sillage est vérifié avec la ${version}`,
  'Version non vérifiée': () => 'Version non vérifiée',
  'Désactivé': () => 'Désactivé',
}
const isPhone = (page) => page.viewportSize().width < 768

async function start(profile) {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  const config = join(scratch, `${profile}.toml`)
  await writeFile(config, AGENTS.map((agent) => `[agents.${agent}]\nenabled = false`).join('\n'))
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
    cwd: join(root, 'apps/server'),
    env: { ...process.env, SILLAGE_PROFILE: profile, SILLAGE_HANDSHAKE_FD: '3', SILLAGE_PORT: String(port),
      SILLAGE_HOST: '127.0.0.1', SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: join(scratch, profile),
      SILLAGE_WEB_ROOT: join(root, 'apps/web/dist') },
    stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
  })
  children.push(child)
  let diagnostics = ''
  let handshake = ''
  child.stdout.on('data', (chunk) => { diagnostics = (diagnostics + chunk).slice(-6000) })
  child.stderr.on('data', (chunk) => { diagnostics = (diagnostics + chunk).slice(-6000) })
  child.stdio[3].on('data', (chunk) => { handshake += chunk })
  const base = `http://127.0.0.1:${port}`
  for (let i = 0; i < 300; i++) {
    if (child.exitCode !== null) throw new Error(diagnostics)
    if ((profile !== 'desktop' || handshake.includes('\n')) && await fetch(`${base}/api/health`).then((r) => r.ok).catch(() => false)) {
      return { base, session: profile === 'desktop' ? JSON.parse(handshake).session : null }
    }
    await delay(100)
  }
  throw new Error(`Startup timed out: ${diagnostics}`)
}

/**
 * Pages come from apps/web/dist, and `vite build` empties that folder before writing it again: a
 * build started beside this check serves a bare 404, which would otherwise read as a settings page
 * that lost its CLI list.
 */
function assertServed(response) {
  assert.ok(response?.ok(), `${response?.url()} answered ${response?.status()}: apps/web/dist is missing or being rebuilt`)
}

/** The settings list: beside the page on a wide screen; on a phone, the page its back button opens. */
async function settingsList(page) {
  const menu = page.getByRole('navigation', { name: 'Réglages', exact: true })
  if (!await menu.isVisible()) await page.locator('[data-back]').click()
  await menu.waitFor()
  return menu
}

/** A CLI's page, opened from its entry in the settings list: it opens on its General tab. */
async function openCli(page, agent) {
  const menu = await settingsList(page)
  await menu.getByRole('link', { name: new RegExp(`^${LABELS[agent]}`) }).click()
  await page.waitForURL((url) => url.pathname === `/settings/${agent}`)
  await page.getByRole('heading', { name: LABELS[agent], exact: true }).waitFor()
  // On a computer a CLI that is not there is one state with its install: it has no tab yet.
  if (agent === 'grok' && !isPhone(page)) await page.locator('main').getByText(`${LABELS[agent]} n’est pas installé`, { exact: true }).waitFor()
  else await page.getByRole('tab', { name: 'Général', exact: true, selected: true }).waitFor()
}

/** Another tab of the CLI's page, kept in the address so a link or a reload opens it again. */
/** Opens a tab of the CLI page; General is the page's own address, without `?section=`. */
async function cliTab(page, name, section) {
  await page.getByRole('tab', { name, exact: true }).click()
  await page.getByRole('tab', { name, exact: true, selected: true }).waitFor()
  assert.equal(new URL(page.url()).searchParams.get('section'), section === 'general' ? null : section)
}

const versionGroup = (page) => page.locator('main').getByRole('region', { name: 'Version', exact: true })
/** The version row no longer names its CLI (the page's header does): it is the row giving the recommended version, the group's first. */
const versionRow = (page) => isPhone(page) ? versionGroup(page).getByRole('listitem').filter({ hasText: 'Version recommandée' }) : versionGroup(page).getByRole('listitem').first()
/** Where the row says why and what is under way: in itself on a phone, under itself on a computer. */
const versionWords = (page) => isPhone(page) ? versionRow(page) : versionGroup(page)
const pageHeader = (page, agent) => page.getByRole('heading', { name: LABELS[agent], exact: true }).locator('xpath=ancestor::header[1]')
/** The button that installs: a computer's says the version alone, its line saying already that one waits. */
const updateTo = (page, version) => isPhone(page) ? `Mettre à jour vers ${version}` : `Installer ${version}`

/**
 * What a CLI's General tab says of its version. `title` is what the row leads with (the installed
 * version, or why there is none) and `badge` its state; `header` the line under the CLI's name and
 * `attention` the header's badge, only for a CLI to install, enable or update; `actions` the
 * buttons the row offers. The header line is waited for first: it changes with the version.
 */
async function checkVersion(page, agent, { title, badge = null, recommended, header, attention = null, actions = [], member = false }) {
  const head = pageHeader(page, agent)
  await head.getByText(header, { exact: true }).waitFor()
  if (!isPhone(page)) return checkDeskVersion(page, agent, { title, badge, recommended, attention, actions, member })
  for (const state of STATES) assert.equal(await head.getByText(state, { exact: true }).count(), state === attention ? 1 : 0, `${agent} header: ${state}`)
  const row = versionRow(page)
  await row.getByText(`Version recommandée ${recommended}`, { exact: true }).waitFor()
  // The recommended version repeats the title when the installed one is current.
  assert.equal(await row.getByText(title, { exact: true }).count(), title === recommended ? 2 : 1, `${agent} title`)
  for (const state of STATES.filter((state) => state !== title)) {
    assert.equal(await row.getByText(state, { exact: true }).count(), state === badge ? 1 : 0, `${agent} badge: ${state}`)
  }
  assert.equal(await row.getByText(LABELS[agent], { exact: true }).count(), 0, 'The header names the CLI, not its version row')
  assert.deepEqual(await row.getByRole('button').allInnerTexts(), actions, `${agent} actions`)
  // Claude Code alone has a Git group; the offer to install shows while a CLI is missing, to an
  // administrator, the only one it is offered to. Anyone else reads why the row has no button.
  assert.equal(await page.locator('main').getByRole('region', { name: 'Git', exact: true }).count(), agent === 'claude' ? 1 : 0)
  assert.equal(await page.getByRole('switch', { name: /^Proposer d'installer/ }).count(), agent === 'grok' && !member ? 1 : 0)
  assert.equal(await row.getByText('Réservé aux administrateurs', { exact: true }).count(), member && ['Mise à jour disponible', 'Non installé'].includes(attention) ? 1 : 0, `${agent}: administrators only`)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${agent} page overflows`)
}

/**
 * The same facts as a computer gives them: the installed version, what that means under it, a tag
 * only where there is something to know, and the way to read it all again always there.
 */
async function checkDeskVersion(page, agent, { title, badge, recommended, attention, actions, member }) {
  const main = page.locator('main')
  const install = actions.find((action) => action.startsWith('Installer') || action.startsWith('Mettre à jour'))
  if (attention === 'Non installé') {
    await main.getByText(`${LABELS[agent]} n’est pas installé`, { exact: true }).waitFor()
    assert.equal(await page.getByRole('tablist', { name: LABELS[agent], exact: true }).count(), 0, `${agent}: no tab before it is installed`)
    assert.equal(await main.getByRole('button', { name: `Installer ${recommended}`, exact: true }).count(), install ? 1 : 0, `${agent}: install`)
    assert.equal(await page.getByRole('switch', { name: /^Proposer d'installer/ }).count(), member ? 0 : 1)
  } else {
    const row = versionRow(page)
    await row.getByText(title, { exact: true }).first().waitFor()
    const state = badge ?? 'Version non vérifiée'
    await row.getByText(DETAILS[state](recommended), { exact: true }).first().waitFor()
    for (const other of ['Mise à jour disponible', 'Version plus récente']) assert.equal(await row.getByText(other, { exact: true }).count(), badge === other ? 1 : 0, `${agent} tag: ${other}`)
    assert.equal(await row.getByText(LABELS[agent], { exact: true }).count(), 0, 'The header names the CLI, not its version row')
    // The information button of the group is there too: only what acts is counted.
    const buttons = (await row.getByRole('button').evaluateAll((all) => all.map((one) => one.innerText.trim() || one.getAttribute('aria-label')))).filter((name) => name !== 'Version')
    assert.deepEqual(buttons, install ? ['Vérifier les versions', `Installer ${recommended}`] : ['Vérifier'], `${agent} actions`)
    assert.equal(await main.getByRole('region', { name: 'Git', exact: true }).count(), agent === 'claude' ? 1 : 0)
    assert.equal(await page.getByRole('switch', { name: /^Proposer d'installer/ }).count(), 0)
    assert.equal(await row.getByText('Réservé aux administrateurs', { exact: true }).count(), member && attention === 'Mise à jour disponible' ? 1 : 0, `${agent}: administrators only`)
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${agent} page overflows`)
}

/** Waits until exactly these CLIs' entries carry the update dot in the settings list. */
async function checkDots(page, expected) {
  const menu = await settingsList(page)
  for (const agent of AGENTS) {
    await menu.getByRole('link', { name: new RegExp(`^${LABELS[agent]}`) }).locator(DOT).waitFor({ state: expected.includes(agent) ? 'visible' : 'detached' })
  }
  assert.equal(await menu.getByRole('link').locator(DOT).count(), expected.length, 'No other entry carries a dot')
}

/** The version group's explanation: a tooltip under a mouse, a panel opened by a tap on a touch screen. */
async function readVersionHint(page, touch, ...texts) {
  const info = versionGroup(page).getByRole('button', { name: 'Version', exact: true })
  // Away first: once dismissed, a tooltip waits for the pointer to come back.
  if (!touch) await page.mouse.move(0, 0)
  await (touch ? info.click() : info.hover())
  const hint = page.getByText(texts[0]).first()
  for (const text of texts) await page.getByText(text).first().waitFor()
  await page.keyboard.press('Escape')
  await hint.waitFor({ state: 'hidden' })
}

/** Flips a switch of the General tab, which saves the change to the account at once: the saved settings. */
async function flip(page, name, patch) {
  const control = (checked) => page.getByRole('switch', { name, exact: true, checked })
  const was = await control(true).count() === 1
  const saved = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/me/settings' && response.request().method() === 'PATCH')
  await control(was).click()
  const response = await saved
  assert.ok(response.ok(), await response.text())
  assert.deepEqual(response.request().postDataJSON(), patch)
  await control(!was).waitFor()
  return response.json()
}

try {
  const instances = { desktop: await start('desktop'), server: await start('server') }
  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })
  for (const profile of ['desktop', 'server']) {
    const { base, session } = instances[profile]
    for (const width of [1440, 390]) {
      const touch = width === 390
      const context = await browser.newContext({ viewport: { width, height: 950 }, isMobile: touch, hasTouch: touch,
        serviceWorkers: 'block', locale: 'fr-FR' })
      await context.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
      if (session) await context.addCookies([{ name: 'sillage_session', value: session, url: base }])
      else {
        const auth = await context.request.post(`${base}/api/auth/${width === 1440 ? 'setup' : 'login'}`, {
          data: { username: 'tester', displayName: 'Tester', password: 'sillage-check-password' },
        })
        assert.ok(auth.ok(), await auth.text())
      }
      const settings = await context.request.patch(`${base}/api/me/settings`, { data: { onboarding: { pending: false } } })
      assert.ok(settings.ok(), await settings.text())
      // Every CLI, as the server lists them: Claude Code current, Codex behind and OpenCode ahead of
      // the recommended version, Grok Build missing, Antigravity disabled, Copilot's version unread.
      // OpenCode's system copy runs ahead of the one Sillage installed, which it sets aside.
      const cli = (agent, state) => ({ agent, binary: agent, enabled: true, installed: true, installable: true, managed: false,
        path: `C:\\Users\\Tester\\AppData\\Roaming\\npm\\${agent}.cmd`, reason: null, install: { status: 'idle' }, ...state })
      const entries = [
        cli('claude', { managed: true, version: '2.1.312', preferredVersion: '2.1.312' }),
        cli('codex', { version: '0.146.0', preferredVersion: '0.163.0' }),
        cli('opencode', { version: '1.99.0', preferredVersion: '1.19.3', managedVersion: '1.19.3' }),
        cli('grok', { installed: false, path: null, version: null, preferredVersion: '1.0.62', reason: 'not_on_path' }),
        cli('antigravity', { enabled: false, installed: false, installable: false, path: null, version: null, preferredVersion: '1.4.3', reason: 'disabled' }),
        cli('copilot', { version: null, preferredVersion: '1.0.129' }),
      ]
      const codex = entries[1]
      let installs = 0, refreshes = 0, catalogs = 0
      let rejectInstall = true
      // The installed version is a fixture: keep the window shown after an update out of the way.
      assert.ok((await context.request.patch(`${base}/api/me/settings`, { data: { whatsNew: { lastSeenVersion: null, showAfterUpdate: false } } })).ok())
      await context.route('**/api/system/version*', (route) => route.fulfill({ json: { version: '0.27.0', channel: profile, latest: '0.27.0', updateAvailable: false, releases: [], checkedAt: 1, checkError: null } }))
      await context.route('**/api/agents**', async (route) => {
        const url = new URL(route.request().url())
        if (url.pathname === '/api/agents') {
          if (url.searchParams.has('refresh')) refreshes++
          return route.fulfill({ json: { agents: entries } })
        }
        if (url.pathname.endsWith('/install')) {
          assert.equal(url.pathname, '/api/agents/codex/install')
          if (route.request().method() === 'DELETE') {
            codex.install = { status: 'idle' }
            return route.fulfill({ status: 204 })
          }
          if (rejectInstall) {
            rejectInstall = false
            return route.fulfill({ status: 503, json: { error: { code: 'test_offline', message: 'Test network unavailable' } } })
          }
          installs++
          codex.install = { status: 'queued', version: codex.preferredVersion, reason: 'sessions' }
          return route.fulfill({ status: 202, json: codex.install })
        }
        if (url.pathname.endsWith('/models')) {
          if (url.pathname.includes('/codex/')) catalogs++
          return route.fulfill({ json: { models: [{ value: 'model', displayName: codex.version === '0.146.0' ? 'Ancien modèle' : 'Nouveau modèle',
            description: '', hint: null, isDefault: true, efforts: [], defaultEffort: null, supportsFastMode: false }],
            modes: [], account: null, outputStyles: [], fastMode: null, agents: [], fetchedAt: Date.now() } })
        }
        if (url.pathname.endsWith('/usage')) return route.fulfill({ json: { plan: null, limitsAvailable: false, windows: [], credits: null, fetchedAt: Date.now() } })
        return route.continue()
      })
      const page = await context.newPage()
      page.setDefaultTimeout(15000)
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))

      // The former versions page opens the first CLI an administrator has to update, on its General tab.
      assertServed(await page.goto(`${base}/settings/cli-versions`))
      await page.waitForURL((url) => url.pathname === '/settings/codex' && url.search === '')
      await page.getByRole('heading', { name: 'Codex', exact: true }).waitFor()
      await page.getByRole('tab', { name: 'Général', exact: true, selected: true }).waitFor()
      if (!touch) assert.equal(await (await settingsList(page)).getByRole('link', { name: /^Codex/ }).getAttribute('aria-current'), 'page')
      // A default model, read from the catalog of the Codex installed now.
      await cliTab(page, 'Par défaut', 'defaults')
      await page.getByRole('combobox', { name: 'Modèle', exact: true }).click()
      await page.getByRole('option', { name: /Ancien modèle/ }).click()
      const before = catalogs
      assert.ok(before > 0)
      await cliTab(page, 'Général', 'general')
      await checkVersion(page, 'codex', { title: '0.146.0', badge: 'Mise à jour disponible', recommended: '0.163.0',
        header: 'OpenAI · version 0.146.0', attention: 'Mise à jour disponible', actions: ['Mettre à jour vers 0.163.0'] })
      // An older system copy: the update adds Sillage's own, which then runs.
      const added = 'L’installation ajoute une version gérée par Sillage, utilisée pour les prochaines sessions.'
      if (touch) {
        await versionRow(page).getByText('Installation système · emplacement', { exact: true }).click()
        await versionRow(page).getByText(added, { exact: true }).waitFor()
      } else {
        // On a computer the place is a line of its own, and which copy it is stands with the explanation.
        await versionGroup(page).getByRole('listitem').filter({ hasText: 'Emplacement' }).getByText(codex.path).first().waitFor()
        await readVersionHint(page, touch, added, 'Installé par le système.')
      }
      assert.equal(await versionWords(page).getByText(/Plus récente que la copie/).count(), 0)
      // What the version group is for, said for this edition.
      await readVersionHint(page, touch, profile === 'desktop' ? 'Gère les CLI utilisés par Sillage sur ton ordinateur.' : 'Gère les CLI partagés par les utilisateurs de ce serveur.')
      await page.screenshot({ path: join(shots, `${profile}-${width}-codex.png`), fullPage: true, animations: 'disabled' })
      // Only the CLI to update carries a dot in the settings list.
      await checkDots(page, ['codex'])

      // Every other CLI's General tab, from its entry in the list.
      await openCli(page, 'claude')
      await checkVersion(page, 'claude', { title: '2.1.312', badge: 'À jour', recommended: '2.1.312', header: 'Anthropic · version 2.1.312' })
      // Claude Code's signature on commits and pull requests: on by default, personal, saved at once.
      const signature = 'Signer les commits et les pull requests'
      await page.getByRole('switch', { name: signature, exact: true, checked: true }).waitFor()
      assert.equal((await flip(page, signature, { cliOptions: { claude: { attribution: false } } })).cliOptions.claude.attribution, false)
      assert.equal((await (await context.request.get(`${base}/api/me/settings`)).json()).cliOptions.claude.attribution, false)
      await page.screenshot({ path: join(shots, `${profile}-${width}-claude.png`), fullPage: true, animations: 'disabled' })
      assert.equal((await flip(page, signature, { cliOptions: { claude: { attribution: true } } })).cliOptions.claude.attribution, true)
      await openCli(page, 'opencode')
      // Never downgrade a newer version.
      await checkVersion(page, 'opencode', { title: '1.99.0', badge: 'Version plus récente', recommended: '1.19.3', header: 'Anomaly · version 1.99.0' })
      // Where it runs from says why: the set-aside copy, and no promise that installing would change it.
      if (touch) await versionRow(page).getByText('Installation système · emplacement', { exact: true }).click()
      await versionWords(page).getByText('Plus récente que la copie installée par Sillage (1.19.3) : c’est elle qui est lancée.', { exact: true }).waitFor()
      assert.equal(await versionWords(page).getByText(/L’installation ajoute/).count(), 0)
      if (!touch) {
        await versionGroup(page).getByRole('button', { name: 'Version', exact: true }).hover()
        await page.getByText('Installé par le système.').first().waitFor()
        assert.equal(await page.getByText(/L’installation ajoute/).count(), 0)
        await page.keyboard.press('Escape')
      }
      await openCli(page, 'grok')
      await checkVersion(page, 'grok', { title: 'Non installé', recommended: '1.0.62', header: 'xAI', attention: 'Non installé', actions: ['Installer 1.0.62'] })
      // The new-conversation page's offer to install a missing CLI, withdrawn and offered again from here.
      const offer = "Proposer d'installer Grok Build"
      await page.getByRole('switch', { name: offer, exact: true, checked: true }).waitFor()
      assert.deepEqual((await flip(page, offer, { hiddenAgents: ['grok'] })).hiddenAgents, ['grok'])
      assert.deepEqual((await flip(page, offer, { hiddenAgents: [] })).hiddenAgents, [])
      await openCli(page, 'antigravity')
      await checkVersion(page, 'antigravity', { title: 'Non installé', badge: 'Désactivé', recommended: '1.4.3', header: 'Google', attention: 'Désactivé' })
      await openCli(page, 'copilot')
      await checkVersion(page, 'copilot', { title: 'Version non vérifiée', recommended: '1.0.129', header: 'GitHub', actions: ['Installer 1.0.129'] })

      // The update itself, from Codex's General tab.
      await openCli(page, 'codex')
      const row = versionWords(page)
      const update = row.getByRole('button', { name: updateTo(page, '0.163.0'), exact: true })
      await update.click()
      await row.getByText('Test network unavailable').waitFor()
      await row.getByRole('button', { name: 'Réessayer', exact: true }).click()
      await row.getByText(/En attente de la fin des sessions/).waitFor()
      await row.getByRole('button', { name: 'Annuler l’attente' }).click()
      await update.waitFor()
      await update.click()
      await row.getByText(/En attente de la fin des sessions/).waitFor()
      codex.install = { status: 'running', version: '0.163.0', startedAt: Date.now() - 10_000, fetched: 7, current: 'codex-0.163.0.tgz' }
      // A computer says what is being fetched and for how long, never a share nobody knows.
      if (touch) await row.getByRole('progressbar').waitFor()
      else {
        await row.getByText(/codex-0\.163\.0\.tgz/).waitFor()
        await row.getByText(/^1\d s$/).waitFor()
      }
      codex.install = { status: 'failed', version: '0.163.0', error: 'Installation interrupted for test' }
      await row.getByText('Installation interrupted for test').waitFor()
      await row.getByRole('button', { name: 'Réessayer', exact: true }).click()
      await row.getByText(/En attente de la fin des sessions/).waitFor()
      codex.version = '0.163.0'
      codex.managed = true
      codex.install = { status: 'idle' }
      await checkVersion(page, 'codex', { title: '0.163.0', badge: 'À jour', recommended: '0.163.0', header: 'OpenAI · version 0.163.0' })
      assert.equal(installs, 3)
      const check = versionGroup(page).getByRole('button', { name: touch ? 'Vérifier les versions' : 'Vérifier', exact: true })
      const reread = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/agents' && new URL(response.url()).searchParams.has('refresh'))
      await check.click()
      await reread
      await check.waitFor()
      assert.equal(refreshes, 1)
      await checkDots(page, [])
      await openCli(page, 'codex')
      await cliTab(page, 'Par défaut', 'defaults')
      await page.getByRole('combobox', { name: 'Modèle', exact: true }).filter({ hasText: 'Nouveau modèle' }).waitFor()
      assert.ok(catalogs > before, 'Update invalidates the cached models without reloading the app')
      // Nothing left to update: the former versions page opens the first CLI.
      assertServed(await page.goto(`${base}/settings/cli-versions`))
      await page.waitForURL((url) => url.pathname === '/settings/claude' && url.search === '')
      await page.getByRole('heading', { name: 'Claude Code', exact: true }).waitFor()
      if (profile === 'server') {
        await context.route('**/api/auth/me', async (route) => {
          const response = await route.fetch()
          return route.fulfill({ response, json: { ...await response.json(), isAdmin: false } })
        })
        codex.version = '0.146.0'
        codex.managed = false
        // Nobody else is steered to an update: the former versions page opens the first CLI for them.
        assertServed(await page.goto(`${base}/settings/cli-versions`))
        await page.waitForURL((url) => url.pathname === '/settings/claude' && url.search === '')
        await page.getByRole('heading', { name: 'Claude Code', exact: true }).waitFor()
        await openCli(page, 'codex')
        // Regular users can only read versions; the version group says who changes them.
        await checkVersion(page, 'codex', { title: '0.146.0', badge: 'Mise à jour disponible', recommended: '0.163.0',
          header: 'OpenAI · version 0.146.0', attention: 'Mise à jour disponible', member: true })
        await readVersionHint(page, touch, 'Seul un administrateur peut installer ou mettre à jour les CLI du serveur.')
        await checkDots(page, [])
      }
      assert.deepEqual(errors, [])
      await context.close()
      console.log(`${profile} ${width}px: passed`)
    }
  }
  console.log(`Screenshots: ${shots}`)
} finally {
  await browser?.close()
  for (const child of children) {
    if (child.exitCode !== null) continue
    const exited = once(child, 'exit')
    child.kill('SIGTERM')
    await exited
  }
  if (process.env.KEEP_CLI_CHECK !== '1') await rm(scratch, { recursive: true, force: true })
}
