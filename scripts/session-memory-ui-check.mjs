import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { disabledAgents, startStack, t } from './checks/harness.mjs'

// A session's command takes more memory than it may: the kernel ends that command, the server
// answers throughout, the CLI and the other session go on, and the owner reads why. Real server,
// systemd scopes and cgroups; only the CLI is simulated. Without a user systemd (CI, macOS), it
// checks that the limits are not offered.
const agent = join(import.meta.dirname, '../apps/server/test/fixtures/claude-memory-agent.mjs')
const shots = process.env.SILLAGE_UI_SHOTS
const claudeHome = await mkdtemp(join(tmpdir(), 'sillage-check-claude-'))
const stack = await startStack({
  env: { CLAUDE_CONFIG_DIR: claudeHome },
  config: (dir) => {
    // A script, like the real CLI: the SDK runs a `.js` through Node itself, outside any scope.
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
const until = async (what, check, timeoutMs = 30_000) => {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await delay(100)
  }
}
const shot = async (name, target = page) => { if (shots) await target.screenshot({ path: join(shots, `${name}.png`), animations: 'disabled' }) }
const fits = async (target, what) => {
  const overflow = await target.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  assert.ok(overflow <= 0, `${what} wider than the screen by ${overflow}px`)
}

try {
  page.setDefaultTimeout(15_000)
  const settings = await api('PATCH', '/api/me/settings', { whatsNew: { lastSeenVersion: null, showAfterUpdate: false }, onboarding: { completedAt: Date.now() } })
  assert.ok(settings)
  const each = page.getByRole('spinbutton', { name: t('sessions.limits.each'), exact: true })
  const total = page.getByRole('spinbutton', { name: t('sessions.limits.all'), exact: true })
  const { sessionMemoryDefaults: defaults, sessionMemoryGb, totalMemoryGb } = await api('GET', '/api/settings')
  assert.deepEqual([sessionMemoryGb, totalMemoryGb], [null, null])

  await page.goto('/settings/sessions')
  await page.getByRole('spinbutton', { name: t('sessions.limits.live'), exact: true }).waitFor()
  if (!defaults) {
    assert.equal(await each.count(), 0, 'limits offered where sessions share the memory of the server')
    console.log('No user systemd: sessions share the memory of the server, limits not offered.')
  } else {
    // The administrator's limits: automatic until chosen, and coherent.
    assert.equal(await each.getAttribute('placeholder'), String(defaults.sessionGb))
    assert.equal(await total.inputValue(), '')
    await each.fill('2')
    await total.fill('1')
    await page.getByText(t('sessions.memory.order')).waitFor()
    await shot('settings-crossed')
    await each.fill('1')
    await total.fill('3')
    await page.getByRole('region', { name: t('sessions.limits.title') }).getByRole('button', { name: t('common.save') }).click()
    await page.getByText(t('desk.save.saved'), { exact: true }).waitFor()
    await shot('settings')
    const saved = await api('GET', '/api/settings')
    assert.deepEqual([saved.sessionMemoryGb, saved.totalMemoryGb], [1, 3])

    // Two sessions, each its own CLI process.
    const [project] = await api('GET', '/api/projects')
    const start = (title) => api('POST', `/api/projects/${project.id}/conversations`, {
      agent: 'claude', config: { agent: 'claude', model: 'claude-opus-5-5', effort: 'high', permissionMode: 'manual' }, title,
      firstMessage: { clientMessageId: randomUUID(), text: 'hello' },
    })
    const say = (id, text) => api('POST', `/api/conversations/${id}/messages`, { clientMessageId: randomUUID(), text })
    const texts = async (id) => JSON.stringify(await api('GET', `/api/conversations/${id}/events`))
    const answers = async (id, pattern) => [...(await texts(id)).matchAll(pattern)]
    const [heavy, quiet] = await Promise.all([start('Heavy tests'), start('Quiet work')])
    const pidOf = async (id) => (await until('the first answer', async () => (await answers(id, /Still here (\d+)/g))[0]))[1]
    const before = await Promise.all([pidOf(heavy.id), pidOf(quiet.id)])

    // While the command fills its memory, the server keeps answering. Nobody has the thread open:
    // its owner would then read it there, and be told nothing more.
    const slowest = { ms: 0 }
    let watching = true
    const watch = (async () => {
      while (watching) {
        const at = performance.now()
        assert.ok((await fetch(`${stack.api}/api/health`)).ok)
        slowest.ms = Math.max(slowest.ms, performance.now() - at)
        await delay(25)
      }
    })()
    await say(heavy.id, 'FILL-MEMORY')
    await until('the end of the command', async () => (await answers(heavy.id, /The test ended: SIGKILL/g))[0], 60_000)
    watching = false
    await watch
    assert.ok(slowest.ms < 2000, `the server took ${Math.round(slowest.ms)} ms to answer`)

    // A notification kept in the history says it, and so does the thread.
    const kept = await until('the notification', async () => {
      const { notifications } = await api('GET', '/api/notifications')
      const found = notifications.filter((entry) => entry.kind === 'sessionMemory' && entry.data.reason !== 'near')
      return found.length > 0 && found
    })
    assert.deepEqual(kept.map((entry) => [entry.data.conversationId, entry.data.reason, entry.data.limitMb]), [[heavy.id, 'session', 1024]])
    await page.goto('/notifications')
    await page.getByText(t('toast.sessionMemory.killed')).first().waitFor()
    await shot('notifications')
    await page.goto(`/p/${project.id}/c/${heavy.id}`)
    await page.getByText(`${t('toast.sessionMemory.killed')} · ${t('sessionMemory.reason.session', { limit: '1,0 Go' })}`).waitFor()
    await shot('thread')

    // Neither CLI restarted.
    await Promise.all([say(heavy.id, 'and now'), say(quiet.id, 'and now')])
    const again = async (id) => (await until('the next answer', async () => { const found = await answers(id, /Still here (\d+)/g); return new Set(found.map((entry) => entry.index)).size > 1 && found }))
      .map((entry) => entry[1])
    const after = await Promise.all([again(heavy.id), again(quiet.id)])
    assert.deepEqual(after.map((pids) => [...new Set(pids)]), before.map((pid) => [pid]))

    // What a session leaves running is still listed as its own, and as ending with Sillage.
    await say(quiet.id, 'START-SERVER')
    const [, pid] = await until('the server it starts', async () => (await answers(quiet.id, /Serving (\d+) (\d+)/g))[0])
    const service = await until('the server in Services', async () => JSON.stringify(await api('GET', '/api/services')).includes(`"pid":${pid},`) && api('GET', '/api/services'))
    const entry = JSON.stringify(service).match(new RegExp(`\\{[^{}]*"pid":${pid},[^]*?"stopsWithSillage":(true|false)`))
    assert.equal(entry?.[1], 'true')

    await page.goto('/resources')
    await page.getByRole('heading', { name: t('resources.envelope.sessions') }).waitFor()
    // A limit, on a computer: a whole number needs no decimal.
    await page.getByText(t('resources.envelope.each', { limit: '1 Go' })).waitFor()
    await shot('resources')
    await page.getByRole('link', { name: t('resources.envelope.change') }).click()
    await page.waitForURL(/\/settings\/sessions$/)

    const phone = await stack.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true })
    const small = await phone.newPage()
    await small.goto('/settings/sessions')
    await small.getByLabel(t('sessions.memory.each')).waitFor()
    await fits(small, 'Settings › Sessions')
    await shot('settings-phone', small)
    await small.goto('/resources')
    await small.getByRole('heading', { name: t('resources.envelope.sessions') }).waitFor()
    await fits(small, 'Resources')
    await shot('resources-phone', small)
    await phone.close()

    // Stopping Sillage ends what its sessions left running, outside its own process tree.
    assert.deepEqual(stack.errors, [])
    await stack.stop()
    await until('the server left behind to end', () => { try { process.kill(Number(pid), 0); return false } catch { return true } }, 12_000)
    console.log(`Session memory: command ended alone, slowest answer ${Math.round(slowest.ms)} ms.`)
  }
  assert.deepEqual(stack.errors, [])
} finally {
  await stack.stop()
  await rm(claudeHome, { recursive: true, force: true })
}
