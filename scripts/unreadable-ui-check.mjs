import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { disabledAgents, startStack, t } from './checks/harness.mjs'

/**
 * Rows a newer version of Sillage saved (docs/ACP-AGENTS.md): every list that leaves some out
 * says how many, instead of the text of an empty list, in its column as in its page, and the address
 * of a missing one says the same instead of claiming it is gone. On a phone each list is a page, which
 * says it too: in place of its empty state, or after its last row, clear of the bar at the bottom. The
 * line leaves once the rows read again.
 * An API key is the exception: listed with a badge, since it can still be revoked, but not edited.
 */
const Database = createRequire(join(import.meta.dirname, '../apps/server/package.json'))('better-sqlite3')
const NEWER_CONFIG = '{"agent":"acp-x","model":7}'

// Built: page after page of a phone over Vite, Chromium reserves several GB of the disk.
const stack = await startStack({ web: 'build', config: disabledAgents('claude', 'codex', 'opencode', 'grok', 'copilot', 'antigravity') })
const database = new Database(join(stack.data, 'data/sillage.db'))
try {
  const { page, context } = stack
  page.setDefaultTimeout(30_000)
  const list = async (path) => (await context.request.get(path)).json()
  const [conversations, schedules, [project]] = await Promise.all(['/api/conversations', '/api/schedules', '/api/projects'].map(list))
  const { userId } = conversations[0]
  const { agent, config } = schedules[0]
  assert.ok((await context.request.post('/api/tokens', { data: { label: 'Newer', scopes: ['tasks:read'], agent, config } })).ok())

  const stored = ['conversations', 'scheduled_tasks', 'api_tokens'].map((table) => [table, database.prepare(`SELECT id, config FROM ${table}`).all()])
  for (const [table] of stored) database.prepare(`UPDATE ${table} SET config = ?`).run(NEWER_CONFIG)
  database.prepare(`INSERT INTO benchmarks (id, user_id, name, prompt, variants, max_duration_minutes, created_at, updated_at)
    VALUES ('newer', ?, 'Newer', 'Write it.', ?, 20, 1, 1)`).run(userId, `[{"id":"v1","label":"X","config":${NEWER_CONFIG}}]`)

  const notice = (kind, count) => t(`shell.unreadable.${kind}.${count === 1 ? 'one' : 'many'}`, { count })
  const missing = {
    conversations: notice('conversations', conversations.length),
    schedules: notice('schedules', schedules.length),
    benchmarks: notice('benchmarks', 1),
  }
  const text = (scope, value) => scope.getByText(value, { exact: true })
  const column = page.locator('[data-nav-column]')
  const main = page.locator('main')

  // Automations and benchmarks have their list in the page, without a column.
  for (const [path, line, empty, ...scopes] of [
    [`/p/${project.id}`, missing.conversations, 'shell.conversations.empty', column],
    ['/discussions/memory', missing.conversations, 'discussions.empty', column],
    ['/automations', missing.schedules, 'schedule.emptyAll', main],
    [`/automations/${schedules[0].id}`, missing.schedules, 'automation.notFound', main],
    ['/benchmarks', missing.benchmarks, 'benchmark.empty', main],
    ['/benchmarks/newer', missing.benchmarks, 'benchmark.notFound', main],
  ]) {
    await page.goto(path)
    for (const scope of scopes) await text(scope, line).waitFor()
    assert.equal(await text(page, t(empty)).count(), 0, `${path} still says « ${t(empty)} »`)
  }

  // What one may do to a key is in the menu of its line.
  const keyMenu = async () => {
    await main.getByRole('button', { name: t('apiKeys.actions', { name: 'Newer' }), exact: true }).click()
    await page.getByRole('menuitem', { name: t('apiTokens.action.revoke'), exact: true }).waitFor()
    return (key) => page.getByRole('menuitem', { name: t(key), exact: true }).count()
  }
  await page.goto('/settings/api')
  await text(main, t('apiTokens.unreadable')).waitFor()
  assert.equal(await (await keyMenu())('apiTokens.edit.action'), 0)

  const phone = await stack.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const mobile = await phone.newPage()
  mobile.setDefaultTimeout(30_000)
  const screen = mobile.locator('main')
  for (const [path, line, empty] of [
    [`/p/${project.id}/sessions`, missing.conversations, 'shell.conversations.empty'],
    ['/discussions', missing.conversations, 'discussions.empty'],
    ['/automations', missing.schedules, 'schedule.emptyAll'],
    [`/automations/${schedules[0].id}`, missing.schedules, 'automation.notFound'],
    ['/benchmarks', missing.benchmarks, 'benchmark.empty'],
    ['/benchmarks/newer', missing.benchmarks, 'benchmark.notFound'],
  ]) {
    await mobile.goto(path)
    await text(screen, line).waitFor()
    assert.equal(await text(mobile, t(empty)).count(), 0, `${path} still says « ${t(empty)} » on a phone`)
  }
  // All but one read again: the line closes a list that has rows.
  const [, rows] = stored.find(([table]) => table === 'conversations')
  const store = database.prepare('UPDATE conversations SET config = ? WHERE id = ?')
  for (const row of rows.slice(1)) store.run(row.config, row.id)
  await mobile.goto(`/p/${project.id}/sessions`)
  await mobile.evaluate(() => document.documentElement.style.setProperty('--sg-safe-bottom', '34px'))
  const line = text(screen, notice('conversations', 1))
  await line.waitFor()
  await line.evaluate((node) => {
    // Down to the very end of the list, which leaves the bar its room.
    let list = node.parentElement
    while (!/auto|scroll/.test(getComputedStyle(list).overflowY)) list = list.parentElement
    list.scrollTop = list.scrollHeight
  })
  const [end, bar] = await Promise.all([line, mobile.locator('[data-bottom-bar-root]')].map((part) => part.boundingBox()))
  assert.ok(end.y + end.height <= bar.y, `the line ends at ${end.y + end.height}, under the bar at ${bar.y}`)
  for (const row of rows) store.run(NEWER_CONFIG, row.id)
  await phone.close()

  // The newer version is back: the open list says so as soon as it is read again.
  await page.goto(`/p/${project.id}`)
  await text(column, missing.conversations).waitFor()
  for (const [table, rows] of stored) {
    const restore = database.prepare(`UPDATE ${table} SET config = ? WHERE id = ?`)
    for (const row of rows) restore.run(row.config, row.id)
  }
  database.prepare('DELETE FROM benchmarks').run()
  const renamed = conversations.find((entry) => entry.projectId === project.id && !entry.archivedAt && !entry.scheduleId)
  assert.ok((await context.request.patch(`/api/conversations/${renamed.id}`, { data: { title: 'Lue de nouveau' } })).ok())
  await column.getByText('Lue de nouveau').waitFor()
  await text(column, missing.conversations).waitFor({ state: 'detached' })
  await page.goto('/automations')
  await main.locator('[data-automation-group]').first().waitFor()
  assert.equal(await text(page, missing.schedules).count(), 0)
  await page.goto('/benchmarks')
  await text(main, t('benchmark.empty')).waitFor()
  assert.equal(await text(page, missing.benchmarks).count(), 0)
  await page.goto('/settings/api')
  assert.equal(await (await keyMenu())('apiTokens.edit.action'), 1)
  assert.equal(await text(main, t('apiTokens.unreadable')).count(), 0)

  assert.deepEqual(stack.errors, [])
  console.log('unreadable rows: every list and page says what it leaves out')
} finally {
  database.close()
  await stack.stop()
}
