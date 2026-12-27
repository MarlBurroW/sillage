import assert from 'node:assert/strict'
import { test } from 'node:test'
import { followTrail, stripTabs, type PanelPlace } from '../src/lib/panel-places'

const at = (tab: PanelPlace['tab'], view: string | null = null): PanelPlace => ({ tab, view })
const walk = (...places: PanelPlace[]) => places.reduce<PanelPlace[]>((trail, place) => followTrail(trail, place), [])

test('what opens from a tab of the panel goes over it, tabs included', () => {
  assert.deepEqual(walk(at('git'), at('files', 'editor')), [at('git'), at('files', 'editor')])
  assert.deepEqual(walk(at('agents'), at('agents', 'workflow'), at('agents', 'agent')).length, 3)
})

test('the same place again changes nothing, not even the list itself', () => {
  const trail = walk(at('files'), at('files', 'editor'))
  assert.equal(followTrail(trail, at('files', 'editor')), trail)
})

test('coming back to a place already passed drops what was over it', () => {
  assert.deepEqual(walk(at('git'), at('files', 'editor'), at('git')), [at('git')])
})

test('a tab chosen in the strip starts over, with its list under what it still has open', () => {
  const trail = walk(at('git'), at('files', 'editor'))
  assert.deepEqual(followTrail(trail, at('card'), true), [at('card')])
  assert.deepEqual(followTrail(trail, at('git', 'turn:1'), true), [at('git'), at('git', 'turn:1')])
})

test('a tab that stands in for one not there yet, or gone, is no place to come back to', () => {
  const instead = (view: string | null = null): PanelPlace => ({ ...at('files', view), standIn: true })
  // A card just linked: Files, until the server says the session has it.
  assert.deepEqual(walk(instead(), at('card')), [at('card')])
  // The card taken off by another device, then a file opened from the list that took its place.
  const left = followTrail(walk(at('git'), at('card')), instead())
  assert.deepEqual(left, [instead()])
  assert.equal(followTrail(left, instead()), left)
  assert.deepEqual(followTrail(left, instead('editor')), [at('files'), instead('editor')])
})

test('the strip shows every tab that fits, and keeps its last place for the others', () => {
  const tabs = ['files', 'git', 'terminals', 'browser', 'card', 'agents', 'history', 'actions']
  assert.deepEqual(stripTabs(tabs, 440), { shown: tabs.slice(0, 6), more: tabs.slice(6) })
  assert.deepEqual(stripTabs(tabs, 360).shown.length, 5)
  assert.deepEqual(stripTabs(tabs, 956), { shown: tabs, more: [] })
  // Exactly as many as there is room for: no « Plus » for a single tab.
  assert.deepEqual(stripTabs(tabs.slice(0, 7), 440).more, [])
})
