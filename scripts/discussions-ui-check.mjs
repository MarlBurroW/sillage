import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import { toolbarAction } from './checks/toolbar.mjs'
import { t } from './checks/harness.mjs'
import { defaultConfigFor, DEFAULT_ONBOARDING } from '../packages/protocol/src/index.ts'

// Exercise the real routes and components on disposable Server and Desktop instances, each with
// its own database. Both serve apps/web/dist, so build the web first. The Server side used to log
// into whatever listened on 127.0.0.1:7489, an instance only one machine had.
const root = fileURLToPath(new URL('../', import.meta.url))
const artifacts = process.env.SILLAGE_UI_SHOTS ?? '/var/tmp/sillage-discussions-check'
await mkdir(artifacts, { recursive: true })
const browser = await chromium.launch({ chromiumSandbox: true })
const instances = []
const errors = []
const shot = async (page, name) => page.screenshot({ path: join(artifacts, `${name}.png`), fullPage: true })
const json = async response => { assert.ok(response.ok(), `${response.status()}: ${await response.text()}`); return response.status() === 204 ? null : response.json() }

async function exercise(profile, base, handshake) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: profile === 'desktop' ? 'dark' : 'light', locale: 'fr-FR', serviceWorkers: 'block' })
  await context.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
  if (handshake) await context.addCookies([{ name: 'sillage_session', value: handshake.session, url: base }])
  else {
    const info = await json(await context.request.get(`${base}/api/system/instance`))
    await json(await context.request.post(`${base}/api/auth/${info.needsSetup ? 'setup' : 'login'}`, { data: { username: 'demo', displayName: 'Démo', password: 'sillage-demo' } }))
  }
  const projectsDir = await mkdtemp('/var/tmp/sillage-discussion-projects-')
  await json(await context.request.patch(`${base}/api/me/settings`, { data: { onboarding: DEFAULT_ONBOARDING, projectsDir } }))
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(`${profile}: ${error.message}`))
  const failures = []
  // What a CLI answers depends on the machine, which may have none, or none signed in.
  page.on('response', response => { if (/\/api\/(?!agents\/)/.test(response.url()) && response.status() >= 500) failures.push(`${response.status()} ${response.url()}`) })
  await page.goto(`${base}/discussions/new`)
  await page.getByRole('heading', { name: 'Nouvelle discussion', exact: true }).waitFor()
  assert.equal(await page.getByText('Discussion personnelle · sans projet').count(), 1)
  await shot(page, `${profile}-new`)
  const session = await json(await context.request.post(`${base}/api/discussions`, { data: { agent: 'codex', config: defaultConfigFor('codex'), title: `Une idée à explorer (${profile} ${Date.now()})` } }))
  const workspaces = await json(await context.request.get(`${base}/api/discussions/workspaces`))
  const workspace = workspaces.find(entry => entry.conversations.some(row => row.id === session.id))
  await writeFile(join(workspace.path, 'idea.md'), '# Idée\nUn carnet de lecture personnel.\n')
  await page.goto(`${base}/discussions/${session.id}`)
  await page.locator('[data-nav-column="discussions"]').getByRole('link', { name: 'Mémoire', exact: true }).click()
  await page.getByRole('button', { name: 'Ajouter un souvenir' }).click()
  const note = `preference-${Date.now()}`
  const window = page.getByRole('dialog')
  // What is missing is said, and leads to its field.
  assert.ok(await window.getByRole('button', { name: 'Ajouter', exact: true }).isDisabled())
  await window.getByRole('button', { name: t('memory.add.needsName') }).click()
  await page.keyboard.type(note)
  await window.getByLabel('Ce qu’il faut retenir').fill('Je préfère les explications en français.')
  await window.getByRole('button', { name: 'Ajouter', exact: true }).click()
  await window.waitFor({ state: 'detached' })
  const row = page.locator(`[data-memory-file="${note}.md"]`)
  await row.getByText('Je préfère les explications en français.').waitFor()
  await row.getByRole('button', { name: `${note}.md`, exact: true }).click()
  await window.getByLabel(t('memory.note.text', { file: `${note}.md` })).first().fill('Je préfère les explications courtes.')
  await page.keyboard.press('Escape')
  await window.getByRole('button', { name: t('sheet.discard.keep') }).click()
  await window.getByRole('button', { name: 'Enregistrer', exact: true }).click()
  await window.waitFor({ state: 'detached' })
  await row.getByText('Je préfère les explications courtes.').waitFor()
  // Nothing found: the search is cleared from where the list was, and is where one types again.
  const search = page.getByRole('searchbox', { name: t('memory.search') })
  await search.fill('zzz')
  await page.getByRole('button', { name: t('desk.state.clearSearch') }).click()
  await row.waitFor()
  assert.ok(await search.evaluate((field) => field === document.activeElement))
  await page.getByRole('button', { name: 'Modifications récentes', exact: true }).click()
  const change = window.getByRole('listitem').filter({ hasText: `${note}.md` }).filter({ hasText: t('memory.changes.changed') })
  await change.getByText('Je préfère les explications en français.').waitFor()
  await change.getByText('Je préfère les explications courtes.').waitFor()
  await shot(page, `${profile}-memory`)
  await page.keyboard.press('Escape')
  await window.waitFor({ state: 'detached' })
  await row.getByRole('button', { name: t('memory.delete.title', { file: `${note}.md` }) }).click()
  await window.getByRole('button', { name: t('memory.delete.confirm') }).click()
  await row.waitFor({ state: 'detached' })
  const startDiscussion = page.locator('[data-nav-column="discussions"]').getByRole('link', { name: t('discussions.new'), exact: true })
  assert.equal(await startDiscussion.innerText(), t('discussions.new'))
  await startDiscussion.click()
  await page.waitForURL('**/discussions/new')

  // Its folder, on a page of its own: the list, the files, one of them, and Back to the list.
  await page.locator('[data-nav-column="discussions"]').getByRole('link', { name: 'Dossiers', exact: true }).click()
  const folder = page.locator(`[data-discussion-folder="${workspace.id}"]`)
  await folder.getByText('Créé aujourd’hui', { exact: true }).waitFor()
  assert.equal(await folder.getByRole('link', { name: 'Ouvrir la discussion' }).getAttribute('href'), `/discussions/${session.id}`)
  await page.getByRole('searchbox', { name: 'Rechercher un dossier' }).fill('introuvable')
  await page.getByRole('button', { name: t('desk.state.clearSearch') }).click()
  await folder.getByRole('link', { name: session.title, exact: true }).click()
  await page.waitForURL(`**/discussions/files/${workspace.id}`)
  await page.getByRole('heading', { level: 1, name: session.title, exact: true }).waitFor()
  await page.locator('[role=treeitem]').filter({ hasText: 'idea.md' }).click()
  await page.getByText(/Un carnet de lecture personnel/).waitFor()
  await shot(page, `${profile}-folder`)
  await page.goto(`${base}/discussions/files/gone`)
  await page.getByText('Ce dossier n’existe plus').waitFor()
  await page.getByRole('link', { name: 'Retour aux dossiers' }).click()
  await folder.waitFor()

  await page.goto(`${base}/discussions/${session.id}`)
  await page.locator('header').getByRole('button', { name: 'Créer un projet', exact: true }).click()
  await page.getByLabel('Nom', { exact: true }).fill(`Carnet ${profile}`)
  assert.equal(await page.getByLabel(t('discussions.project.brief')).count(), 0)
  await page.getByRole('checkbox', { name: t('discussions.project.separate') }).check()
  await page.getByLabel('Résumé pour la nouvelle session').fill('Créer un carnet de lecture simple, avec une liste de livres et des notes personnelles.')
  await page.getByRole('checkbox', { name: 'Démarrer l’agent après la création du projet' }).check()
  await page.getByLabel('Première demande dans le projet').fill('Commence par définir les écrans du carnet.')
  await page.getByRole('checkbox', { name: 'Démarrer l’agent après la création du projet' }).uncheck()
  await page.getByRole('checkbox', { name: 'idea.md' }).check()
  if (profile === 'desktop') assert.equal(await page.getByText('Visibilité', { exact: true }).count(), 0)
  await shot(page, `${profile}-create-project`)
  await page.getByRole('button', { name: 'Créer le projet', exact: true }).click()
  await page.waitForURL(/\/p\/[^/]+\/c\/[^/]+$/)
  const targetId = page.url().split('/').at(-1)
  const target = await json(await context.request.get(`${base}/api/conversations/${targetId}`))
  assert.equal(target.handoffFromId, session.id)
  await page.getByRole('heading', { name: 'Prêt à continuer', exact: true }).waitFor()
  await page.getByText('Créer un carnet de lecture simple, avec une liste de livres et des notes personnelles.', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Continuer avec ce contexte', exact: true }).waitFor()
  await shot(page, `${profile}-continuation`)
  await page.setViewportSize({ width: 390, height: 844 })
  // A phone has no side navigation at all: wait for it to go before measuring or capturing the page.
  await page.locator('aside[aria-label="Navigation"]').waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Continuer avec ce contexte', exact: true }).scrollIntoViewIfNeeded()
  await page.getByRole('button', { name: 'Continuer avec ce contexte', exact: true }).click({ trial: true })
  assert.ok(await page.getByRole('button', { name: 'Continuer avec ce contexte', exact: true }).evaluate(node => {
    const rect = node.getBoundingClientRect()
    return node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
  }))
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  await shot(page, `${profile}-phone-continuation`)
  await page.setViewportSize({ width: 1440, height: 1000 })
  const transfer = await json(await context.request.get(`${base}/api/conversations/${targetId}/handoff`))
  assert.match(transfer.text, /carnet de lecture simple/)
  assert.doesNotMatch(transfer.text, /Je préfère les explications/)
  await page.goto(`${base}/discussions/${session.id}`)
  await page.locator('header').getByRole('button', { name: /^Sessions de projet créées depuis cette discussion/ }).waitFor()
  await shot(page, `${profile}-thread`)

  // Phone: navigation, context dialog, project transfer and files stay usable at 390 px.
  await page.setViewportSize({ width: 390, height: 844 })
  await shot(page, `${profile}-phone-thread`)
  await page.locator('[data-session-line] [data-toolbar-more]').click()
  await page.locator('[data-session-sheet] [data-tool="create-project"]').click()
  await page.locator('[data-session-sheet]').waitFor({ state: 'detached' })
  await page.getByRole('dialog').waitFor()
  assert.ok(await page.getByRole('dialog').evaluate(node => node.getBoundingClientRect().width <= innerWidth))
  await shot(page, `${profile}-phone-create-project`)
  await page.getByRole('button', { name: 'Fermer', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  // The closed dialog takes its history entry back, a step that would abort this load.
  await page.waitForTimeout(300)
  await page.goto(`${base}/discussions/memory`)
  await page.getByRole('button', { name: 'Ajouter un souvenir' }).waitFor()
  await shot(page, `${profile}-phone-memory`)
  // A phone has the list one step up, and starts a discussion from its round button.
  await page.locator('[data-back]').first().click()
  await page.waitForURL('**/discussions')
  await page.locator(`[data-phone-session="${session.id}"]`).waitFor()
  await shot(page, `${profile}-phone-list`)
  await page.locator('[data-new-conversation]').click()
  await page.waitForURL('**/discussions/new')
  await json(await context.request.delete(`${base}/api/conversations/${session.id}`))
  await page.goto(`${base}/discussions/files`)
  await page.locator('main').getByRole('link').filter({ hasText: session.title }).click()
  await page.getByText('idea.md', { exact: true }).first().waitFor()
  assert.ok(await page.getByText('idea.md', { exact: true }).first().evaluate(node => { const r = node.getBoundingClientRect(); return node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) }))
  await shot(page, `${profile}-phone-files`)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  await page.getByText('idea.md', { exact: true }).first().click()
  await page.getByText(/Un carnet de lecture personnel/).waitFor()
  await shot(page, `${profile}-phone-editor`)
  const tree = page.locator('[role=treeitem]').filter({ hasText: 'idea.md' })
  await page.getByRole('button', { name: "Afficher l'arborescence", exact: true }).click()
  await tree.waitFor()
  // A file is a step into its folder: Back closes it, then leaves for the list of folders, as the chevron does.
  await tree.click()
  await page.getByText(/Un carnet de lecture personnel/).waitFor()
  await page.goBack()
  await tree.waitFor()
  await tree.click()
  await page.getByText(/Un carnet de lecture personnel/).waitFor()
  await page.locator('[data-back]:visible').click()
  await tree.waitFor()
  // The file gives its history entry back a moment after it closes.
  await page.waitForFunction(() => !history.state?.sg?.depth)
  await page.goBack()
  await page.locator('main').getByRole('link').filter({ hasText: session.title }).waitFor()
  assert.equal(new URL(page.url()).search, '')
  // The default keeps the discussion ID, including on the phone where dialogs own history entries.
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    const fresh = async () => json(await context.request.post(`${base}/api/discussions`, { data: { agent: 'codex', config: defaultConfigFor('codex'), title: `Draft ${width}` } }))
    const draft = await fresh()
    const name = `Studio ${width}`
    await page.goto(`${base}/discussions/${draft.id}`)
    await (await toolbarAction(page, t('discussions.project.create'))).click()
    await page.getByLabel('Nom', { exact: true }).fill(name)
    if (profile === 'server' && width === 1440) {
      await page.locator('[data-start-visibility]').click()
      await page.getByRole('option', { name: t('project.visibility.shared') }).click()
      const consent = page.getByRole('checkbox', { name: t('discussions.project.shareHistory') })
      assert.ok(await page.getByRole('button', { name: t('projects.create.submit'), exact: true }).isDisabled())
      await consent.check()
    }
    await shot(page, `${profile}-move-new-${width}`)
    await page.getByRole('button', { name: t('projects.create.submit'), exact: true }).click()
    await page.waitForURL(`**/p/*/c/${draft.id}`)
    const moved = await json(await context.request.get(`${base}/api/conversations/${draft.id}`))
    assert.ok(moved.projectId)
    assert.equal(moved.title, draft.title)
    const second = await fresh()
    await page.goto(`${base}/discussions/${second.id}`)
    await (await toolbarAction(page, t('discussions.project.move'))).click()
    const dialog = page.getByRole('dialog', { name: t('discussions.project.move'), exact: true })
    await dialog.getByRole('button', { name: t('conversation.move.project'), exact: true }).click()
    await page.getByRole('radio', { name, exact: true }).click()
    await page.getByRole('dialog', { name: t('conversation.move.project'), exact: true }).waitFor({ state: 'detached' })
    if (profile === 'server' && width === 1440) await dialog.getByText(t('conversation.move.shared')).waitFor()
    // The selector leaves the accessible tree before its closing animation ends.
    await page.waitForTimeout(350)
    await shot(page, `${profile}-move-existing-${width}`)
    await dialog.getByRole('button', { name: t('conversation.move.action'), exact: true }).click()
    await page.waitForURL(`${base}/p/${moved.projectId}/c/${second.id}`)
    await page.goto(`${base}/discussions/${second.id}`)
    await page.waitForURL(`${base}/p/${moved.projectId}/c/${second.id}`)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  }
  await rm(projectsDir, { recursive: true, force: true })
  assert.deepEqual(failures, [])
  await context.close()
  console.log(`${profile}: discussion, personal memory, explicit project transfer, retained folder, desktop and phone passed`)
}

