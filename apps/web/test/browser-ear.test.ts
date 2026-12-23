import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { BrowserEar, browserListens } from '../src/lib/voice/browser-ear.js'

/** The browser's recognition, driven by hand. */
class FakeRecognition {
  static all: FakeRecognition[] = []
  lang = ''
  continuous = false
  interimResults = false
  onstart: (() => void) | null = null
  onresult: ((event: unknown) => void) | null = null
  onerror: ((event: { error: string }) => void) | null = null
  onend: (() => void) | null = null
  stopped = false
  aborted = false
  constructor() { FakeRecognition.all.push(this) }
  start() {}
  stop() { this.stopped = true }
  abort() { this.aborted = true }
  hears(...texts: string[]) { this.onresult?.({ results: texts.map((transcript) => [{ transcript }]) }) }
  ends(error?: string) {
    if (error) this.onerror?.({ error })
    this.onend?.()
  }
}

const last = () => FakeRecognition.all.at(-1)!
function setUp(userAgent = 'Chrome', languages = ['fr-CA', 'en-US']) {
  Object.defineProperty(globalThis, 'window', { value: { webkitSpeechRecognition: FakeRecognition }, configurable: true })
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent, languages }, configurable: true })
}
async function listening() {
  const written: string[] = []
  let lost = 0
  const ear = new BrowserEar('fr', (words) => written.push(words))
  const opened = ear.open(() => { lost++ })
  last().onstart?.()
  await opened
  return { ear, written, lost: () => lost }
}

const before = { window: Object.getOwnPropertyDescriptor(globalThis, 'window'), navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator') }
beforeEach(() => { FakeRecognition.all = []; setUp() })
afterEach(() => {
  mock.timers.reset()
  for (const [name, own] of Object.entries(before)) {
    if (own) Object.defineProperty(globalThis, name, own)
    else delete (globalThis as Record<string, unknown>)[name]
  }
})

test('words are written as they are said, across the sessions the browser cuts', async () => {
  const { ear, written, lost } = await listening()
  assert.equal(last().lang, 'fr-CA', "the person's own country")
  last().hears('ajoute')
  last().hears('ajoute un bouton')
  last().ends()
  assert.equal(FakeRecognition.all.length, 2, 'it goes on listening')
  last().hears('à droite', ' du titre')
  assert.deepEqual(written, ['ajoute', 'ajoute un bouton', 'ajoute un bouton à droite du titre'])
  assert.equal(lost(), 0)

  ear.release()
  assert.ok(last().stopped)
  const words = ear.finish()
  last().hears('à droite', ' du titre.')
  last().ends()
  assert.equal(await words, 'ajoute un bouton à droite du titre.', 'the last words come after the stop')
  assert.equal(FakeRecognition.all.length, 2)
})

test('Chrome on Android repeats what it heard, which is written once', async () => {
  setUp('Linux; Android 16 Chrome')
  const { written } = await listening()
  assert.equal(last().continuous, false)
  last().hears('ajoute', 'ajoute un', 'ajoute un bouton')
  assert.equal(written.at(-1), 'ajoute un bouton')
})

test('a browser that never says it is over does not hold the words', async () => {
  const { ear } = await listening()
  last().hears('bonjour')
  mock.timers.enable({ apis: ['setTimeout'] })
  ear.release()
  const words = ear.finish()
  mock.timers.tick(3_000)
  assert.equal(await words, 'bonjour')
  assert.ok(last().aborted)
})

test('a refused microphone is told, and nothing is retried', async () => {
  const ear = new BrowserEar('fr', () => {})
  const opened = ear.open(() => {})
  last().ends('not-allowed')
  await assert.rejects(opened, /Microphone access was denied/)
  assert.equal(FakeRecognition.all.length, 1)
})

test('what was said survives an interruption; a lost service is told', async () => {
  const taken = await listening()
  last().hears('bonjour')
  last().ends('aborted')
  assert.equal(taken.lost(), 1)
  assert.equal(await taken.ear.finish(), 'bonjour')

  const offline = await listening()
  last().hears('bonjour')
  last().ends('network')
  assert.equal(offline.lost(), 1)
  await assert.rejects(offline.ear.finish(), /cannot transcribe/)
})

test('it does not listen to silence for ever', async () => {
  const { ear, lost } = await listening()
  for (let i = 0; i < 5; i++) last().ends('no-speech')
  assert.equal(lost(), 1)
  assert.equal(FakeRecognition.all.length, 5)
  await assert.rejects(ear.finish(), /No sound picked up/)
})

test('given up, it stays silent', async () => {
  const { ear, written, lost } = await listening()
  const session = last()
  ear.close()
  session.hears('trop tard')
  session.ends('aborted')
  assert.deepEqual(written, [])
  assert.equal(lost(), 0)
  assert.equal(FakeRecognition.all.length, 1)
})

test("the Desktop app's window does not offer it", () => {
  assert.equal(browserListens(), true)
  Object.assign(window, { sillageDesktop: {} })
  assert.equal(browserListens(), false)
  Object.defineProperty(globalThis, 'window', { value: {}, configurable: true })
  assert.equal(browserListens(), false, 'nor does a browser without it')
})
