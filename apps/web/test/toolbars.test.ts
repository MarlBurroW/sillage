import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveLine } from '../src/lib/status-bar'
import {
  CONVERSATION_TOOLS,
  DEFAULT_CONVERSATION_TOOLBAR,
  DEFAULT_RAIL_ENTRIES,
  RAIL_ENTRIES,
  setPinned,
  splitToolbar,
  type ConversationToolKey,
} from '../src/lib/toolbars'

const toolbar = (stored = DEFAULT_CONVERSATION_TOOLBAR) => resolveLine(stored, CONVERSATION_TOOLS, DEFAULT_CONVERSATION_TOOLBAR)
const everywhere = () => true

test('the default toolbar keeps what is used mid-conversation in view, the occasional dialogs in More', () => {
  const { shown, more } = splitToolbar(toolbar(), everywhere)
  assert.deepEqual(shown, ['find', 'side-question', 'card', 'actions', 'create-project', 'concentration'])
  assert.deepEqual(more, ['turns', 'details', 'usage', 'instructions', 'compact', 'export', 'handoff', 'move', 'goal'])
})

test('the default rail keeps discussions and pull requests, and puts the occasional entries in More', () => {
  const rail = resolveLine(null, RAIL_ENTRIES, DEFAULT_RAIL_ENTRIES)
  assert.deepEqual(splitToolbar(rail, everywhere), { shown: ['discussions', 'pulls'], more: ['benchmarks', 'automations', 'radio', 'supervision', 'appearance'] })
})

test('an account that arranged its rail before Automations existed finds it in More, its own choices kept', () => {
  const stored = [{ key: 'benchmarks', on: true }, { key: 'discussions', on: false }, { key: 'radio', on: false }, { key: 'supervision', on: false }, { key: 'appearance', on: false }]
  const rail = resolveLine(stored, RAIL_ENTRIES, DEFAULT_RAIL_ENTRIES)
  assert.deepEqual(splitToolbar(rail, everywhere), { shown: ['benchmarks'], more: ['discussions', 'radio', 'supervision', 'appearance', 'pulls', 'automations'] })
})

test('a button this conversation does not offer shows nowhere, pinned or not', () => {
  const projectless = new Set<ConversationToolKey>(['card', 'actions', 'move'])
  const { shown, more } = splitToolbar(toolbar(), (key) => !projectless.has(key))
  assert.ok(!shown.includes('card') && !shown.includes('actions'))
  assert.ok(!more.includes('move'))
})

test('on a narrow row the last pinned buttons wait at the head of More', () => {
  const { shown, more } = splitToolbar(toolbar(), everywhere, 4)
  assert.deepEqual(shown, ['find', 'side-question', 'card', 'actions'])
  assert.deepEqual(more.slice(0, 3), ['create-project', 'concentration', 'turns'])
  assert.deepEqual(splitToolbar(toolbar(), everywhere, 0).shown, [])
})

test('a pinned button shows last in the bar, an unpinned one heads the menu', () => {
  const pinned = setPinned(toolbar(), 'compact', true)
  assert.deepEqual(splitToolbar(pinned, everywhere).shown.at(-1), 'compact')
  const unpinned = setPinned(pinned, 'find', false)
  const { shown, more } = splitToolbar(unpinned, everywhere)
  assert.ok(!shown.includes('find'))
  assert.equal(more[0], 'find')
  // Moving keeps every button exactly once.
  assert.equal(unpinned.length, CONVERSATION_TOOLS.length)
})

test('a saved layout keeps its order, drops unknown buttons and puts new ones in More', () => {
  const items = toolbar([{ key: 'export', on: true }, { key: 'from-the-future', on: true }, { key: 'find', on: false }])
  const { shown, more } = splitToolbar(items, everywhere)
  assert.deepEqual(shown, ['export'])
  assert.equal(more[0], 'find')
  assert.equal(items.length, CONVERSATION_TOOLS.length)
})
