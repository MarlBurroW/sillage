import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { ensureReasoningSummary, withReasoningSummary } from '../src/agents/copilot/reasoning-summary.js'
import { captureProcessLogs } from './log-support.js'

function home(t: TestContext, settings?: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'sillage-reasoning-summary-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  if (settings !== undefined) writeFileSync(join(dir, 'settings.json'), settings, { mode: 0o640 })
  return dir
}

const read = (dir: string) => readFileSync(join(dir, 'settings.json'), 'utf8')

test('a missing key is added and the other settings keep their order', (t) => {
  const dir = home(t, '{\n  "model": "auto",\n  "storeTokenPlaintext": true\n}\n')
  ensureReasoningSummary(dir)
  assert.deepEqual(JSON.parse(read(dir)), { reasoningSummary: 'concise', model: 'auto', storeTokenPlaintext: true })
  assert.deepEqual(Object.keys(JSON.parse(read(dir))).slice(1), ['model', 'storeTokenPlaintext'])
  assert.equal(statSync(join(dir, 'settings.json')).mode & 0o777, 0o640, 'the file keeps its permissions')
  assert.deepEqual(readdirSync(dir), ['settings.json'], 'no temporary file is left')
})

test('an explicit choice is never overwritten', (t) => {
  for (const value of ['none', 'detailed', 'auto', 'concise']) {
    const text = `{"model":"auto","reasoningSummary":"${value}"}`
    const dir = home(t, text)
    ensureReasoningSummary(dir)
    assert.equal(read(dir), text, value)
  }
})

test('a file that cannot be read is left untouched', (t) => {
  captureProcessLogs(t)
  for (const text of ['{ not json', '[1, 2]', '', 'null', '{"model": }']) {
    const dir = home(t, text)
    ensureReasoningSummary(dir)
    assert.equal(read(dir), text, JSON.stringify(text))
  }
})

test('a missing file is created, and a missing home is not', (t) => {
  const dir = home(t)
  ensureReasoningSummary(dir)
  assert.deepEqual(JSON.parse(read(dir)), { reasoningSummary: 'concise' })
  assert.equal(statSync(join(dir, 'settings.json')).mode & 0o777, 0o600)
  captureProcessLogs(t)
  const absent = join(dir, 'nowhere')
  ensureReasoningSummary(absent)
  assert.ok(!existsSync(absent))
})

test('comment lines, an empty object and a compact file survive', () => {
  const commented = withReasoningSummary('// Copilot settings\n// kept\n{\n  "model": "auto"\n}\n')
  assert.equal(commented, '// Copilot settings\n// kept\n{\n  "reasoningSummary": "concise",\n  "model": "auto"\n}\n')
  assert.deepEqual(JSON.parse(withReasoningSummary('{}')!), { reasoningSummary: 'concise' })
  assert.deepEqual(JSON.parse(withReasoningSummary('{"a":1}')!), { reasoningSummary: 'concise', a: 1 })
})

test('it is written once: a second call changes nothing', (t) => {
  const dir = home(t, '{"model":"auto"}')
  ensureReasoningSummary(dir)
  const first = read(dir)
  const { mtimeMs } = statSync(join(dir, 'settings.json'))
  ensureReasoningSummary(dir)
  assert.equal(read(dir), first)
  assert.equal(statSync(join(dir, 'settings.json')).mtimeMs, mtimeMs)
})

test('a read-only home is reported, not thrown', (t) => {
  if (process.platform === 'win32' || process.getuid?.() === 0) return t.skip('permissions do not apply')
  const dir = home(t, '{}')
  const logged = captureProcessLogs(t)
  chmodSync(dir, 0o500)
  // Restored in the test itself: the cleanup registered by `home` may run before a `t.after` here.
  try { ensureReasoningSummary(dir) } finally { chmodSync(dir, 0o700) }
  assert.equal(read(dir), '{}')
  assert.deepEqual(logged.map((line) => [line.level, line.subsystem, line.msg]), [['warn', 'copilot', 'Copilot settings not written, reasoningSummary left unset']])
})
