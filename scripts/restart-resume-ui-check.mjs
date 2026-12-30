import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { disabledAgents, startStack, t, waitReady } from './checks/harness.mjs'

// Sessions cut mid-turn by a real stop, then by two real crashes of the server: the first resume by
// themselves, the others wait in Activity and in their thread. Only the CLI is simulated.
const agent = join(import.meta.dirname, '../apps/server/test/fixtures/claude-memory-agent.mjs')
const shots = process.env.SILLAGE_UI_SHOTS
const claudeHome = await mkdtemp(join(tmpdir(), 'sillage-check-claude-'))
const stack = await startStack({
  env: { CLAUDE_CONFIG_DIR: claudeHome },
  config: (dir) => {
    const binary = join(dir, 'claude')
    writeFileSync(binary, `#!/bin/sh\nexec "${process.execPath}" "${agent}" "$@"\n`, { mode: 0o755 })
    return disabledAgents('codex', 'opencode', 'grok', 'copilot', 'antigravity') + `[agents.claude]\nbinary = ${JSON.stringify(binary)}\n`
  },
})
const { page, context } = stack
const api = async (method, path, data) => {
  const response = await context.request.fetch(path, { method, data })
  assert.ok(response.ok(), `${method} ${path} ${response.status()} ${(await response.text()).slice(0, 400)}`)
  return response.status() === 204 ? null : response.json()
}
const until = async (what, check, timeoutMs = 45_000) => {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await delay(200)
  }
}
const shot = async (name, target = page) => { if (shots) await target.screenshot({ path: join(shots, `${name}.png`), animations: 'disabled' }) }

let server = stack.processes.find((child) => child.label === 'server')
const restart = async (signal) => {
  const exited = once(server, 'exit')
  server.kill(signal)
  await exited
  server = stack.run('server', ['--import', 'tsx', 'src/main.ts'])
  await waitReady(`${stack.api}/api/health`, server)
}

