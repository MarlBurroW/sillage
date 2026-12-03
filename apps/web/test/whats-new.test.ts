import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_WHATS_NEW, releaseVersion } from '@sillage/protocol'
import { highlightsIn, inRange, planWhatsNew } from '../src/lib/whats-new'
import { highlightImages, type Highlight } from '../src/lib/whats-new-highlights'

const highlight = (id: string, version: string): Highlight => ({
  id,
  version,
  title: 'whatsNew.title',
  body: 'whatsNew.title',
  alt: 'whatsNew.title',
})
const HIGHLIGHTS = [highlight('extension', '0.52.0'), highlight('topics', '0.52.0'), highlight('oauth', '0.50.0')]
const seen = (lastSeenVersion: string | null, showAfterUpdate = true) => ({ lastSeenVersion, showAfterUpdate })
const plan = (installed: string, state = DEFAULT_WHATS_NEW, touring = false) =>
  planWhatsNew({ installed, state, touring, highlights: HIGHLIGHTS })

test('a build counts as the release it is made of', () => {
  assert.equal(releaseVersion('v0.52.0'), '0.52.0')
  assert.equal(releaseVersion('0.52.1'), '0.52.1')
  assert.equal(releaseVersion('v0.51.0-21-gf7f945d42-dirty'), '0.51.0')
  assert.equal(releaseVersion('dev'), null)
  assert.equal(releaseVersion('f7f945d42'), null)
})

test('a range runs after the last seen release up to the installed one', () => {
  const range = { from: '0.49.0', to: '0.52.0' }
  assert.deepEqual(['0.49.0', '0.50.0', '0.51.0', '0.52.0', '0.52.1'].filter((version) => inRange(version, range)), ['0.50.0', '0.51.0', '0.52.0'])
  // Without a previous release, the installed release's line.
  const line = { from: null, to: '0.52.1' }
  assert.deepEqual(['0.51.0', '0.52.0', '0.52.1', '0.52.2', '0.53.0'].filter((version) => inRange(version, line)), ['0.52.0', '0.52.1'])
  assert.deepEqual(highlightsIn(range, HIGHLIGHTS).map((item) => item.id), ['extension', 'topics', 'oauth'])
})

test('nothing for an unreadable version, a release already seen or an older one', () => {
  assert.deepEqual(plan('dev'), { kind: 'none' })
  assert.deepEqual(plan('0.52.0', seen('0.52.0')), { kind: 'none' })
  assert.deepEqual(plan('0.51.0', seen('0.52.0')), { kind: 'none' })
  // A hot-deployed build on top of the seen release changes nothing.
  assert.deepEqual(plan('v0.52.0-3-gabc1234', seen('0.52.0')), { kind: 'none' })
})

test('highlights open the window, whatever the jump', () => {
  assert.deepEqual(plan('0.52.0', seen('0.51.0')), { kind: 'window', range: { from: '0.51.0', to: '0.52.0' } })
  // An account that never saw the window: the installed line, highlights included.
  assert.deepEqual(plan('0.52.1'), { kind: 'window', range: { from: null, to: '0.52.1' } })
})

test('a release without highlights: the window for a new line, a toast for a patch', () => {
  assert.deepEqual(plan('0.53.0', seen('0.52.1')), { kind: 'window', range: { from: '0.52.1', to: '0.53.0' } })
  assert.deepEqual(plan('0.53.2', seen('0.53.0')), { kind: 'toast', range: { from: '0.53.0', to: '0.53.2' } })
  assert.deepEqual(plan('0.53.1'), { kind: 'toast', range: { from: null, to: '0.53.1' } })
  assert.deepEqual(plan('0.53.0'), { kind: 'window', range: { from: null, to: '0.53.0' } })
})

test('a new account starts at the installed release; a tour in progress delays the news', () => {
  assert.deepEqual(plan('0.52.0', DEFAULT_WHATS_NEW, true), { kind: 'record', version: '0.52.0' })
  assert.deepEqual(plan('0.53.0', seen('0.52.0'), true), { kind: 'wait' })
})

test('switched off, updates are recorded silently', () => {
  assert.deepEqual(plan('0.53.0', seen('0.52.0', false)), { kind: 'record', version: '0.53.0' })
})

test('captures fall back to the other language, then to the other theme', () => {
  const images = highlightImages(highlight('topics', '0.52.0'), 'dark', 'fr')
  assert.deepEqual(images, [
    '/whats-new/0.52.0/topics-dark-fr.webp',
    '/whats-new/0.52.0/topics-dark-en.webp',
    '/whats-new/0.52.0/topics-light-fr.webp',
    '/whats-new/0.52.0/topics-light-en.webp',
  ])
  assert.equal(highlightImages(highlight('topics', '0.52.0'), 'light', 'en')[1], '/whats-new/0.52.0/topics-light-fr.webp')
})
