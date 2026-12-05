import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// Notification history end to end on the demo database: Activity lists only what has no row of
// its own, a dismissed row stays in the history, pages load, everything can be marked read, and a
// notification from a newer server falls back to its own text. Buttons: a decision answers from
// its row, a refused run says why, the update button opens About's confirmation, and a button
// pressed on a system notification is confirmed in the app. Records are written straight into
// the database before the server starts: producers have their own checks
// (claude-login-expiry-ui-check covers a real one, live over the WebSocket).
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const scratch = await mkdtemp(join(tmpdir(), 'sillage-notifications-ui-'))
const shots = process.env.SHOTS
const children = []
let browser

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  await new Promise((resolve) => server.close(resolve))
  return port
}

function run(args, cwd, env) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: 'pipe' })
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

/** Writes the history the page will show: three Activity rows, history-only sources, pending decisions, rich content, an unknown kind and old read entries. */
async function seedHistory(dataDir) {
  const db = new DatabaseSync(join(dataDir, 'sillage.db'))
  const user = db.prepare("select id from users where username = 'alex'").get()
  const project = db.prepare('select id from projects order by created_at limit 1').get()
  assert.ok(user && project, 'demo account and project')
  const insert = db.prepare(`insert into notification_records
    (id, user_id, project_id, kind, source_type, source_id, tag, title, body, url, data, actions, created_at, updated_at, read_at, resolved_at)
    values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  const now = Date.now()
  const add = (id, kind, source, data, { at = now, read = null, resolved = null, title = 'Fallback title', body = 'Fallback body', url = '/', projectId = project.id, actions = [] } = {}) =>
    insert.run(id, user.id, projectId, kind, source[0], source[1], id, title, body, url, data ? JSON.stringify(data) : null, JSON.stringify(actions), at, at, read, resolved)
  // Real pending decisions, on a live session of the project, so their buttons answer them.
  const session = db.prepare('select id from conversations where project_id = ? and archived_at is null limit 1').get(project.id)
  assert.ok(session, 'a live demo session')
  const decide = (id, question) => {
    db.prepare(`insert into decisions (id, project_id, conversation_id, user_id, source_kind, source_label, question, context, options, expires_at, status, created_at)
      values (?, ?, ?, ?, 'schedule', 'Veille du store', ?, '', '["Oui","Non"]', ?, 'pending', ?)`).run(id, project.id, session.id, user.id, question, now + 86_400_000, now)
    return { kind: 'decision', decisionId: id, question, sourceLabel: 'Veille du store', sourceKind: 'schedule', projectName: 'Nimbus' }
  }
  const options = [{ id: 'option-0', kind: 'reply', option: 'Oui' }, { id: 'option-1', kind: 'reply', option: 'Non' }]

  add('update', 'update', ['system', 'update'], { kind: 'update', version: '9.9.9' },
    { at: now - 30_000, projectId: null, actions: [{ id: 'update', kind: 'open', label: 'update', to: '/settings/a-propos?update=1' }] })
  // The task does not exist: running it again is refused, and the row says why.
  add('failing', 'scheduleFailed', ['schedule', 'nightly'],
    { kind: 'scheduleFailed', taskId: 'nightly', projectId: project.id, taskName: 'Veille du store', error: 'The CLI ended in error.' },
    { at: now - 60_000, actions: [{ id: 'retry', kind: 'run', label: 'retry', operation: { type: 'schedule.rerun', taskId: 'nightly' } }] })
  add('disk', 'storage', ['system', 'storage-disk'], { kind: 'storage', reason: 'disk', bytes: 3 * 1024 ** 3 }, { at: now - 120_000, projectId: null })
  add('decision', 'decision', ['decision', 'd1'], decide('d1', 'Publier la nouvelle version ?'), { at: now - 180_000, actions: options })
  add('decision-push', 'decision', ['decision', 'd2'], decide('d2', 'Supprimer les anciennes branches ?'), { at: now - 190_000, actions: options })
  // A producer's own text and files, as an agent or a check script will send them: Markdown citing
  // a card of the project, an image and a report. Read already, so Activity is unchanged.
  const card = db.prepare('select number from cards where project_id = ? order by number limit 1').get(project.id)
  assert.ok(card, 'a demo card to cite')
  const long = Array.from({ length: 12 }, (_, index) => `- Point ${index + 1} du rapport de publication.`).join('\n')
  add('rich', 'scheduleFailed', ['schedule', 'store-watch'], null, {
    at: now - 200_000, read: now, title: 'Rapport de publication', body: 'La fiche du store est prête.',
  })
  db.prepare('update notification_records set markdown = ? where id = ?')
    .run(`La **fiche** est en ligne : [voir le store](https://example.test/sillage). Suivi dans card:${card.number}.\n\n${long}`, 'rich')
  const files = join(dataDir, 'attachments', 'notifications')
  await mkdir(files, { recursive: true })
  const attach = async (id, filename, mime, write) => {
    const path = join(files, `${id}-${filename}`)
    await write(path)
    const size = (await readFile(path)).byteLength
    db.prepare(`insert into attachments (id, notification_id, user_id, filename, mime_type, size_bytes, storage_path, created_at) values (?, 'rich', ?, ?, ?, ?, ?, ?)`)
      .run(id, user.id, filename, mime, size, path, now)
  }
  await attach('rich-image', 'fiche.png', 'image/png', (path) => copyFile(join(webDir, 'public', 'icon-192.png'), path))
  await attach('rich-report', 'rapport.txt', 'text/plain', (path) => writeFile(path, 'Publiée à 14:02.\n'))
  // A session's own message (notify_user), unread: its Activity row leads to it in the history.
  add('notice', 'notice', ['schedule', 'store-watch'], {
    kind: 'notice', title: 'Fiche du store validée', body: 'La revue Google est passée.', conversationId: session.id, projectId: project.id,
    projectName: 'Nimbus', sourceLabel: 'Veille du store', sourceKind: 'schedule',
  }, { at: now - 20_000, actions: [{ id: 'link-0', kind: 'open', to: 'https://example.test/store', text: 'Voir le store' }] })
  db.prepare('update notification_records set markdown = ? where id = ?').run('Validée **après deux jours** de revue.', 'notice')
  // A check script's notify exit (no session): a title alone, its task's run marked notified.
  const watch = db.prepare("select id, project_id as projectId from scheduled_tasks where name = 'CLI release watch'").get()
  assert.ok(watch, 'the demo watch task')
  add('check-notice', 'notice', ['schedule', watch.id], {
    kind: 'notice', title: 'Codex 0.175.0 est sorti', body: '', conversationId: null, taskId: watch.id, projectId: watch.projectId,
    projectName: 'Nimbus', sourceLabel: 'CLI release watch', sourceKind: 'schedule',
  }, { at: now - 210_000, read: now, projectId: watch.projectId })
  db.prepare(`insert into scheduled_runs (id, task_id, trigger, status, scheduled_for, started_at, finished_at, summary, check_exit_code, check_output)
    values ('run-notified', ?, 'schedule', 'notified', ?, ?, ?, 'Codex 0.175.0 est sorti', 11, 'Codex 0.175.0 est sorti')`).run(watch.id, now - 50_000, now - 50_000, now - 49_000)
  db.prepare(`insert into attachments (id, notification_id, user_id, filename, mime_type, size_bytes, storage_path, created_at) values ('notice-image', 'notice', ?, 'capture.png', 'image/png', ?, ?, ?)`)
    .run(user.id, (await readFile(join(webDir, 'public', 'icon-192.png'))).byteLength, join(files, 'rich-image-fiche.png'), now)
  add('request', 'cliRequest', ['conversation', 'c1'],
    { kind: 'cliRequest', request: 'permission', conversationId: 'c1', projectId: project.id, conversationTitle: 'Corriger le build', detail: 'Bash : pnpm test' },
    { at: now - 240_000, resolved: now - 200_000 })
  // A newer server's facts this client cannot read: the producer's own text shows instead.
  add('future', 'storage', ['system', 'future'], { kind: 'somethingNew', value: 1 },
    { at: now - 300_000, read: now, title: 'Extension publiée', body: 'Sillage est en ligne sur le Chrome Web Store.', projectId: null })
  for (let index = 0; index < 50; index++) {
    add(`old-${index}`, 'storage', ['system', `old-${index}`], { kind: 'storage', reason: 'database', bytes: 50 * 1024 ** 3 },
      { at: now - (index + 10) * 86_400_000, read: now - (index + 10) * 86_400_000, projectId: null })
  }
  db.close()
  return { projectId: project.id, cardNumber: card.number, sessionId: session.id, watch }
}

try {
  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })
  const dir = join(scratch, 'server')
  await mkdir(dir)
  const apiPort = await freePort()
  const webPort = await freePort()
  const config = join(dir, 'config.toml')
  await writeFile(config, ['claude', 'codex', 'opencode', 'grok', 'antigravity', 'copilot'].map((kind) => `[agents.${kind}]\nenabled = false\n`).join(''))
  const env = {
    ...process.env, NODE_ENV: 'development', SILLAGE_PORT: String(apiPort), SILLAGE_HOST: '127.0.0.1',
    SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: join(dir, 'data'), SILLAGE_WEB_ROOT: join(dir, 'web'),
  }
  // An agent's shell inherits the daemon's install directory: left in, this scratch server would
  // pass for an installer instance and check GitHub for releases, settling the seeded notice.
  delete env.SILLAGE_INSTALL_DIR
  delete env.SILLAGE_UPDATE_CHANNEL
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  const [seedCode] = await once(seed, 'exit')
  assert.equal(seedCode, 0, seed.diagnostics)
  const { projectId, cardNumber, sessionId, watch } = await seedHistory(join(dir, 'data'))

  const server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  const base = `http://127.0.0.1:${webPort}`
  await Promise.all([ready(`http://127.0.0.1:${apiPort}/api/health`, server), ready(base, vite)])

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR', serviceWorkers: 'block' })
  await context.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
  assert.ok((await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))

  // Activity lists the failing task and the full disk, not the decision or the session request:
  // those have their own rows there.
  await page.goto(`${base}/p/${projectId}`)
  await page.locator('[data-nav-space="activity"]').click()
  const activity = page.locator('[data-nav-activity]')
  const rows = activity.locator('[data-activity-notification]')
  await rows.first().waitFor()
  assert.deepEqual(await rows.evaluateAll((items) => items.map((item) => item.getAttribute('data-activity-notification'))), ['notice', 'update', 'scheduleFailed', 'storage'])
  const failing = activity.locator('[data-activity-notification="scheduleFailed"]')
  await failing.getByText('Une tâche planifiée échoue').waitFor()
  await failing.getByText('Veille du store').waitFor()
  assert.equal(await failing.getByRole('link').getAttribute('href'), `/p/${projectId}/schedules/nightly`)
  if (shots) await page.screenshot({ path: join(shots, 'activity-notifications-wide.png'), animations: 'disabled' })

  // A session's message leads to itself in the history, read on arrival, with its text, its file,
  // the session that sent it, and a link that opens outside Sillage.
  await context.route('https://example.test/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>Store</title>' }))
  await activity.locator('[data-activity-notification="notice"]').getByRole('link').click()
  const noticeRow = page.locator('[data-notification-row="notice"]').filter({ hasText: 'Fiche du store validée' })
  await noticeRow.and(page.locator('[data-focused]')).waitFor()
  assert.equal(new URL(page.url()).searchParams.get('focus'), 'notice')
  await noticeRow.locator('strong', { hasText: 'après deux jours' }).waitFor()
  await noticeRow.getByRole('img', { name: 'capture.png' }).waitFor()
  assert.equal(await noticeRow.getByRole('link', { name: 'Ouvrir la session qui l’a envoyé' }).getAttribute('href'), `/p/${projectId}/c/${sessionId}`)
  await noticeRow.and(page.locator(':not([data-unread])')).waitFor()
  if (shots) await page.screenshot({ path: join(shots, 'notice-focus-wide.png'), animations: 'disabled' })
  const [store] = await Promise.all([page.waitForEvent('popup'), noticeRow.getByRole('button', { name: 'Voir le store', exact: true }).click()])
  await store.waitForURL('https://example.test/store')
  await store.close()
  await activity.locator('[data-activity-notification="notice"]').waitFor({ state: 'detached' })

  // Dismissing takes the row out of Activity, not out of the history.
  const disk = activity.locator('[data-activity-notification="storage"]')
  await disk.hover()
  await disk.getByRole('button', { name: 'Retirer d’Activité', exact: true }).click()
  await disk.waitFor({ state: 'hidden' })

  // The column head's history button, beside the wall.
  await page.getByRole('link', { name: 'Historique des notifications', exact: true }).click()
  await page.getByRole('heading', { name: 'Notifications', exact: true }).waitFor()
  const history = page.locator('[data-notification-history] > li')
  await history.first().waitFor()
  assert.equal(await history.count(), 50, 'One page at a time')
  const total = 60
  const diskEntry = page.locator('[data-notification-row="storage"]').filter({ hasText: 'sur le disque des données' })
  await diskEntry.waitFor()
  assert.equal(await diskEntry.getAttribute('data-unread'), null, 'Dismissed: read, still listed')
  const failingEntry = page.locator('[data-notification-row="scheduleFailed"]').filter({ hasText: 'Veille du store' })
  assert.equal(await failingEntry.getAttribute('data-unread'), 'true')
  await failingEntry.getByText('Non lue', { exact: true }).waitFor()
  await page.locator('[data-notification-row="cliRequest"]').getByText('Résolue', { exact: true }).waitFor()
  await page.locator('[data-notification-row="decision"]').getByText('Publier la nouvelle version ?').waitFor()
  await page.getByText('Extension publiée', { exact: true }).waitFor()
  await page.getByText('Sillage est en ligne sur le Chrome Web Store.', { exact: true }).waitFor()
  assert.equal(await page.locator('[data-notification-row="decision"]').count(), 2, 'History-only sources are listed here')
  if (shots) await page.screenshot({ path: join(shots, 'history-wide.png'), animations: 'disabled', fullPage: false })

  // A producer's rich content: Markdown with its card reference as a link, the image opening in the
  // viewer, the report one click away, and long text folded until asked.
  const rich = page.locator('[data-notification-row="scheduleFailed"]').filter({ hasText: 'Rapport de publication' })
  const content = rich.locator('[data-notification-content]')
  await content.locator('strong', { hasText: 'fiche' }).waitFor()
  assert.equal(await content.getByRole('link', { name: 'voir le store' }).getAttribute('href'), 'https://example.test/sillage')
  // Card references become the same `#12` buttons as in a conversation, previewing the card.
  await content.locator(`button.sg-card-ref[data-sg-card="${cardNumber}"]`).waitFor()
  await content.getByRole('button', { name: 'Tout afficher', exact: true }).click()
  await content.getByText('Point 12 du rapport de publication.').waitFor()
  await content.getByRole('button', { name: 'Réduire', exact: true }).waitFor()
  await content.getByRole('img', { name: 'fiche.png' }).waitFor()
  if (shots) {
    await rich.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(shots, 'history-rich-wide.png'), animations: 'disabled' })
  }
  await content.getByRole('img', { name: 'fiche.png' }).click()
  const viewer = page.getByRole('dialog')
  await viewer.waitFor()
  await page.keyboard.press('Escape')
  await viewer.waitFor({ state: 'hidden' })
  const report = content.getByRole('link', { name: /rapport\.txt/ })
  const reportHref = await report.getAttribute('href')
  assert.equal(await (await context.request.get(`${base}${reportHref}`)).text(), 'Publiée à 14:02.\n')

  // A check script's notice: no session behind it, so it leads to the task, and the task's history
  // says the run notified rather than ran.
  const checkNotice = page.locator('[data-notification-row="notice"]').filter({ hasText: 'Codex 0.175.0 est sorti' })
  await checkNotice.getByText('CLI release watch', { exact: true }).first().waitFor()
  assert.equal(await checkNotice.getByRole('link', { name: 'Ouvrir la tâche qui l’a envoyé' }).getAttribute('href'), `/p/${watch.projectId}/schedules/${watch.id}`)

  // A decision answers from its row: the result replaces the buttons, and the decision is closed.
  const decisionEntry = page.locator('[data-notification-row="decision"]').filter({ hasText: 'Publier la nouvelle version ?' })
  await decisionEntry.getByRole('button', { name: 'Oui', exact: true }).click()
  await decisionEntry.getByText('Répondu : Oui', { exact: true }).waitFor()
  await decisionEntry.getByText('Résolue', { exact: true }).waitFor()
  assert.equal(await decisionEntry.getByRole('button', { name: 'Non', exact: true }).count(), 0)
  const answered = await (await context.request.get(`${base}/api/decisions/d1`)).json()
  assert.deepEqual([answered.status, answered.answer?.option], ['answered', 'Oui'])

  // A refused run says why and keeps its button.
  await failingEntry.getByRole('button', { name: 'Relancer', exact: true }).click()
  await failingEntry.getByRole('alert').waitFor()
  await failingEntry.getByRole('button', { name: 'Relancer', exact: true }).waitFor()
  if (shots) await page.screenshot({ path: join(shots, 'history-actions-wide.png'), animations: 'disabled', fullPage: false })

  // A button pressed on a system notification opens here and asks before acting.
  await page.goto(`${base}/notifications?act=${encodeURIComponent('decision-push:option-1')}`)
  const confirm = page.getByRole('dialog', { name: 'Décision à prendre' })
  await confirm.getByText('Supprimer les anciennes branches ?').waitFor()
  if (shots) await page.screenshot({ path: join(shots, 'pressed-confirm-wide.png'), animations: 'disabled' })
  await confirm.getByRole('button', { name: 'Non', exact: true }).click()
  await confirm.waitFor({ state: 'hidden' })
  await page.locator('[data-notification-row="decision"]').filter({ hasText: 'Supprimer les anciennes branches ?' }).getByText('Répondu : Non', { exact: true }).waitFor()
  assert.equal(new URL(page.url()).searchParams.get('act'), null, 'The pressed button is consumed')
  assert.equal((await (await context.request.get(`${base}/api/decisions/d2`)).json()).answer?.option, 'Non')

  // The update button opens About's own confirmation. This checkout has no update channel, so the
  // version check says what an installer instance would.
  // Only the release facts change: a different version would make the page believe Sillage was
  // just updated and open its notes window.
  await page.route('**/api/system/version*', async (route) => {
    const real = await (await route.fetch()).json()
    await route.fulfill({ json: { ...real, channel: 'installer', latest: '9.9.9', updateAvailable: true, releases: [] } })
  })
  // Restarting the demo leaves no session at work: say two are, as the server would count them.
  await page.route('**/api/system/update/status', async (route) => {
    const real = await (await route.fetch()).json()
    await route.fulfill({ json: { ...real, workingSessions: 2 } })
  })
  // A fresh load: the version answer is cached for the session otherwise.
  await page.goto(`${base}/notifications`)
  await history.first().waitFor()
  await page.locator('[data-notification-row="update"]').getByRole('button', { name: 'Mettre à jour', exact: true }).click()
  const updateConfirm = page.getByRole('dialog', { name: 'Mettre à jour vers 9.9.9 ?' })
  await updateConfirm.waitFor()
  await updateConfirm.getByText('2 sessions travaillent en ce moment.', { exact: true }).waitFor()
  assert.equal(new URL(page.url()).pathname, '/settings/a-propos')
  assert.equal(new URL(page.url()).searchParams.get('update'), null, 'Asked once: a reload does not ask again')
  if (shots) await page.screenshot({ path: join(shots, 'update-confirm-wide.png'), animations: 'disabled' })
  await updateConfirm.getByRole('button', { name: 'Annuler', exact: true }).click()
  await updateConfirm.waitFor({ state: 'hidden' })
  await page.unroute('**/api/system/version*')
  await page.unroute('**/api/system/update/status')
  await page.goto(`${base}/notifications`)
  await history.first().waitFor()

  await page.getByRole('button', { name: 'Afficher les plus anciennes', exact: true }).click()
  await history.nth(total - 1).waitFor()
  assert.equal(await history.count(), total)
  await page.getByRole('button', { name: 'Afficher les plus anciennes', exact: true }).waitFor({ state: 'hidden' })

  // Marking everything read empties Activity's rows and leaves no unread entry.
  await page.getByRole('button', { name: 'Tout marquer comme lu', exact: true }).click()
  await page.locator('[data-notification-history] [data-unread]').first().waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Tout marquer comme lu', exact: true }).waitFor({ state: 'hidden' })
  // The history belongs to the Activity space: its column stays open beside the page.
  await activity.waitFor()
  await rows.first().waitFor({ state: 'detached' })

  await page.goto(`${base}/p/${watch.projectId}/schedules`)
  const watchCard = page.locator('li, article, section').filter({ hasText: 'CLI release watch' }).filter({ has: page.getByRole('button', { name: /^Historique/ }) }).last()
  await watchCard.getByRole('button', { name: /^Historique/ }).click()
  await watchCard.getByText('Notification envoyée', { exact: true }).waitFor()
  // Its owner silences it for themselves: the bell says so without hovering.
  const bell = watchCard.getByRole('button', { name: 'Couper ses notifications', exact: true })
  assert.equal(await bell.getAttribute('aria-pressed'), 'false')
  await bell.click()
  const silenced = watchCard.getByRole('button', { name: 'Rétablir ses notifications', exact: true })
  await silenced.waitFor()
  assert.equal(await silenced.getAttribute('aria-pressed'), 'true')
  const mutes = await (await context.request.get(`${base}/api/notifications/mutes`)).json()
  assert.deepEqual(mutes.mutes.map((entry) => entry.source), [{ type: 'schedule', id: watch.id }])
  if (shots) await page.screenshot({ path: join(shots, 'schedule-muted-wide.png'), animations: 'disabled' })

  // Decisions stay one click away from the history.
  await page.goto(`${base}/notifications`)
  await page.getByRole('link', { name: 'Toutes les décisions', exact: true }).click()
  await page.getByRole('heading', { name: 'Décisions', exact: true }).waitFor()

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${base}/notifications`)
  await history.first().waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'The history fits a phone')
  if (shots) await page.screenshot({ path: join(shots, 'history-phone.png'), animations: 'disabled' })

  assert.deepEqual(errors, [])
  await context.close()
  console.log('OK notifications: Activity rows by source, dismissal, history pages, unknown kinds, rich content (Markdown, card link, image viewer, file, fold), session messages (focus, read on arrival, session link, outside link), check-script notices (task link, notified run), a task muted by its owner, buttons (reply, refused run, pressed on a push, update), mark all read, decisions link, 1440px and 390px.')
} finally {
  await browser?.close()
  await Promise.all(children.map(async (child) => {
    if (child.exitCode !== null) return
    const stopped = once(child, 'exit')
    child.kill('SIGTERM')
    await Promise.race([stopped, delay(5000)])
    if (child.exitCode === null) child.kill('SIGKILL')
  }))
  await rm(scratch, { recursive: true, force: true })
}
