import { resetStorage } from './helpers/storage'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appearancePrefsSchema, type AppearancePrefs } from '@sillage/protocol'
import { APPEARANCE_SETTINGS, applyAppearance } from '../src/lib/appearance'
import { SYNCED_APPEARANCE, adoptAppearance, appearanceSnapshot } from '../src/lib/appearance-sync'
import { fonts } from '../src/lib/fonts'
import { sessionRows } from '../src/lib/session-rows'
import { syntaxTheme } from '../src/lib/syntax-theme'
import { applyTheme } from '../src/lib/theme'
import { thinkingDisplay } from '../src/lib/thinking-display'
import { toolStyle } from '../src/lib/tool-style'
import { typingIndicator } from '../src/lib/typing-indicator'
import { installPage } from './helpers/page'

installPage()

// Font files are CSS chunks Node cannot import: the module says so and keeps the system stack.
const warn = console.warn
console.warn = (...args: unknown[]) => {
  if (!String(args[0]).startsWith('Font ')) warn(...args)
}

const SLIDER_DEFAULTS = Object.fromEntries(Object.entries(APPEARANCE_SETTINGS).map(([name, setting]) => [name, setting.fallback]))

/** What a browser that never chose anything sends, as clients did before the registry. */
const UNTOUCHED: AppearancePrefs = {
  theme: 'dark',
  syntax: 'sillage',
  typingIndicator: 'sillage',
  toolStyle: null,
  thinkingDisplay: null,
  sessionRows: 'standard',
  fonts: { sans: 'system', mono: 'system' },
  values: SLIDER_DEFAULTS,
}

const CHOSEN: AppearancePrefs = {
  theme: 'light',
  syntax: 'ocean',
  typingIndicator: 'orbit',
  toolStyle: 'cards',
  thinkingDisplay: 'live',
  sessionRows: 'git',
  fonts: { sans: 'inter', mono: 'system' },
  values: { ...SLIDER_DEFAULTS, hue: 200, conversationWidth: 1024 },
}

test('the registry lists every field of the schema the server validates, in the order sent', () => {
  assert.deepEqual(Object.keys(SYNCED_APPEARANCE), Object.keys(appearancePrefsSchema.shape))
})

test('a browser that never chose sends what it always sent', () => {
  resetStorage()
  assert.deepEqual(appearanceSnapshot(), UNTOUCHED)
})

test('every synced field reports a local change, for the push', () => {
  let calls = 0
  const stops = Object.values(SYNCED_APPEARANCE).map((field) => field.subscribe(() => {
    calls += 1
  }))
  applyTheme('light')
  syntaxTheme.apply('ocean')
  typingIndicator.apply('orbit')
  toolStyle.apply('cards')
  thinkingDisplay.apply('live')
  sessionRows.apply('git')
  fonts.sans.apply('inter')
  applyAppearance({ hue: 200, conversationWidth: 1024 })
  for (const stop of stops) stop()
  assert.equal(calls, 8)
})

// After the test above: every preference then holds a value of its own, so a swap would show.
test('each synced preference travels under the field it names', () => {
  const snapshot = appearanceSnapshot() as unknown as Record<string, unknown>
  for (const preference of [syntaxTheme, typingIndicator, toolStyle.choice, thinkingDisplay.choice, sessionRows]) {
    assert.equal(snapshot[preference.synced ?? ''], preference.current(), preference.synced)
  }
  for (const slot of ['sans', 'mono'] as const) {
    assert.equal(fonts[slot].synced, 'fonts')
    assert.equal((snapshot.fonts as Record<string, unknown>)[slot], fonts[slot].current())
  }
})

test('the payload keeps its keys and values on the wire, and the schema takes it as is', () => {
  const snapshot = appearanceSnapshot()
  assert.deepEqual(snapshot, CHOSEN)
  assert.equal(JSON.stringify(snapshot), JSON.stringify(CHOSEN))
  assert.deepEqual(appearancePrefsSchema.parse(JSON.parse(JSON.stringify(snapshot))), CHOSEN)
})

test('the account copy round-trips through adoption, storage included', () => {
  adoptAppearance(UNTOUCHED)
  assert.deepEqual(appearanceSnapshot(), UNTOUCHED)
  assert.equal(localStorage.getItem('sillage.typingIndicator'), null)
  assert.equal(localStorage.getItem('sillage.toolStyle'), null)

  adoptAppearance(CHOSEN)
  assert.deepEqual(appearanceSnapshot(), CHOSEN)
  assert.deepEqual(
    ['sillage.theme', 'sillage.syntax', 'sillage.typingIndicator', 'sillage.toolStyle', 'sillage.thinkingDisplay', 'sillage.sessionRows', 'sillage.fontSans', 'sillage.fontMono', 'sillage.hue']
      .map((key) => localStorage.getItem(key)),
    ['light', 'ocean', 'orbit', 'cards', 'live', 'git', 'inter', null, '200'],
  )
})

test('names this client does not know keep the theme and palette, and reset the rest', () => {
  adoptAppearance(CHOSEN)
  adoptAppearance({
    theme: 'neon',
    syntax: null,
    typingIndicator: 'spinner',
    toolStyle: 'future-style',
    fonts: { sans: 'comic-sans', mono: null },
    // Out of bounds, or omitted: what a reset elsewhere sends for the other sliders.
    values: { hue: 999 },
  })
  assert.deepEqual(appearanceSnapshot(), {
    ...UNTOUCHED,
    theme: 'light',
    syntax: 'ocean',
    values: { ...SLIDER_DEFAULTS, hue: 360 },
  })
})
