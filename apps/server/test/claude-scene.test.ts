import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const scene = fileURLToPath(new URL('../../../scripts/checks/scenes/claude.mjs', import.meta.url))

test('stopping the long scene during its introduction ends the turn without starting the tool', () => {
  const input = [
    { type: 'user', message: { content: 'Attends' } },
    { type: 'control_request', request_id: 'stop', request: { subtype: 'interrupt' } },
  ].map((event) => JSON.stringify(event)).join('\n') + '\n'
  const output = execFileSync(process.execPath, [scene], { env: {}, input, encoding: 'utf8', timeout: 5000 })
  const events = output.trim().split('\n').map((line) => JSON.parse(line))
  assert.equal(events.some((event) => event.message?.content?.[0]?.type === 'tool_use'), false)
  assert.equal(events.at(-1)?.type, 'result')
  assert.equal(events.at(-1)?.is_error, true)
})
