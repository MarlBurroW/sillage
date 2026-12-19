import { resetStorage } from './helpers/storage'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { installPage } from './helpers/page'
import type { Preference } from '../src/lib/preference'

const page = installPage()

// Font files are CSS chunks Node cannot import: the module says so and keeps the system stack.
const warn = console.warn
console.warn = (...args: unknown[]) => {
  if (!String(args[0]).startsWith('Font ')) warn(...args)
}

let loads = 0
/** A fresh copy of a module, which reads `localStorage` again as a new page load does. */
async function load<M>(path: string): Promise<M> {
  loads += 1
  return await import(`${path}?load=${loads}`) as M
}

type Module<M> = Promise<M>
const typingModule = (): Module<typeof import('../src/lib/typing-indicator')> => load('../src/lib/typing-indicator.ts')
const rowsModule = (): Module<typeof import('../src/lib/session-rows')> => load('../src/lib/session-rows.ts')
const toolsModule = (): Module<typeof import('../src/lib/tool-style')> => load('../src/lib/tool-style.ts')
const thinkingModule = (): Module<typeof import('../src/lib/thinking-display')> => load('../src/lib/thinking-display.ts')
const terminalModule = (): Module<typeof import('../src/lib/terminal-prefs')> => load('../src/lib/terminal-prefs.ts')
const fontsModule = (): Module<typeof import('../src/lib/fonts')> => load('../src/lib/fonts.ts')
const syntaxModule = (): Module<typeof import('../src/lib/syntax-theme')> => load('../src/lib/syntax-theme.ts')
const editorModule = (): Module<typeof import('../src/lib/editor-preferences')> => load('../src/lib/editor-preferences.ts')

interface Case {
  name: string
  key: string
  /** The preference from a fresh copy of its module. */
  open: () => Promise<Preference<unknown>>
  /** What the store this replaced wrote, and what it reads as. */
  stored: [string, unknown]
  garbage: string
  fallback: unknown
  /** A value to apply, and what lands in storage. */
  next: [unknown, string]
  /** Whether choosing the fallback writes it rather than forgetting the key. */
  storesFallback?: boolean
  /** What the page shows: with `next` applied, then with the fallback. */
  shows?: { read: () => unknown; values: [unknown, unknown] }
}

const CASES: Case[] = [
  {
    name: 'typing indicator', key: 'sillage.typingIndicator', open: async () => (await typingModule()).typingIndicator,
    stored: ['orbit', 'orbit'], garbage: 'spinner', fallback: 'sillage', next: ['wave', 'wave'],
  },
  {
    name: 'session rows', key: 'sillage.sessionRows', open: async () => (await rowsModule()).sessionRows,
    stored: ['git', 'git'], garbage: 'custom', fallback: 'standard', next: ['usage', 'usage'],
  },
  {
    name: 'tool style', key: 'sillage.toolStyle', open: async () => (await toolsModule()).toolStyle.choice,
    stored: ['cards', 'cards'], garbage: 'future-style', fallback: null, next: ['console', 'console'],
  },
  {
    name: 'thinking display', key: 'sillage.thinkingDisplay', open: async () => (await thinkingModule()).thinkingDisplay.choice,
    stored: ['live', 'live'], garbage: 'expanded', fallback: null, next: ['hidden', 'hidden'],
  },
  {
    name: 'terminal text size', key: 'sillage.terminal.fontSize', open: async () => (await terminalModule()).terminalFontSize,
    stored: ['16', 16], garbage: '16.5', fallback: 13, next: [14, '14'],
  },
  {
    name: 'interface font', key: 'sillage.fontSans', open: async () => (await fontsModule()).fonts.sans,
    stored: ['inter', 'inter'], garbage: 'comic-sans', fallback: 'system', next: ['geist', 'geist'],
    shows: { read: () => page.style.get('--sg-font-sans'), values: ["'Geist Variable'", undefined] },
  },
  {
    name: 'code font', key: 'sillage.fontMono', open: async () => (await fontsModule()).fonts.mono,
    stored: ['fira-code', 'fira-code'], garbage: 'courier', fallback: 'system', next: ['victor-mono', 'victor-mono'],
    shows: { read: () => page.style.get('--sg-font-mono'), values: ["'Victor Mono Variable'", undefined] },
  },
  {
    name: 'code palette', key: 'sillage.syntax', open: async () => (await syntaxModule()).syntaxTheme,
    stored: ['ocean', 'ocean'], garbage: 'neon', fallback: 'sillage', next: ['nuit', 'nuit'], storesFallback: true,
    shows: { read: () => page.dataset.syntax, values: ['nuit', undefined] },
  },
  {
    name: 'Markdown view', key: 'sillage.markdownView', open: async () => (await editorModule()).markdownView,
    stored: ['source', 'source'], garbage: 'raw', fallback: 'preview', next: ['source', 'source'], storesFallback: true,
  },
  {
    name: 'SVG view', key: 'sillage.svgView', open: async () => (await editorModule()).svgView,
    stored: ['source', 'source'], garbage: 'image', fallback: 'preview', next: ['source', 'source'], storesFallback: true,
  },
  {
    name: 'editor wrapping', key: 'sillage.editorWrap', open: async () => (await editorModule()).editorWrap,
    stored: ['off', 'off'], garbage: 'yes', fallback: 'on', next: ['off', 'off'], storesFallback: true,
  },
]

