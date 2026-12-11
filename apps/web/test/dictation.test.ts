import assert from 'node:assert/strict'
import { test } from 'node:test'
import { carrySlot, fillSlot, openSlot, slotWords } from '../src/lib/dictation-slot.js'
import { Scribe } from '../src/lib/voice/scribe.js'
import { FakeSocket, installSockets } from './helpers/fake-socket.js'

// --- Their place in the field -----------------------------------------------------------

test('dictated words are spaced as typed ones would be, and replaced as they change', () => {
  const slot = openSlot('Regarde le fichier', 7)
  const first = fillSlot(slot, 'bien')
  assert.equal(first.text, 'Regarde bien le fichier')
  const second = fillSlot(first, 'bien ce test et')
  assert.equal(second.text, 'Regarde bien ce test et le fichier')
  const words = slotWords(second)!
  assert.equal(second.text.slice(words.start, words.end), 'bien ce test et')
  assert.equal(fillSlot(second, '').text, 'Regarde le fichier', 'words taken back leave no trace')
  assert.equal(slotWords(slot), null)

  assert.equal(fillSlot(openSlot('', 0), 'Bonjour.').text, 'Bonjour.')
  assert.equal(fillSlot(openSlot('Un.\n', 4), 'Deux.').text, 'Un.\nDeux.')
  assert.equal(fillSlot(openSlot('(voir )', 6), 'ceci').text, '(voir ceci )')
  assert.equal(fillSlot(openSlot('court', 99), 'mot').text, 'court mot', 'a caret from a longer text')
})

test('the words keep their place while something else changes, and lose it once touched', () => {
  const slot = fillSlot(openSlot('Avant. Après.', 6), 'les mots')
  assert.equal(slot.text, 'Avant. les mots Après.')
  const before = carrySlot(slot, 'Bien avant. les mots Après.')!
  assert.equal(fillSlot(before, 'les mots dictés').text, 'Bien avant. les mots dictés Après.')
  const after = carrySlot(slot, 'Avant. les mots Après tout.')!
  assert.equal(fillSlot(after, 'les mots dictés').text, 'Avant. les mots dictés Après tout.')
  assert.equal(carrySlot(slot, 'Avant. les bons mots Après.'), null)
  // Nothing was said yet: typing goes on, and the words come where the caret was.
  const typed = carrySlot(openSlot('Note', 4), 'Note : ')!
  assert.equal(fillSlot(typed, 'ceci').text, 'Note ceci : ')
})

// --- What is said, written down ---------------------------------------------------------

const tick = () => new Promise((resolve) => setImmediate(resolve))
const flush = async () => { for (let i = 0; i < 8; i++) await tick() }
const FRAMES_PER_SECOND = 16_000 / 512

/** A scribe, the recordings it sends (in seconds) and the words it tells. `answer` writes a recording down. */
function scribe(live: boolean, answer: (call: number) => string | Response | Error = () => '') {
  installSockets()
  const recordings: { seconds: number; language: FormDataEntryValue | null }[] = []
  const told: string[] = []
  Object.assign(globalThis, {
    fetch: async (path: string, { body }: { body: FormData }) => {
      assert.equal(path, '/api/stt/transcribe')
      const file = body.get('file') as File
      recordings.push({ seconds: Math.round((file.size - 44) / 2 / 16_000), language: body.get('language') })
      const given = answer(recordings.length)
      if (given instanceof Error) throw given
      return given instanceof Response ? given : Response.json({ text: given })
    },
  })
  const made = new Scribe({ live, language: 'fr' }, (words) => told.push(words))
  const speak = (seconds: number, level = 0.3) => { for (let i = 0; i < seconds * FRAMES_PER_SECOND; i++) made.hear(new Float32Array(512).fill(level)) }
  return { scribe: made, speak, told, recordings }
}

test('words are told as they are said, and all of them once it is over', async () => {
  const { scribe: pen, speak, told, recordings } = scribe(true)
  const [socket] = FakeSocket.all
  assert.equal(socket!.url, 'wss://sillage.test/api/voice/listen?language=fr')
  socket!.accept()
  speak(1)
  socket!.say({ t: 'partial', turn: 1, text: 'Regarde le', finished: 0 })
  speak(1)
  socket!.say({ t: 'partial', turn: 1, text: 'Regarde le fichier ', finished: 0.4 })
  const over = pen.finish()
  assert.deepEqual(socket!.told.at(-1), { t: 'commit', turn: 1 })
  socket!.say({ t: 'final', turn: 1, text: 'Regarde le fichier README.' })
  assert.equal(await over, 'Regarde le fichier README.')
  assert.deepEqual(told, ['Regarde le', 'Regarde le fichier', 'Regarde le fichier README.'])
  assert.equal(recordings.length, 0)
  assert.equal(socket!.readyState, 3)
  assert.equal(pen.error, null)
})

test('a connection lost on the way costs no word: the recording gives them back, the rest comes live', async () => {
  const { scribe: pen, speak, told, recordings } = scribe(true, () => 'Je voudrais que tu')
  const [first] = FakeSocket.all
  first!.accept()
  speak(2)
  first!.say({ t: 'partial', turn: 1, text: 'Je voudrais', finished: 0 })
  first!.drop()
  const second = FakeSocket.all[1]!
  second.accept()
  speak(1)
  second.say({ t: 'partial', turn: 2, text: 'regardes le', finished: 0 })
  await flush()
  assert.deepEqual(told, ['Je voudrais', 'Je voudrais regardes le', 'Je voudrais que tu regardes le'])
  const over = pen.finish()
  second.say({ t: 'final', turn: 2, text: 'regardes le build.' })
  assert.equal(await over, 'Je voudrais que tu regardes le build.')
  assert.deepEqual(recordings, [{ seconds: 2, language: 'fr' }])
})

