import assert from 'node:assert/strict'
import { test } from 'node:test'
import { proposedFiles } from '../src/lib/edit-files'
import { permissionQuestion } from '../src/lib/permission-question'

const ask = (toolName: string, input: unknown, title: string | null = null, description: string | null = null) => {
  const { key, vars, said } = permissionQuestion({ toolName, input, title, description })
  return [key, vars?.tool ?? null, said]
}

test('a permission is asked in one short question', () => {
  assert.deepEqual(ask('Bash', { command: 'npm test' }), ['permission.ask.command', null, []])
  assert.deepEqual(ask('Edit', { file_path: 'a.ts' }), ['permission.ask.edit', null, []])
  assert.deepEqual(ask('WebFetch', { url: 'https://example.com' }), ['permission.ask.page', null, []])
  // A server's own tool is no shell command, whatever it calls its fields.
  assert.deepEqual(ask('mcp__ops__run_job', { command: 'deploy' }), ['permission.ask.tool', 'run job (ops)', []])
  assert.deepEqual(ask('Codex/Permissions', null), ['permission.ask.tool', 'Codex/Permissions', []])
})

test('what the CLI adds is kept, and what it repeats is not', () => {
  assert.deepEqual(ask('Bash', { command: 'npm test' }, 'Claude wants to run npm test', 'Run the unit tests')[2], ['Run the unit tests'])
  assert.deepEqual(ask('Bash', { command: 'npm test' }, '`npm test`', null)[2], [])
  // A warning that names the command stays whole.
  assert.deepEqual(ask('Bash', { command: 'npm test' }, null, 'npm test runs outside the sandbox')[2], ['npm test runs outside the sandbox'])
  const long = `node -e "${'x'.repeat(80)}"`
  assert.deepEqual(ask('Bash', { command: long }, `Run ${long} outside the sandbox now`)[2], ['Run … outside the sandbox now'])
  assert.deepEqual(ask('Bash', { command: 'ls' }, 'List files', 'List files')[2], ['List files'])
})

test('a change to approve shows its lines, however the CLI sends it', () => {
  const shape = (name: string, input: unknown) => proposedFiles(name, input).map((file) => [file.path, file.hunks.flatMap((hunk) => hunk.lines.map((line) => line.kind[0]! + line.text))])
  assert.deepEqual(shape('Edit', { file_path: 'a.ts', old_string: 'x\ny', new_string: 'x\nz' }), [['a.ts', ['cx', 'ry', 'az']]])
  assert.deepEqual(shape('Write', { file_path: 'b.md', content: 'one\ntwo\n' }), [['b.md', ['aone', 'atwo']]])
  assert.deepEqual(shape('Edit', { changes: [{ path: 'c.ts', kind: { type: 'update', move_path: null }, diff: '@@ -1 +1 @@\n-a\n+b' }, { path: 'd.ts', kind: { type: 'add' }, diff: 'new\n' }] }), [['c.ts', ['ra', 'ab']], ['d.ts', ['anew']]])
  assert.deepEqual(shape('Edit', { file_path: 'e.ts', diff: '@@ -1 +1 @@\n-a\n+b' }), [['e.ts', ['ra', 'ab']]])
  assert.deepEqual(shape('Edit', { file_path: 'f.ts' }), [])
  assert.deepEqual(shape('Bash', { command: 'ls' }), [])
})
