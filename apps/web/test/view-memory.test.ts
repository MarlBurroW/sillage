import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readView } from '../src/lib/view-memory'
import { leadsTo, recordPlace } from '../src/lib/trail'

test('a kept view gives back what the list still knows, and nothing another build meant', () => {
  const initial = { query: '', tags: [] as readonly string[], column: 'todo', closed: true as boolean }
  assert.deepEqual(readView(undefined, initial), initial)
  assert.deepEqual(readView({ query: 'cache', column: 'review', gone: 'x' }, initial), { query: 'cache', tags: [], column: 'review', closed: true })
  assert.deepEqual(readView({ query: ['a'], tags: 'x', closed: false }, initial), { query: '', tags: [], column: 'todo', closed: false })
})

test('the trail knows the page right behind, and forgets what was left for another', () => {
  let trail = recordPlace([], 0, '/settings')
  trail = recordPlace(trail, 1, '/settings/news')
  trail = recordPlace(trail, 2, '/p/a/c/b')
  // Back twice, then elsewhere.
  trail = recordPlace(trail, 0, '/settings')
  trail = recordPlace(trail, 1, '/settings/appearance')
  assert.deepEqual(trail, ['/settings', '/settings/appearance'])
  // Forward past an entry this window has not shown since.
  assert.deepEqual(recordPlace(['/a'], 2, '/c'), ['/a', null, '/c'])
  assert.equal(leadsTo('/automations?project=x', '/automations'), true)
  assert.equal(leadsTo('/p/a?section=tools', '/p/a?section=browsers'), false)
  assert.equal(leadsTo('/settings/news', '/settings'), false)
  assert.equal(leadsTo(null, '/settings'), false)
})
