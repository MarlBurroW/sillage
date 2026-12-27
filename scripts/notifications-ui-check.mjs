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

// The Notifications space end to end on the demo database. Activity keeps what waits on an answer
// (decisions, session requests) and lists no message; the rail's bell counts unread messages with
// the unread dot; its column lists messages only, a page at a time, and the newest unread opens in
// full, read on arrival. A message's page shows its Markdown, files, origin and buttons: a refused
// run says why, a task is muted from its message, the update button opens About's confirmation, a
// button pressed on a system notification is confirmed there, and a newer server's kind falls back
// to its own text. Marking all read quiets the bell; a phone gets the list as a page. Records are
// written straight into the database before the server starts: producers have their own checks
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

/** Writes what the space will show: unread messages, questions it must leave to Activity, rich content, an unknown kind and old read entries. */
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
  // A session's own message (notify_user), unread and the newest: the bell opens on it.
  add('notice', 'notice', ['schedule', 'store-watch'], {
    kind: 'notice', title: 'Fiche du store validée', body: 'La revue Google est passée.', conversationId: session.id, projectId: project.id,
    projectName: 'Nimbus', sourceLabel: 'Veille du store', sourceKind: 'schedule',
  }, { at: now - 20_000, actions: [{ id: 'link-0', kind: 'open', to: 'https://example.test/store', text: 'Voir le store' }] })
  db.prepare('update notification_records set markdown = ? where id = ?').run('Validée **après deux jours** de revue.', 'notice')
  // Sent again run after run while unread: one row counting them, the first two hours ago.
  db.prepare('update notification_records set repeat_count = 30, created_at = ? where id = ?').run(now - 2 * 3_600_000, 'notice')
  // A check script's notify exit (no session): a title alone, its task's run marked notified.
  const watch = db.prepare("select id, project_id as projectId from scheduled_tasks where name = 'CLI release watch'").get()
  assert.ok(watch, 'the demo watch task')
  add('check-notice', 'notice', ['schedule', watch.id], {
    kind: 'notice', title: 'Codex 0.175.0 est sorti', body: '', conversationId: null, taskId: watch.id, projectId: watch.projectId,
    projectName: 'Nimbus', sourceLabel: 'CLI release watch', sourceKind: 'schedule',
  }, { at: now - 210_000, read: now, projectId: watch.projectId })
  // Another message from the same task: deleting what a source sent takes both.
  add('check-notice-2', 'notice', ['schedule', watch.id], {
    kind: 'notice', title: 'Codex 0.174.1 est sorti', body: '', conversationId: null, taskId: watch.id, projectId: watch.projectId,
    projectName: 'Nimbus', sourceLabel: 'CLI release watch', sourceKind: 'schedule',
  }, { at: now - 220_000, read: now, projectId: watch.projectId })
  db.prepare(`insert into scheduled_runs (id, task_id, trigger, status, scheduled_for, started_at, finished_at, summary, check_exit_code, check_output)
    values ('run-notified', ?, 'schedule', 'notified', ?, ?, ?, 'Codex 0.175.0 est sorti', 11, 'Codex 0.175.0 est sorti')`).run(watch.id, now - 50_000, now - 50_000, now - 49_000)
  db.prepare(`insert into attachments (id, notification_id, user_id, filename, mime_type, size_bytes, storage_path, created_at) values ('notice-image', 'notice', ?, 'capture.png', 'image/png', ?, ?, ?)`)
    .run(user.id, (await readFile(join(webDir, 'public', 'icon-192.png'))).byteLength, join(files, 'rich-image-fiche.png'), now)
  add('request', 'cliRequest', ['conversation', 'c1'],
    { kind: 'cliRequest', request: 'permission', conversationId: 'c1', projectId: project.id, conversationTitle: 'Corriger le build', detail: 'Bash : pnpm test' },
    { at: now - 240_000, resolved: now - 200_000 })
  // An automation its circuit breaker paused (card:319): the interface words why, from a number.
  add('paused', 'scheduleFailed', ['schedule', 'issues-hook'],
    { kind: 'scheduleFailed', taskId: 'issues-hook', projectId: project.id, taskName: 'Tri des issues', error: null, pausedAfter: 20 },
    { at: now - 230_000, read: now, title: 'An automation was paused', body: 'Tri des issues' })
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

  // Activity keeps what waits on an answer: the two decisions are there, and no message.
  await page.goto(`${base}/p/${projectId}`)
  await page.locator('[data-nav-space="activity"]').click()
  const activity = page.locator('[data-nav-activity]')
  const awaiting = activity.locator('[data-activity-section="awaiting"]')
  await awaiting.getByText('Publier la nouvelle version ?').waitFor()
  await awaiting.getByText('Supprimer les anciennes branches ?').waitFor()
  assert.equal(await activity.locator('[data-notification-row], [data-activity-notification]').count(), 0, 'Messages are not Activity rows')
  // The bell counts unread messages with the unread dot: the orange count is for what waits on an answer.
  const bell = page.locator('[data-nav-space="notifications"]')
  const bellSays = (label) => page.waitForFunction((expected) => document.querySelector('[data-nav-space="notifications"]')?.getAttribute('aria-label') === expected, `Notifications — ${label}`)
  await bellSays('4 non lues')
  await bell.locator('.nav-tone-unread').waitFor()
  if (shots) await page.screenshot({ path: join(shots, 'activity-questions-wide.png'), animations: 'disabled' })

  // The bell opens the space on the newest unread message, read on arrival: its text, its file, the
  // session that sent it, and a link that opens outside Sillage.
  await context.route('https://example.test/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>Store</title>' }))
  await bell.click()
  await page.waitForURL(`${base}/notifications/notice`)
  const column = page.locator('[data-nav-notifications]')
  const list = column.locator('[data-notification-list] > li')
  const detail = page.locator('main [data-notification-detail]')
  await detail.locator('strong', { hasText: 'après deux jours' }).waitFor()
  await detail.getByRole('img', { name: 'capture.png' }).waitFor()
  assert.equal(await detail.getByRole('link', { name: 'Ouvrir la session', exact: true }).getAttribute('href'), `/p/${projectId}/c/${sessionId}`)
  // Who sent it heads the page, as a task heads its card: the task, in its project.
  await page.getByRole('heading', { level: 1, name: 'Veille du store', exact: true }).waitFor()
  await page.getByRole('heading', { level: 2, name: 'Fiche du store validée', exact: true }).waitFor()
  // Sent thirty times while unread: one row says so, the page says since when.
  assert.equal(await detail.locator('[data-notification-repeats]').innerText(), '30 fois, la première il y a 2 heures')
  const noticeRow = column.locator('[data-notification-row="notice"]').filter({ hasText: 'Fiche du store validée' })
  assert.equal(await noticeRow.locator('[data-notification-repeats]').innerText(), '×30')
  assert.equal(await noticeRow.getAttribute('aria-current'), 'page')
  await noticeRow.and(page.locator(':not([data-unread])')).waitFor()
  await bellSays('3 non lues')
  if (shots) await page.screenshot({ path: join(shots, 'notice-wide.png'), animations: 'disabled' })
  const [store] = await Promise.all([page.waitForEvent('popup'), detail.getByRole('button', { name: 'Voir le store', exact: true }).click()])
  await store.waitForURL('https://example.test/store')
  await store.close()

  // The column lists messages only, a page at a time; a newer server's kind shows its own text.
  assert.equal(await list.count(), 50, 'One page at a time')
  assert.equal(await column.locator('[data-notification-row="decision"], [data-notification-row="cliRequest"]').count(), 0, 'Questions stay in Activity')
  await column.getByText('Extension publiée', { exact: true }).waitFor()
  await column.getByText('Sillage est en ligne sur le Chrome Web Store.', { exact: true }).waitFor()
  const total = 59
  await column.getByRole('button', { name: 'Afficher les plus anciennes', exact: true }).click()
  await list.nth(total - 1).waitFor()
  assert.equal(await list.count(), total)
  await column.getByRole('button', { name: 'Afficher les plus anciennes', exact: true }).waitFor({ state: 'hidden' })

  // A failing task: the message leads to the task, and running it again is refused with a reason.
  const failingRow = column.locator('[data-notification-row="scheduleFailed"]').filter({ hasText: 'Une tâche planifiée échoue' }).filter({ hasText: 'Veille du store' })
  assert.equal(await failingRow.getAttribute('data-unread'), 'true')
  await failingRow.click()
  await page.waitForURL(`${base}/notifications/failing`)
  await detail.getByText('The CLI ended in error.').waitFor()
  assert.equal(await detail.getByRole('link', { name: 'Ouvrir la tâche' }).getAttribute('href'), `/p/${projectId}/schedules/nightly`)
  await detail.getByRole('button', { name: 'Relancer', exact: true }).click()
  await detail.getByRole('alert').waitFor()
  await detail.getByRole('button', { name: 'Relancer', exact: true }).waitFor()
  await bellSays('2 non lues')
  if (shots) await page.screenshot({ path: join(shots, 'failing-wide.png'), animations: 'disabled' })
  // Deleted from its page: the row is gone.
  const deleted = page.waitForResponse((response) => response.url().endsWith('/api/notifications/delete'))
  await page.locator('[data-notification-delete]').click()
  const deleteResponse = await deleted
  if (!deleteResponse.ok()) throw new Error(`delete answered ${deleteResponse.status()}: ${await deleteResponse.text()}`)
  // Nothing else opens, so no other message is read unasked.
  await page.waitForFunction(() => location.pathname === '/notifications')
  await page.getByText('Choisis une notification', { exact: true }).waitFor()
  assert.equal(await page.getByText('Cette notification n’existe plus').count(), 0, 'Gone without saying so')
  await bellSays('2 non lues')
  await failingRow.waitFor({ state: 'detached' })
  assert.equal(await list.count(), total - 1)

  // A paused automation says why in the reader's language, not in the server's.
  await column.locator('[data-notification-row="scheduleFailed"]').filter({ hasText: 'Tri des issues' }).click()
  await page.waitForURL(`${base}/notifications/paused`)
  await detail.getByText('Mise en pause après plus de 20 lancements en une heure.', { exact: false }).waitFor()
  assert.equal(await detail.getByText('An automation was paused').count(), 0, 'the server fallback stays hidden')

  // A producer's rich content, in full on its page: Markdown with its card reference as a link, the
  // image opening in the viewer, and the report one click away.
  await column.locator('[data-notification-row="scheduleFailed"]').filter({ hasText: 'Rapport de publication' }).click()
  await page.waitForURL(`${base}/notifications/rich`)
  const content = detail.locator('[data-notification-content]')
  await content.locator('strong', { hasText: 'fiche' }).waitFor()
  assert.equal(await content.getByRole('link', { name: 'voir le store' }).getAttribute('href'), 'https://example.test/sillage')
  // Card references become the same `#12` buttons as in a conversation, previewing the card.
  await content.locator(`button.sg-card-ref[data-sg-card="${cardNumber}"]`).waitFor()
  await content.getByText('Point 12 du rapport de publication.').waitFor()
  if (shots) await page.screenshot({ path: join(shots, 'rich-wide.png'), animations: 'disabled' })
  await content.getByRole('img', { name: 'fiche.png' }).click()
  const viewer = page.getByRole('dialog')
  await viewer.waitFor()
  await page.keyboard.press('Escape')
  await viewer.waitFor({ state: 'hidden' })
  const reportHref = await content.getByRole('link', { name: /rapport\.txt/ }).getAttribute('href')
  assert.equal(await (await context.request.get(`${base}${reportHref}`)).text(), 'Publiée à 14:02.\n')

  // A check script's notice: no session behind it, so it leads to the task. Its owner silences the
  // task from the message itself, and the bell in the header says so without hovering.
  await column.locator('[data-notification-row="notice"]').filter({ hasText: 'Codex 0.175.0 est sorti' }).click()
  await page.getByRole('heading', { level: 1, name: 'CLI release watch', exact: true }).waitFor()
  assert.equal(await detail.locator('[data-notification-lead]').count(), 0, 'A title alone: nothing repeats the sender')
  assert.equal(await detail.getByRole('link', { name: 'Ouvrir la tâche', exact: true }).getAttribute('href'), `/p/${watch.projectId}/schedules/${watch.id}`)
  const mute = page.getByRole('button', { name: 'Couper ses notifications', exact: true })
  assert.equal(await mute.getAttribute('aria-pressed'), 'false')
  await mute.click()
  const silenced = page.getByRole('button', { name: 'Rétablir ses notifications', exact: true })
  await silenced.waitFor()
  assert.equal(await silenced.getAttribute('aria-pressed'), 'true')
  const mutes = await (await context.request.get(`${base}/api/notifications/mutes`)).json()
  assert.deepEqual(mutes.mutes.map((entry) => entry.source), [{ type: 'schedule', id: watch.id }])
  // Everything the task sent goes in one go, from the trash's menu, after a confirmation that counts it.
  await detail.locator('[data-notification-delete]').click()
  if (shots) await page.screenshot({ path: join(shots, 'delete-menu-wide.png'), animations: 'disabled' })
  await page.getByRole('menuitem', { name: 'Supprimer les 2 de « CLI release watch »', exact: true }).click()
  const sourceConfirm = page.getByRole('dialog', { name: 'Supprimer ces 2 notifications ?' })
  await sourceConfirm.getByText('Leurs fichiers partent avec elles.').waitFor()
  if (shots) await page.screenshot({ path: join(shots, 'delete-source-wide.png'), animations: 'disabled' })
  await sourceConfirm.getByRole('button', { name: 'Supprimer', exact: true }).click()
  await sourceConfirm.waitFor({ state: 'hidden' })
  await column.locator('[data-notification-row="notice"]').filter({ hasText: 'Codex 0.17' }).first().waitFor({ state: 'detached' })
  await list.nth(total - 4).waitFor()
  assert.equal(await list.count(), total - 3)
  assert.equal(new URL(page.url()).pathname, '/notifications')

  // Addresses from before the space had pages lead to the message they name.
  await page.goto(`${base}/notifications?focus=disk`)
  await page.waitForURL(`${base}/notifications/disk`)
  await detail.getByText('Ouvrir le stockage').waitFor()
  if (shots) await page.screenshot({ path: join(shots, 'storage-wide.png'), animations: 'disabled' })
  await bellSays('1 non lues')

  // Marking everything read, from the column's head, leaves no unread row and quiets the bell.
  const markAll = page.locator('[data-nav-column="notifications"]').getByRole('button', { name: 'Tout marquer comme lu', exact: true })
  await markAll.click()
  await markAll.waitFor({ state: 'detached' })
  // The count and the list are two reads: the marks may leave a moment after the button.
  await column.locator('[data-unread]').first().waitFor({ state: 'detached' })
  await bellSays('Rien de nouveau')
  await bell.locator('.nav-tone-unread').waitFor({ state: 'detached' })

  // A button pressed on a system notification lands on its message and asks before acting, even
  // for a question, which the list itself leaves to Activity.
  await page.goto(`${base}/notifications?act=${encodeURIComponent('decision-push:option-1')}`)
  await page.waitForURL(/\/notifications\/decision-push/)
  const confirm = page.getByRole('dialog', { name: 'Décision à prendre' })
  await confirm.getByText('Supprimer les anciennes branches ?').waitFor()
  if (shots) await page.screenshot({ path: join(shots, 'pressed-confirm-wide.png'), animations: 'disabled' })
  await confirm.getByRole('button', { name: 'Non', exact: true }).click()
  await confirm.waitFor({ state: 'hidden' })
  await detail.getByText('Répondu : Non', { exact: true }).waitFor()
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
  await page.goto(`${base}/notifications/update`)
  if (shots) {
    await detail.getByRole('button', { name: 'Mettre à jour', exact: true }).waitFor()
    await page.screenshot({ path: join(shots, 'update-wide.png'), animations: 'disabled' })
  }
  await detail.getByRole('button', { name: 'Mettre à jour', exact: true }).click()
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

  // The task's history says the run notified rather than ran, and its own bell shows the mute.
  await page.goto(`${base}/p/${watch.projectId}/schedules`)
  const watchCard = page.locator('li, article, section').filter({ hasText: 'CLI release watch' }).filter({ has: page.getByRole('button', { name: /^Historique/ }) }).last()
  await watchCard.getByRole('button', { name: /^Historique/ }).click()
  await watchCard.locator('ul').getByText('Notification envoyée', { exact: true }).waitFor()
  await watchCard.getByRole('button', { name: 'Plus', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Rétablir ses notifications', exact: true }).waitFor()
  await page.keyboard.press('Escape')
  if (shots) await page.screenshot({ path: join(shots, 'schedule-muted-wide.png'), animations: 'disabled' })

  // Decisions, the questions' own history, stay one click away from Activity.
  await page.locator('[data-nav-space="activity"]').click()
  await page.locator('[data-nav-column="activity"]').getByRole('link', { name: 'Toutes les décisions', exact: true }).click()
  await page.getByRole('heading', { name: 'Décisions', exact: true }).waitFor()

  // A phone gets the list as a page: its drawer holds the column and would cover a message opened
  // behind it. A row opens the message.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${base}/notifications`)
  const phoneList = page.locator('main [data-notification-list] > li')
  await phoneList.first().waitFor()
  assert.equal(new URL(page.url()).pathname, '/notifications', 'Nothing opens, and nothing is read, behind the drawer')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'The list fits a phone')
  if (shots) await page.screenshot({ path: join(shots, 'list-phone.png'), animations: 'disabled' })
  await phoneList.filter({ hasText: 'Fiche du store validée' }).getByRole('link').click()
  await page.waitForURL(`${base}/notifications/notice`)
  await detail.locator('strong', { hasText: 'après deux jours' }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'A message fits a phone')
  if (shots) await page.screenshot({ path: join(shots, 'notice-phone.png'), animations: 'disabled' })
  // The chevron goes back to the list as it was, a step back rather than one more page.
  const steps = await page.evaluate(() => history.length)
  await page.getByRole('button', { name: /^Retour/ }).click()
  await page.waitForURL(`${base}/notifications`)
  await phoneList.first().waitFor()
  assert.equal(await page.evaluate(() => history.length), steps)
  await page.goForward()
  await page.waitForURL(`${base}/notifications/notice`)
  // Opened from outside, a message has nothing behind it: the list takes its place.
  const fresh = await context.newPage()
  await fresh.setViewportSize({ width: 390, height: 844 })
  await fresh.goto(`${base}/notifications/notice`)
  await fresh.getByRole('button', { name: /^Retour/ }).click()
  await fresh.waitForURL(`${base}/notifications`)
  await fresh.locator('main [data-notification-list] > li').first().waitFor()
  assert.equal(await fresh.getByRole('button', { name: /^Retour/ }).count(), 0, 'The list is a root: nothing above it')
  assert.equal(await fresh.evaluate(() => window.history.state?.idx), 0, 'The message is not left behind the list')
  await fresh.close()
  await page.getByRole('button', { name: /^Retour/ }).click()
  await page.waitForURL(`${base}/notifications`)
  // The bell of the bar is where one is, and tapping it again moves nothing.
  const bellTab = page.locator('[data-tab=notifications]')
  assert.equal(await bellTab.getAttribute('aria-current'), 'page')
  await bellTab.click()
  await phoneList.first().waitFor()
  assert.equal(new URL(page.url()).pathname, '/notifications')
  // Everything is read by now: deleting read ones empties the list, and questions stay in Activity.
  await page.locator('main').getByRole('button', { name: 'Plus', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Supprimer les notifications lues', exact: true }).click()
  const readConfirm = page.getByRole('dialog', { name: 'Supprimer les notifications lues ?' })
  await readConfirm.getByText('Les non lues restent.', { exact: false }).waitFor()
  await readConfirm.getByRole('button', { name: 'Supprimer', exact: true }).click()
  await readConfirm.waitFor({ state: 'hidden' })
  await page.locator('main').getByText('Aucune notification pour l’instant.').waitFor()
  assert.equal((await (await context.request.get(`${base}/api/notifications`)).json()).notifications.length, 0)
  assert.equal((await context.request.get(`${base}/api/notifications/decision-push`)).status(), 200, 'A question is never deleted from here')
  if (shots) await page.screenshot({ path: join(shots, 'emptied-phone.png'), animations: 'disabled' })

  assert.deepEqual(errors, [])
  await context.close()
  console.log('OK notifications: Activity keeps questions, bell count and unread dot, column of messages only (pages, unknown kind), newest unread opened and read on arrival, message pages (Markdown, card link, image viewer, file, session and task links, outside link), refused run, repeats counted, deletion (one, by source, read ones), mute from a message, legacy addresses, mark all read, push button confirmed, update button, notified run, decisions link, 1440px and 390px (list page, message and its chevron, tab, read ones deleted).')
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
