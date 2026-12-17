import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, type TestContext } from 'node:test'
import { sillageEventSchema, DEFAULT_CLAUDE_CONFIG, type SillageEvent } from '@sillage/protocol'
import { ConfigDamageWatch } from '../src/agents/claude/config-damage.js'
import { ClaudeRunner } from '../src/agents/claude/runner.js'
import { describeConfigDamage } from '../src/agents/claude/signals.js'
import type { RunnerContext } from '../src/agents/types.js'

/** Card 277: a damaged `.claude.json` ends every session on an empty `error_during_execution`; only stderr says why. */

// Verbatim from Claude Code 2.1.341 (SDK 0.3.351) against a scratch CLAUDE_CONFIG_DIR.
const DIR = '/tmp/probe277-cfg-vEn2t7'
const WITH_BACKUP = [
  `\nClaude configuration file at ${DIR}/.claude.json is corrupted: JSON Parse error: Unexpected EOF\n`,
  `The corrupted file has been backed up to: ${DIR}/backups/.claude.json.corrupted.1797522132995\n`,
  `A backup file exists at: ${DIR}/backups/.claude.json.backup.1700000000000\nYou can manually restore it by running: cp -f "${DIR}/backups/.claude.json.backup.1700000000000" "${DIR}/.claude.json"\n\n`,
  `Configuration error in ${DIR}/.claude.json: JSON Parse error: Unexpected EOF\n`,
]
const WITHOUT_BACKUP = [
  `\nClaude configuration file at ${DIR}/.claude.json is corrupted: JSON Parse error: Unexpected EOF\n`,
  `The corrupted file has been backed up to: ${DIR}/backups/.claude.json.corrupted.1797522129575\n\nConfiguration error in ${DIR}/.claude.json: JSON Parse error: Unexpected EOF\nNo backup of this file was found.\nFix the JSON in ${DIR}/.claude.json, or move the file aside to start with default settings.\n`,
]

test('the damaged file and its newest backup are read from stderr', () => {
  const watch = new ConfigDamageWatch()
  for (const chunk of WITH_BACKUP) watch.feed(chunk)
  assert.deepEqual(watch.current(), {
    file: `${DIR}/.claude.json`,
    reason: 'JSON Parse error: Unexpected EOF',
    backup: `${DIR}/backups/.claude.json.backup.1700000000000`,
    corruptedCopy: `${DIR}/backups/.claude.json.corrupted.1797522132995`,
    restoreCommand: `cp -f "${DIR}/backups/.claude.json.backup.1700000000000" "${DIR}/.claude.json"`,
  })
})

test('a missing backup is reported as such, and a path with spaces survives', () => {
  const watch = new ConfigDamageWatch()
  for (const chunk of WITHOUT_BACKUP) watch.feed(chunk)
  assert.equal(watch.current()?.backup, null)
  assert.equal(watch.current()?.restoreCommand, null)

  const spaced = new ConfigDamageWatch()
  spaced.feed('Claude configuration file at /home/a b/.claude.json is corrupted: bad\n')
  assert.equal(spaced.current()?.file, '/home/a b/.claude.json')
})

test('chunks cut anywhere give the same reading', () => {
  const text = WITH_BACKUP.join('')
  const whole = new ConfigDamageWatch()
  whole.feed(text)
  for (const size of [1, 7, 33]) {
    const watch = new ConfigDamageWatch()
    for (let i = 0; i < text.length; i += size) watch.feed(text.slice(i, i + size))
    assert.deepEqual(watch.current(), whole.current(), `chunks of ${size}`)
  }
})

test('ordinary stderr reports nothing, and reset forgets a report', () => {
  const watch = new ConfigDamageWatch()
  watch.feed('Warning: something unrelated\n')
  assert.equal(watch.current(), null)
  watch.feed(WITH_BACKUP[0]!)
  assert.ok(watch.current())
  watch.reset()
  assert.equal(watch.current(), null)
})

test('the notice names the file and keeps the restore command in its details', () => {
  const watch = new ConfigDamageWatch()
  for (const chunk of WITH_BACKUP) watch.feed(chunk)
  const event = describeConfigDamage(watch.current()!)
  assert.equal(event.code, 'claude_config_corrupted')
  assert.equal(event.id, 'claude-config-corrupted')
  assert.equal(event.level, 'warning')
  assert.ok(event.message.includes(`${DIR}/.claude.json`))
  assert.deepEqual(event.details, watch.current())
  sillageEventSchema.parse(event)
})

async function run(t: TestContext, stderr: string[]): Promise<SillageEvent[]> {
  const cwd = await mkdtemp(join(tmpdir(), 'sillage-claude-damage-'))
  const events: SillageEvent[] = []
  const result = { type: 'result', subtype: 'error_during_execution', is_error: true, errors: [], duration_ms: 0, duration_api_ms: 0, num_turns: 0, total_cost_usd: 0, usage: {}, modelUsage: {}, permission_denials: [], session_id: 'fixture-session', uuid: 'u-result' }
  const ctx: RunnerContext = {
    conversationId: 'test', cwd, config: { ...DEFAULT_CLAUDE_CONFIG, permissionMode: 'manual' }, resumeSessionId: null, attachmentsRoot: cwd,
    binary: fileURLToPath(new URL('./fixtures/claude-agent.mjs', import.meta.url)),
    processEnv: { CLAUDE_FIXTURE_TRACE: join(cwd, 'trace.jsonl'), CLAUDE_FIXTURE_STDERR: JSON.stringify(stderr), CLAUDE_FIXTURE_IDLE_EVENTS: JSON.stringify([result]) },
    projectOverview: () => null, maskedInstructionRoots: () => [], memoryDir: () => null,
    resolveMcpServers: () => ({ servers: [], failures: [] }), skillRoots: () => [],
    emit: (event) => events.push(event), setStatus: () => {}, setAgentSessionId: () => {},
    updateConfig: () => {}, openPermissionRequest: () => 'permission', closePermissionRequest: () => {},
  }
  const runner = new ClaudeRunner(ctx, (model) => model, async () => null)
  t.after(async () => { await runner.stop(); await rm(cwd, { recursive: true, force: true }) })
  await runner.start()
  const deadline = Date.now() + 5000
  while (!events.some((event) => event.type === 'turn.completed') && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10))
  return events
}

test('an empty failure caused by a damaged config becomes a notice, not an empty error', async (t) => {
  const events = await run(t, WITH_BACKUP)
  const notice = events.find((event) => event.type === 'agent.notice' && event.code === 'claude_config_corrupted')
  assert.ok(notice?.type === 'agent.notice')
  assert.equal((notice.details as { backup: string }).backup, `${DIR}/backups/.claude.json.backup.1700000000000`)
  assert.equal(events.some((event) => event.type === 'error'), false)
  assert.ok(events.some((event) => event.type === 'turn.completed' && event.stopReason === 'error_during_execution'))
})

test('the same empty failure without that stderr keeps its error', async (t) => {
  const events = await run(t, [])
  assert.equal(events.some((event) => event.type === 'agent.notice' && event.code === 'claude_config_corrupted'), false)
  assert.ok(events.some((event) => event.type === 'error' && event.code === 'error_during_execution'))
})

test('a result that overtakes stderr still waits for it', async () => {
  const watch = new ConfigDamageWatch()
  const settled = watch.settle()
  let done = false
  void settled.then(() => { done = true })
  watch.feed(WITH_BACKUP[0]!)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(done, false, 'the first line is not the whole message')
  for (const chunk of WITH_BACKUP.slice(1)) watch.feed(chunk)
  await settled
  assert.ok(watch.current()?.backup)
})
