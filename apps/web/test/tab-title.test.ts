import assert from 'node:assert/strict'
import { test } from 'node:test'
import { installTab } from './helpers/tab'

// It follows live statuses, whose socket listens to the page as it loads.
installTab()
const { tabTitle } = await import('../src/lib/tab-title')

test('the tab says what waits, then the page, then where it belongs', () => {
  assert.equal(tabTitle({ awaiting: 2, finished: false, page: { title: 'Navigation revue', context: 'Nimbus' } }), '(2) Navigation revue · Nimbus · Sillage')
  assert.equal(tabTitle({ awaiting: 0, finished: true, page: { title: 'Navigation revue' } }), '✓ Navigation revue · Sillage')
  assert.equal(tabTitle({ awaiting: 1, finished: true, page: null }), '(1) ✓ Sillage')
  assert.equal(tabTitle({ awaiting: 0, finished: false, page: null }), 'Sillage')
})