for (const entry of CASES) {
  test(`${entry.name}: reads what was stored, falls back on garbage, notifies and applies`, async () => {
    resetStorage()
    localStorage.setItem(entry.key, entry.stored[0])
    assert.equal((await entry.open()).current(), entry.stored[1])

    localStorage.setItem(entry.key, entry.garbage)
    const preference = await entry.open()
    assert.equal(preference.current(), entry.fallback)
    assert.equal(preference.resolve(entry.garbage), entry.fallback)
    assert.equal(preference.resolve(undefined), entry.fallback)
    assert.equal(preference.resolve(entry.stored[0]), entry.stored[1])
    // Nothing reaches the page at load: index.html or `restoreFonts` take care of the first paint.
    if (entry.shows) assert.equal(entry.shows.read(), entry.shows.values[1])

    let calls = 0
    const stop = preference.subscribe(() => {
      calls += 1
    })
    preference.apply(entry.next[0])
    assert.equal(calls, 1)
    assert.equal(preference.current(), entry.next[0])
    assert.equal(localStorage.getItem(entry.key), entry.next[1])
    if (entry.shows) assert.equal(entry.shows.read(), entry.shows.values[0])

    preference.apply(entry.fallback)
    assert.equal(calls, 2)
    assert.equal(localStorage.getItem(entry.key), entry.storesFallback ? String(entry.fallback) : null)
    if (entry.shows) assert.equal(entry.shows.read(), entry.shows.values[1])

    stop()
    preference.apply(entry.next[0])
    assert.equal(calls, 2)
  })
}

test('the tool style and reasoning display in effect read the stored choice, else the default', async () => {
  resetStorage()
  localStorage.setItem('sillage.toolStyle', 'cards')
  assert.equal((await toolsModule()).toolStyle.current(), 'cards')
  localStorage.setItem('sillage.toolStyle', 'future-style')
  assert.equal((await toolsModule()).toolStyle.current(), 'inline')
  localStorage.setItem('sillage.thinkingDisplay', 'live')
  assert.equal((await thinkingModule()).thinkingDisplay.current(), 'live')
})

test('the terminal zooms by one step within its bounds, and forgets the default', async () => {
  resetStorage()
  localStorage.setItem('sillage.terminal.fontSize', '24')
  const { terminalFontSize, zoomTerminal } = await terminalModule()
  let calls = 0
  terminalFontSize.subscribe(() => {
    calls += 1
  })
  zoomTerminal(1)
  assert.equal(calls, 0)
  zoomTerminal(-1)
  assert.deepEqual([terminalFontSize.current(), localStorage.getItem('sillage.terminal.fontSize')], [23, '23'])
  zoomTerminal(0)
  assert.deepEqual([terminalFontSize.current(), localStorage.getItem('sillage.terminal.fontSize')], [13, null])
  assert.equal(calls, 2)
})