try {
  page.setDefaultTimeout(20_000)
  await api('PATCH', '/api/me/settings', { whatsNew: { lastSeenVersion: null, showAfterUpdate: false }, onboarding: { completedAt: Date.now() } })
  // The demo also seeds active sessions. A slow automatic resume of one of them can be
  // caught by the next crash and turn the phone's single-session action into "Resume all".
  for (const { id, status } of await api('GET', '/api/conversations')) {
    if (status === 'running' || status === 'awaiting_input') await api('POST', `/api/conversations/${id}/interrupt`)
  }
  const [project] = await api('GET', '/api/projects')
  const start = (title) => api('POST', `/api/projects/${project.id}/conversations`, {
    agent: 'claude', config: { agent: 'claude', model: 'claude-opus-5-5', effort: 'high', permissionMode: 'manual' }, title,
    firstMessage: { clientMessageId: randomUUID(), text: 'hello' },
  })
  const events = async (id) => JSON.stringify(await api('GET', `/api/conversations/${id}/events`))
  const answered = async (id, times) => ((await events(id)).match(/"text":"Still here \d+"/g) ?? []).length >= times
  const status = async (id) => (await api('GET', '/api/conversations')).find((entry) => entry.id === id)?.status
  const resumes = async () => (await api('GET', '/api/restart-resumes')).sessions
  const work = async (id) => {
    await api('POST', `/api/conversations/${id}/messages`, { clientMessageId: randomUUID(), text: 'WORK-FOREVER' })
    await until('the turn', async () => (await status(id)) === 'running' && !(await events(id)).endsWith('"message.queued"'))
    // The CLI has it: cut before that, the message would wait in the queue instead.
    await delay(1500)
  }

  const [first, second, stopped] = await Promise.all([start('Refonte du menu'), start('Tests du paiement'), start('Session arrêtée')])
  await Promise.all([first, second, stopped].map(({ id }) => until('the first answer', () => answered(id, 1))))

  // The fake CLI acknowledges Stop but never ends this turn. Only the other session should resume.
  await Promise.all([work(first.id), work(stopped.id)])
  await api('POST', `/api/conversations/${stopped.id}/interrupt`)
  assert.equal(await status(stopped.id), 'running')
  await restart('SIGTERM')
  assert.deepEqual((await resumes()).map((entry) => [entry.conversationId, entry.status]), [[first.id, 'scheduled']])
  await page.goto(`/p/${project.id}/c/${first.id}`)
  await page.getByText(t('restartResume.scheduled')).waitFor()
  await shot('scheduled')
  await page.getByText(t('restartResume.notice')).waitFor({ timeout: 45_000 })
  await until('the resumed answer', () => answered(first.id, 2))
  assert.equal(await answered(stopped.id, 2), false)
  await until('the scheduled line to leave', async () => (await page.locator('[data-restart-resume]').count()) === 0)
  await shot('resumed')

  // Two crashes in a row: nothing resumes, both wait for the user.
  await Promise.all([work(first.id), work(second.id)])
  await restart('SIGKILL')
  await restart('SIGKILL')
  const offered = await resumes()
  assert.deepEqual(offered.map((entry) => entry.conversationId).sort(), [first.id, second.id].sort())
  assert.deepEqual(offered.map((entry) => [entry.status, entry.reason]), [['offered', 'crash_loop'], ['offered', 'crash_loop']])

  // The page stayed open through both crashes: it finds out by itself.
  await page.getByText(t('restartResume.reason.crash_loop')).waitFor({ timeout: 45_000 })
  await shot('offered-thread')
  await page.locator('[data-restart-resume="offered"]').getByRole('button', { name: t('restartResume.resume') }).click()
  await until('the session resumed from its thread', () => answered(first.id, 3))
  await until('the offer to leave the thread', async () => (await page.locator('[data-restart-resume="offered"]').count()) === 0)
  assert.deepEqual((await resumes()).map((entry) => entry.conversationId), [second.id])

  // The other one from Activity, whose wall shows it too.
  await page.goto('/wall', { waitUntil: 'domcontentloaded' })
  const row = page.locator('[data-activity-cut-sessions] button')
  await row.waitFor()
  await shot('activity')
  await row.click()
  const dialog = page.locator('[data-restart-resume-dialog]')
  await dialog.getByText('Tests du paiement').waitFor()
  await shot('dialog')

  // On a phone, a card of its own opens the same choices: everything that describes a session leads to it.
  const hand = await (await stack.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage()
  hand.on('pageerror', (error) => stack.errors.push(error.message))
  await hand.goto('/wall', { waitUntil: 'domcontentloaded' })
  const card = hand.locator('[data-activity-cut-sessions]')
  await card.getByRole('button', { name: t('restartResume.resume'), exact: true }).waitFor()
  await shot('activity-phone', hand)
  const sheet = hand.locator('[data-restart-resume-dialog]')
  const reason = sheet.locator('li', { hasText: 'Tests du paiement' }).getByText(t('restartResume.reason.crash_loop'))
  await card.getByText(t('restartResume.activity.cause')).tap()
  await reason.waitFor()
  const overflow = await hand.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  assert.ok(overflow <= 0, `wider than the phone by ${overflow}px`)
  await shot('dialog-phone', hand)
  // The link's target lies over these words: that is what the finger meets, once the sheet is up.
  await sheet.evaluate((node) => Promise.all(node.getAnimations({ subtree: true }).filter((one) => one.effect?.getTiming().iterations !== Infinity).map((one) => one.finished.catch(() => {}))))
  await reason.tap({ force: true })
  await hand.waitForURL((url) => url.pathname.endsWith(second.id))
  await sheet.waitFor({ state: 'detached' })
  await hand.goto('/wall', { waitUntil: 'domcontentloaded' })
  await card.getByText(t('restartResume.activity.cause')).tap()
  await sheet.getByRole('button', { name: t('restartResume.resumeAll') }).tap()
  await sheet.waitFor({ state: 'detached' })
  // Answered there: the window left open on the computer has nothing more to ask.
  await dialog.waitFor({ state: 'detached' })
  await until('the session resumed from Activity', () => answered(second.id, 2))
  assert.deepEqual(await resumes(), [])

  assert.deepEqual(stack.errors, [])
  console.log('Restart resume: orderly restart, crash loop, thread and Activity OK, on a phone too')
} finally {
  await stack.stop()
  await rm(claudeHome, { recursive: true, force: true })
}
