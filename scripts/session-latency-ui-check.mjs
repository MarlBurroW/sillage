import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fakeClaude } from './checks/fake-claude.mjs'
import { startStack, t } from './checks/harness.mjs'

// Real thread reads under a controlled list of active sessions. Hold the list after
// sending a draft so a fast machine cannot mask a dependency on the next refresh.
const folder = await mkdtemp(join(tmpdir(), 'sillage-session-latency-'))
let stack
try {
  const cli = await fakeClaude(folder)
  stack = await startStack({ web: 'build', config: cli.config, env: cli.env })
  const { page, context } = stack
  const listed = await (await context.request.get('/api/conversations')).json()
  const sessions = listed.filter((row) => row.projectId && !row.scheduleId && !row.benchmarkId && row.lastSeq)
  assert.ok(sessions.length >= 7)
  const six = sessions.slice(0, 6)
    .map((row) => ({ ...row, archivedAt: null, status: 'running' }))
  assert.equal(six.length, 6)
  const quiet = { ...sessions[6], projectId: randomUUID(), status: 'idle', archivedAt: null, lastReadSeq: sessions[6].lastSeq, favorite: false }
  const projects = await (await context.request.get('/api/projects')).json()
  for (const phone of [false, true]) {
    const tab = phone ? await (await stack.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage() : page
    tab.setDefaultTimeout(30_000)
    if (phone) tab.on('pageerror', (error) => stack.errors.push(error.message))
    await tab.routeWebSocket('**/api/ws', (socket) => {
      socket.onMessage((raw) => { if (JSON.parse(String(raw)).t === 'ping') socket.send(JSON.stringify({ t: 'pong' })) })
    })
    await tab.route('**/api/conversations', (route) => route.fulfill({ json: [...six, quiet] }))
    const checked = new Set()
    await tab.route('**/api/projects/*/worktrees/status', (route) => {
      checked.add(new URL(route.request().url()).pathname.split('/')[3])
      return route.fulfill({ json: { base: 'main', computedAt: Date.now(), fresh: true, worktrees: [] } })
    })
    let start
    tab.on('request', (req) => { if (new URL(req.url()).pathname.endsWith('/thread')) start ??= Date.now() })
    await tab.goto('/wall')
    if (phone) await tab.locator('[data-activity-wall]').tap()
    await Promise.all(six.map(({ id }) => tab.locator(`[data-conversation-id="${id}"].wall-tile .wall-tile-thread`).locator('[data-seq], .sg-tool, .wall-tile-ask').first().waitFor({ state: 'attached' })))
    assert.equal(await tab.getByText(t('wall.tile.loading'), { exact: true }).count(), 0)
    assert.equal(checked.has(quiet.projectId), false, 'a project outside Activity must not start a worktree scan')
    assert.ok(start)
    console.log(phone ? 'phone' : 'desk', 'six threads after first request in', Date.now() - start, 'ms')
    if (phone) {
      await tab.context().close()
    } else {
      const reading = tab.waitForRequest(`**/api/projects/${quiet.projectId}/worktrees/status`)
      await tab.goto(`/wall?view=preset-recent&q=worktree%3Anone`)
      await reading
      await tab.locator(`article[data-conversation-id="${quiet.id}"]`).waitFor()
    }
  }

  await page.unroute('**/api/conversations')
  const project = projects.find((entry) => entry.name === 'Nimbus')
  await page.goto(`/p/${project.id}/c/new?agent=claude`)
  await page.locator('[data-sidebar-session]').first().waitFor()
  const gate = Promise.withResolvers()
  try {
    const refresh = page.waitForRequest('**/api/conversations')
    await page.route('**/api/conversations', async (route) => {
      await gate.promise
      await route.continue()
    })
    const receipt = page.waitForResponse((response) =>
      response.request().method() === 'POST' && response.url().endsWith(`/projects/${project.id}/conversations`),
    ).then((response) => ({ response, started: Date.now() }))
    await page.locator('main [data-composer-input]').fill('Enter the list before it refreshes')
    await page.getByRole('button', { name: t('composer.send.aria'), exact: true }).click()
    const { response, started } = await receipt
    const created = await response.json()
    assert.ok(created.id)
    const row = page.locator(`[data-sidebar-session="${created.id}"]`)
    await row.waitFor()
    const elapsed = Date.now() - started
    await refresh
    assert.equal(await row.count(), 1)
    console.log('Sidebar row visible after the creation response in', elapsed, 'ms while the full list is held.')
  } finally {
    gate.resolve()
  }
  assert.deepEqual(stack.errors, [])
} finally {
  await stack?.stop()
  await rm(folder, { recursive: true, force: true })
}