test('a connection that gives no word rests while what is said is recorded, then gets another chance', async () => {
  const { scribe: pen, speak, told, recordings } = scribe(true, (call) => ['Un deux', 'trois quatre'][call - 1]!)
  const [socket] = FakeSocket.all
  const asked = () => socket!.told.filter((message) => typeof message === 'object')
  socket!.accept()
  speak(2)
  socket!.say({ t: 'failed', turn: 1, code: 'stt_provider_error' })
  speak(8)
  speak(0.5, 0)
  assert.deepEqual(asked(), [{ t: 'turn', turn: 1 }])
  speak(3)
  speak(0.5, 0)
  assert.deepEqual(asked(), [{ t: 'turn', turn: 1 }, { t: 'turn', turn: 2 }])
  speak(1)
  socket!.say({ t: 'partial', turn: 2, text: 'cinq six', finished: 0 })
  await flush()
  assert.equal(told.at(-1), 'Un deux trois quatre cinq six', 'in the order it was said, whatever came first')
  const over = pen.finish()
  socket!.say({ t: 'final', turn: 2, text: 'cinq six.' })
  assert.equal(await over, 'Un deux trois quatre cinq six.')
  assert.deepEqual(recordings.map(({ seconds }) => seconds), [2, 12])
})

test('last words that do not come live are written from the recording', async () => {
  const { scribe: pen, speak, recordings } = scribe(true, () => 'Alors voilà.')
  FakeSocket.all[0]!.accept()
  speak(2)
  FakeSocket.all[0]!.say({ t: 'partial', turn: 1, text: 'Alors voi', finished: 0 })
  const over = pen.finish()
  FakeSocket.all[0]!.drop()
  assert.equal(await over, 'Alors voilà.')
  assert.equal(recordings.length, 1)
})

test('where nothing is live, all the words come at the end', async () => {
  const { scribe: pen, speak, told, recordings } = scribe(false, () => 'Bonjour à tous.')
  speak(3)
  assert.equal(FakeSocket.all.length, 0)
  assert.deepEqual(told, [])
  assert.equal(await pen.finish(), 'Bonjour à tous.')
  assert.deepEqual(recordings, [{ seconds: 3, language: 'fr' }])
})

test('nothing said is nothing written', async () => {
  const short = scribe(false, () => 'Merci d’avoir regardé cette vidéo !')
  short.speak(0.1)
  assert.equal(await short.scribe.finish(), '')
  assert.equal(short.recordings.length, 0)
  const noise = scribe(false, () => 'Merci d’avoir regardé cette vidéo !')
  noise.speak(2)
  assert.equal(await noise.scribe.finish(), '')
})

test('a refusal is told, and leaves the words that came live', async () => {
  const refused = () => Response.json({ error: { code: 'stt_not_configured', message: 'No.' } }, { status: 409 })
  const { scribe: pen, speak } = scribe(true, refused)
  FakeSocket.all[0]!.accept()
  speak(2)
  FakeSocket.all[0]!.say({ t: 'partial', turn: 1, text: 'Déjà dit', finished: 0 })
  const over = pen.finish()
  FakeSocket.all[0]!.drop()
  assert.equal(await over, 'Déjà dit')
  assert.equal((pen.error as { code: string }).code, 'stt_not_configured')
})

test('a network that comes back is waited for', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { scribe: pen, speak, recordings } = scribe(false, (call) => call < 3 ? new TypeError('Failed to fetch') : 'Enfin.')
  speak(2)
  const over = pen.finish()
  await flush()
  t.mock.timers.tick(700)
  await flush()
  t.mock.timers.tick(1_600)
  assert.equal(await over, 'Enfin.')
  assert.equal(recordings.length, 3)
})

test('a network away for long loses nothing while they still speak, then is given up', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let online = false
  const { scribe: pen, speak, told } = scribe(true, () => online ? 'Le début,' : new TypeError('Failed to fetch'))
  const wait = async (seconds: number) => { for (let i = 0; i < seconds; i++) { t.mock.timers.tick(1_000); await flush() } }
  FakeSocket.all[0]!.accept()
  speak(2)
  FakeSocket.all[0]!.say({ t: 'partial', turn: 1, text: 'Le déb', finished: 0 })
  FakeSocket.all[0]!.drop()
  FakeSocket.all[1]!.drop()
  await wait(180)
  online = true
  await wait(30)
  assert.equal(told.at(-1), 'Le début,')
  online = false
  speak(2)
  const over = pen.finish()
  await wait(180)
  assert.equal(await over, 'Le début,')
  assert.ok(pen.error instanceof TypeError)
})

test('a long dictation is cut where it is quiet, so that no recording is too heavy', async () => {
  const { scribe: pen, speak, recordings } = scribe(false, (call) => `Partie ${call}.`)
  speak(5 * 60 + 20)
  await flush()
  assert.equal(recordings.length, 0, 'never in the middle of a word while there is room')
  speak(0.5, 0)
  await flush()
  assert.equal(recordings.length, 1)
  speak(10)
  assert.equal(await pen.finish(), 'Partie 1. Partie 2.')
  const [first, second] = recordings
  assert.ok(first!.seconds === 320 && second!.seconds === 10, JSON.stringify(recordings))
})

test('giving up closes the connection and asks for nothing', async () => {
  const { scribe: pen, speak, told, recordings } = scribe(true)
  FakeSocket.all[0]!.accept()
  speak(2)
  pen.close()
  await flush()
  assert.equal(FakeSocket.all[0]!.readyState, 3)
  assert.deepEqual([FakeSocket.all.length, told.length, recordings.length], [1, 0, 0])
})
