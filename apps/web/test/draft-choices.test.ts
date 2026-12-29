import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_CONFIGS } from '@sillage/protocol'
import { readChoices } from '../src/lib/draft-choices'

test('choices kept for a draft are read back whole', () => {
  const stored = {
    agent: 'codex',
    configs: { codex: { ...DEFAULT_CONFIGS.codex, model: 'kept' } },
    tree: { kind: 'new', name: 'feat/7-arrows', baseRef: '' },
    topic: null,
    project: null,
  }
  const read = readChoices(JSON.parse(JSON.stringify(stored)))!
  assert.equal(read.agent, 'codex')
  assert.equal(read.configs.codex?.model, 'kept')
  assert.deepEqual(read.tree, stored.tree)
  // Null is an answer: no topic, no project. It is not the same as nothing chosen.
  assert.equal(read.topic, null)
  assert.equal(read.project, null)
})

test('what no longer parses is dropped, and the rest stays', () => {
  const read = readChoices({
    agent: 'no-such-agent',
    configs: { claude: DEFAULT_CONFIGS.claude, gone: { agent: 'gone' }, broken: 3 },
    tree: { kind: 'tree' },
    topic: 4,
  })!
  assert.ok(!('agent' in read))
  assert.deepEqual(Object.keys(read.configs), ['claude'])
  assert.ok(!('tree' in read))
  assert.ok(!('topic' in read))
  assert.ok(!('project' in read))
  assert.equal(readChoices(null), null)
  assert.equal(readChoices('x'), null)
})

test('each kind of folder asks for its own words', () => {
  const tree = (value: unknown) => readChoices({ tree: value })!.tree
  assert.deepEqual(tree({ kind: 'root', id: 'x' }), { kind: 'root' })
  assert.deepEqual(tree({ kind: 'tree', id: 'abc' }), { kind: 'tree', id: 'abc' })
  assert.equal(tree({ kind: 'new', name: 'feat/x' }), undefined)
  assert.equal(tree({ kind: 'elsewhere' }), undefined)
})
