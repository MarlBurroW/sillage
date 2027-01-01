import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARD_TAG_COLORS, TOPIC_COLORS } from '@sillage/protocol'
import './helpers/storage'
import { translate } from '../src/lib/i18n'
import { hasColumn, isDiscussionSpace, projectOfSpace, routeSpace, toldByPage } from '../src/lib/nav-space'
import { colorName } from '../src/lib/project-colors'

test('a page belongs to the space its address says, or tells it once it knows', () => {
  assert.equal(routeSpace('/p/atlas/board'), 'project:atlas')
  assert.equal(routeSpace('/skills/deploy'), 'settings')
  // The account's or a project's: a phone, which has no column, does without.
  assert.equal(routeSpace('/browser-profiles/one'), null)
  assert.equal(toldByPage('/browser-profiles/one'), true)
  assert.equal(toldByPage('/projects/new'), false)
})

test('each colour of a topic or a tag has a name to be read aloud', () => {
  for (const color of new Set([...TOPIC_COLORS, ...CARD_TAG_COLORS])) assert.doesNotMatch(colorName(color, translate), /#/)
  assert.equal(colorName('#5b9df9', translate), 'Blue')
  assert.equal(colorName('#123456', translate), '#123456')
})

test('remote projects and threads select their own column, even with identical local ids', () => {
  const local = '/p/atlas/c/one'
  const first = '/machines/first/p/atlas'
  const second = '/machines/second/p/atlas'
  assert.ok(isDiscussionSpace(routeSpace('/discussions')))
  assert.ok(!isDiscussionSpace(null))
  assert.equal(routeSpace(local), 'project:atlas')
  for (const root of [first, second, '/machines/first/discussions']) {
    const space = routeSpace(root)
    assert.equal(space, 'remote:' + root)
    assert.equal(routeSpace(root + '/c/one'), space)
    assert.equal(routeSpace(root + '/new'), space)
    assert.ok(space && hasColumn(space))
    assert.equal(projectOfSpace(space), null)
    assert.equal(isDiscussionSpace(space), root.endsWith('/discussions'))
  }
  for (const bad of [first + '/board', first + '/c/one/more', '/machines//p/atlas', '/machines/host/p/untrusted%2Fid']) {
    assert.equal(routeSpace(bad), null)
  }
})