/** A disposable instance of one profile: Server is ready when it answers, Desktop when its launcher handshake arrives. */
async function start(profile) {
  const data = await mkdtemp(`/var/tmp/sillage-discussion-${profile}-`)
  const config = join(data, 'config.toml')
  await writeFile(config, '[agents.opencode]\nenabled = false\n[agents.grok]\nenabled = false\n[agents.antigravity]\nenabled = false\n')
  const listener = createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const port = listener.address().port
  await new Promise(resolve => listener.close(resolve))
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
    cwd: join(root, 'apps/server'),
    env: { ...process.env, NODE_ENV: 'development', SILLAGE_PROFILE: profile, ...(profile === 'desktop' ? { SILLAGE_HANDSHAKE_FD: '3' } : {}), SILLAGE_PORT: String(port), SILLAGE_HOST: '127.0.0.1', SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: join(data, 'data'), SILLAGE_WEB_ROOT: join(root, 'apps/web/dist') },
    stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
  })
  instances.push({ child, data })
  let diagnostics = ''
  child.stderr.on('data', chunk => { diagnostics += chunk.toString() })
  child.stdout.on('data', chunk => { diagnostics += chunk.toString() })
  if (profile === 'server') {
    const base = `http://127.0.0.1:${port}`
    for (let i = 0; i < 300; i++) {
      if (child.exitCode !== null) throw new Error(diagnostics)
      if (await fetch(`${base}/api/health`).then(response => response.ok).catch(() => false)) return { base }
      await delay(100)
    }
    throw new Error(`Server did not start: ${diagnostics}`)
  }
  const handshake = await new Promise((resolve, reject) => {
    let buffer = ''
    const timer = setTimeout(() => reject(new Error(diagnostics)), 30000)
    child.stdio[3].on('data', chunk => { buffer += chunk.toString(); if (buffer.includes('\n')) { clearTimeout(timer); resolve(JSON.parse(buffer.split('\n')[0])) } })
    child.once('exit', () => { clearTimeout(timer); reject(new Error(diagnostics)) })
  })
  return { base: `http://127.0.0.1:${handshake.port}`, handshake }
}

try {
  const server = await start('server')
  await exercise('server', server.base)
  const desktop = await start('desktop')
  await exercise('desktop', desktop.base, desktop.handshake)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  for (const { child, data } of instances) {
    if (child.exitCode === null) {
      const exited = once(child, 'exit')
      child.stdin.end()
      await delay(200)
      child.kill()
      await exited
    }
    await rm(data, { recursive: true, force: true })
  }
}
