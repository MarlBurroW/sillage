import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LiveEar } from '../src/lib/voice/live-ear.js'
import { Mp3Frames } from '../src/lib/voice/mp3.js'
import { Speaker, type SpeechSink } from '../src/lib/voice/speaker.js'
import { WavFrames } from '../src/lib/voice/wav.js'
import { FakeSocket, installSockets } from './helpers/fake-socket.js'

const tick = () => new Promise((resolve) => setImmediate(resolve))

// --- Sound as it downloads --------------------------------------------------------------

const FRAME_S = 1152 / 44_100
/** An MP3 of silence: what matters here is where its frames start and end. */
function mp3(seconds: number): Uint8Array {
  const tag = [0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 10, ...Array<number>(10).fill(0)]
  const frame = [0xff, 0xfb, 0x50, 0xc4, ...Array<number>(204).fill(0)]
  return Uint8Array.from([...tag, ...Array.from({ length: Math.round(seconds / FRAME_S) }, () => frame).flat()])
}

test('an MP3 is followed frame by frame, however it is cut', () => {
  const file = mp3(1)
  const frames = new Mp3Frames()
  for (let end = 1; end <= file.length; end += 97) {
    frames.scan(file.subarray(0, end))
    assert.ok(frames.end <= end)
    assert.equal(frames.end === 0 ? 0 : (frames.end - 20) % 208, 0)
  }
  frames.scan(file)
  assert.equal(frames.end, file.length)
  assert.ok(Math.abs(frames.seconds - 1) < 0.02, String(frames.seconds))

  const other = new Mp3Frames()
  other.scan(new TextEncoder().encode('RIFF....WAVEfmt '.repeat(50)))
  assert.deepEqual([other.end, other.seconds], [0, 0], 'a WAV has no frame to count')
})

/** Silence as bare samples, behind the header the server gives them: their size is not known yet. */
function wav(seconds: number, size = 0xffff_ffff): Uint8Array {
  const view = new DataView(new ArrayBuffer(44 + Math.round(seconds * 24_000) * 2))
  for (const [at, text] of [[0, 'RIFF'], [8, 'WAVEfmt '], [36, 'data']] as const) new TextEncoder().encodeInto(text, new Uint8Array(view.buffer, at))
  view.setUint32(4, size, true)
  for (const [at, value] of [[16, 16], [24, 24_000], [28, 48_000], [40, size]] as const) view.setUint32(at, value, true)
  for (const [at, value] of [[20, 1], [22, 1], [32, 2], [34, 16]] as const) view.setUint16(at, value, true)
  return new Uint8Array(view.buffer)
}

test('bare samples are followed as they come, and cut into files that say their size', () => {
  const file = wav(1)
  const frames = new WavFrames()
  frames.scan(file.subarray(0, 30))
  assert.equal(frames.seconds, 0)
  frames.scan(file.subarray(0, 44 + 12_001))
  assert.deepEqual([frames.end, frames.seconds], [44 + 12_000, 0.25], 'half a sample is none')
  const part = new DataView(frames.file(file, frames.end))
  assert.deepEqual([part.byteLength, part.getUint32(4, true), part.getUint32(40, true)], [12_044, 12_036, 12_000])

  // One that gives its size may hold something else after its sound.
  const tagged = new WavFrames()
  const whole = Uint8Array.from([...wav(1, 48_000), ...new TextEncoder().encode('LIST....')])
  tagged.scan(whole)
  assert.equal(tagged.seconds, 1)
  assert.equal(new DataView(tagged.file(whole, whole.length)).getUint32(40, true), 48_000)

  const stereo = wav(1)
  stereo[22] = 2
  const other = new WavFrames()
  other.scan(stereo)
  assert.equal(other.seconds, 0, 'left for the browser, once complete')
  assert.deepEqual(new Uint8Array(other.file(stereo, stereo.length)), stereo)
})

/** An audio output whose clock only moves when told, keeping what it was given to play. */
class FakeContext {
  sampleRate = 1_000
  currentTime = 0
  destination = {}
  decodings: number[] = []
  refusePrefixes = false
  /** Samples heard, in order: each one's value tells its place in the passage. Those fading out are left out. */
  heard: number[] = []
  private playing: { at: number; data: Float32Array; stopAt: number; done: boolean; onended: (() => void) | null }[] = []

  private node = () => ({ connect: (next: unknown) => next, disconnect: () => {}, gain: { setTargetAtTime: () => {}, setValueAtTime: () => {} }, fftSize: 0 })
  createGain = () => this.node()
  createAnalyser = () => this.node()
  createBuffer = (_channels: number, length: number) => {
    const data = new Float32Array(length)
    return { data, copyToChannel: (samples: Float32Array) => data.set(samples) }
  }
  createBufferSource = () => {
    const entry = { at: 0, data: new Float32Array(0) as Float32Array, stopAt: Infinity, done: false, onended: null as (() => void) | null }
    const source = {
      buffer: null as { data: Float32Array } | null,
      connect: () => {},
      set onended(handler: (() => void) | null) { entry.onended = handler },
      start: (at: number) => { entry.at = at; entry.data = source.buffer!.data; this.playing.push(entry) },
      stop: (at: number) => { entry.stopAt = at },
    }
    return source
  }

  /** A ramp as long as the frames say: sample 12 is worth 12. */
  decodeAudioData = async (buffer: ArrayBuffer) => {
    const bytes = new Uint8Array(buffer)
    const frames = bytes[0] === 0x52 ? new WavFrames() : new Mp3Frames()
    frames.scan(bytes)
    if (frames instanceof WavFrames) assert.equal(new DataView(buffer).getUint32(40, true), bytes.length - 44, 'a browser believes it')
    const { seconds } = frames
    this.decodings.push(seconds)
    if (this.refusePrefixes && seconds < 1.9) throw new Error('not a whole file')
    const samples = Float32Array.from({ length: Math.round(seconds * this.sampleRate) }, (_, index) => index)
    return { getChannelData: () => samples }
  }

  /** Lets time pass, a hundredth of a second at a time. */
  async play(seconds: number): Promise<void> {
    for (let step = 0; step < Math.round(seconds * 100); step++) {
      const from = this.currentTime
      const to = (this.currentTime = Math.round((from + 0.01) * 1e6) / 1e6)
      for (const entry of this.playing) {
        if (entry.done) continue
        for (const [index, value] of entry.data.entries()) {
          const at = entry.at + index / this.sampleRate
          if (at >= from - 1e-9 && at < to - 1e-9 && entry.stopAt === Infinity) this.heard.push(value)
        }
        if (entry.at + entry.data.length / this.sampleRate <= to + 1e-9 || entry.stopAt <= to) {
          entry.done = true
          entry.onended?.()
        }
      }
      await tick()
    }
  }
}

/** A speaker whose downloads are fed by hand. */
function speaker() {
  const context = new FakeContext()
  const downloads: { text: string; previous: string; signal: AbortSignal; sink: SpeechSink; done: () => void; fail: (err: Error) => void }[] = []
  const passages: (string | null)[] = []
  const errors: unknown[] = []
  const voice = new Speaker(
    context as unknown as AudioContext,
    ({ text, previous }, signal, sink) => new Promise<void>((resolve, reject) => {
      downloads.push({ text, previous, signal, sink, done: resolve, fail: reject })
      signal.addEventListener('abort', () => reject(new Error('aborted')))
    }),
    { onPassage: (text) => passages.push(text), onError: (err) => errors.push(err) },
  )
  return { context, downloads, passages, errors, voice }
}

const ramp = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => from + index)

test('a passage is heard from its first words, whole and without a seam', async () => {
  const { context, downloads, passages, voice } = speaker()
  voice.say(['Bonjour.'])
  const file = mp3(2)
  downloads[0]!.sink.restart()
  // Twice as fast as it plays, in small pieces.
  for (let at = 0; at < file.length; at += 160) {
    downloads[0]!.sink.push(file.subarray(at, at + 160))
    await context.play(0.01)
  }
  assert.ok(context.heard.length > 0, 'it spoke before the end of the download')
  assert.deepEqual(passages, ['Bonjour.'])
  downloads[0]!.done()
  await context.play(3)
  const whole = Math.round(Math.round(2 / FRAME_S) * FRAME_S * 1_000)
  assert.deepEqual(context.heard, ramp(0, whole))
  assert.deepEqual(passages, ['Bonjour.', null])
  assert.ok(context.decodings.reduce((sum, seconds) => sum + seconds, 0) < 4 * 2, `decoded too often: ${context.decodings.length}`)
})

test('so are bare samples, for a provider that gives no file', async () => {
  const { context, downloads, voice } = speaker()
  voice.say(['Bonjour.'])
  const file = wav(2)
  downloads[0]!.sink.restart()
  for (let at = 0; at < file.length; at += 961) {
    downloads[0]!.sink.push(file.subarray(at, at + 961))
    await context.play(0.01)
  }
  assert.ok(context.heard.length > 0, 'it spoke before the end of the download')
  downloads[0]!.done()
  await context.play(3)
  assert.deepEqual(context.heard, ramp(0, 2_000))
})

test('a connection slower than speech pauses it, and loses nothing', async () => {
  const { context, downloads, voice } = speaker()
  voice.say(['Une phrase.'])
  const file = mp3(2)
  downloads[0]!.sink.restart()
  for (let at = 0; at < file.length; at += 160) {
    downloads[0]!.sink.push(file.subarray(at, at + 160))
    await context.play(0.04)
  }
  downloads[0]!.done()
  await context.play(3)
  assert.deepEqual(context.heard, ramp(0, context.heard.length))
  assert.ok(context.heard.length > 1_900)
})

test('a browser that only decodes whole files still speaks', async () => {
  const { context, downloads, voice } = speaker()
  context.refusePrefixes = true
  voice.say(['Une phrase.'])
  downloads[0]!.sink.restart()
  const file = mp3(2)
  for (let at = 0; at < file.length; at += 2_000) {
    downloads[0]!.sink.push(file.subarray(at, at + 2_000))
    await tick()
  }
  downloads[0]!.done()
  await context.play(3)
  assert.ok(context.heard.length > 1_900)
  assert.equal(context.decodings.length, 2, 'one refusal is enough')
})

async function load(download: { sink: SpeechSink; done: () => void }, seconds: number): Promise<void> {
  download.sink.restart()
  download.sink.push(mp3(seconds))
  await tick()
  download.done()
  for (let i = 0; i < 4; i++) await tick()
}

test('passages load one after the other, each told what came before, and not too far ahead', async () => {
  const { context, downloads, voice, passages } = speaker()
  voice.say(['Un.', 'Deux.', 'Trois.', 'Quatre.'])
  assert.equal(downloads.length, 1)
  await load(downloads[0]!, 1)
  await load(downloads[1]!, 1)
  await load(downloads[2]!, 1)
  assert.deepEqual(downloads.map(({ text, previous }) => [text, previous]), [['Un.', ''], ['Deux.', 'Un.'], ['Trois.', 'Deux.']])
  await context.play(1.1)
  assert.equal(downloads[3]?.text, 'Quatre.')
  await load(downloads[3]!, 1)
  await context.play(4)
  assert.deepEqual(passages, ['Un.', 'Deux.', 'Trois.', 'Quatre.', null])
})

test('a provider that counts requests says what waits in one go, a question apart', async () => {
  const { context, downloads, voice, passages } = speaker()
  voice.thrifty = true
  voice.say(['Un.'])
  voice.say(['Deux.', 'Trois.'])
  voice.say(['Quatre ?'], true)
  const long = `${'x'.repeat(276)}.`
  voice.say(['Cinq.', long])
  assert.deepEqual(downloads.map(({ text }) => text), ['Un.'], 'the first words never wait for company')
  await load(downloads[0]!, 1)
  assert.equal(downloads[1]!.text, 'Deux. Trois.')
  await load(downloads[1]!, 1)
  assert.equal(downloads.length, 2, 'one ahead and no more: others may still come')
  for (let index = 2; index < 5; index++) {
    await context.play(1.1)
    await load(downloads[index]!, 1)
  }
  await context.play(4)
  assert.deepEqual(passages, ['Un.', 'Deux. Trois.', 'Quatre ?', 'Cinq.', long, null], 'nor more at once than a screen shows')
})

test('a false interruption goes on a little before where it stopped', async () => {
  const { context, downloads, voice } = speaker()
  voice.say(['Une longue phrase.'])
  await load(downloads[0]!, 2)
  await context.play(1)
  voice.hold()
  assert.equal(voice.audible, false)
  await context.play(1)
  const before = context.heard.length
  assert.ok(before > 900 && before < 1_100, 'silent while held')
  voice.release()
  await context.play(0.1)
  const resumed = context.heard[before]!
  assert.ok(resumed > 500 && resumed < 700, String(resumed))
})

test('words heard end what was being said, down to its downloads', async () => {
  const { context, downloads, voice, passages, errors } = speaker()
  voice.say(['Un.', 'Deux.', 'Trois.'])
  await load(downloads[0]!, 2)
  await context.play(0.5)
  voice.hush()
  await context.play(1)
  assert.equal(downloads[1]!.signal.aborted, true)
  assert.equal(passages.at(-1), null)
  assert.equal(voice.busy, false)
  assert.deepEqual(errors, [])
  // A new reply starts afresh, without waiting for what was dropped.
  voice.say(['Autre chose.'])
  assert.deepEqual([downloads[2]!.text, downloads[2]!.previous], ['Autre chose.', ''])
})

test('a download that starts over is heard from its start', async () => {
  const { context, downloads, voice } = speaker()
  voice.say(['Une phrase.'])
  const file = mp3(2)
  downloads[0]!.sink.restart()
  downloads[0]!.sink.push(file.subarray(0, file.length / 2))
  await context.play(0.6)
  const before = context.heard.length
  await load(downloads[0]!, 2)
  await context.play(3)
  assert.deepEqual(context.heard.slice(before), ramp(0, Math.round(Math.round(2 / FRAME_S) * FRAME_S * 1_000)))
})

test('a passage nobody can read does not silence the next one', async () => {
  const { context, downloads, voice, passages, errors } = speaker()
  voice.say(['Un.', 'Deux.'])
  downloads[0]!.fail(new Error('refused'))
  for (let i = 0; i < 4; i++) await tick()
  assert.equal(errors.length, 1)
  await load(downloads[1]!, 1)
  await context.play(2)
  assert.deepEqual(passages, ['Deux.', null])
})

// --- Words as they are said -------------------------------------------------------------

function liveEar() {
  installSockets()
  const events: unknown[][] = []
  const ear = new LiveEar({ language: 'fr' }, {
    onPartial: (...event) => events.push(['partial', ...event]),
    onFinal: (...event) => events.push(['final', ...event]),
    onLost: (turn) => events.push(['lost', turn]),
  })
  const hear = (frames: number) => { for (let i = 0; i < frames; i++) ear.hear(new Float32Array(512).fill(0.5)) }
  return { ear, hear, events }
}

test('what is said before the connection opens is sent once it does', () => {
  const { ear, hear, events } = liveEar()
  const [socket] = FakeSocket.all
  assert.equal(socket!.url, 'wss://sillage.test/api/voice/listen?language=fr')
  const turn = ear.begin()
  hear(4)
  ear.commit(turn)
  assert.equal(socket!.sent.length, 0)
  socket!.accept()
  assert.deepEqual(socket!.told, [{ t: 'turn', turn }, 1536, 512, { t: 'commit', turn }])
  assert.equal(new DataView(socket!.sent[1] as ArrayBuffer).getInt16(0, true), 16_383)
  socket!.say({ t: 'partial', turn, text: 'Je vou', finished: 0.1 })
  socket!.say({ t: 'final', turn, text: 'Je voudrais.' })
  socket!.say({ t: 'final', turn, text: 'Deux fois.' })
  assert.deepEqual(events, [['partial', turn, 'Je vou', 0.1], ['final', turn, 'Je voudrais.']])
  ear.close()
})

test('a lone word is believed the second time: live models open on a breath with one of their own', () => {
  const { ear, events } = liveEar()
  const [socket] = FakeSocket.all
  socket!.accept()
  const hears = (...texts: string[]) => {
    const turn = ear.begin()
    for (const text of texts) socket!.say({ t: 'partial', turn, text, finished: 0 })
    return events.splice(0).map(([, , text]) => text)
  }
  assert.deepEqual(hears('Oui.'), [])
  assert.deepEqual(hears('Oui.', ''), [''], 'taken back')
  assert.deepEqual(hears('Oui', 'Oui,', 'Oui, vas-y'), ['Oui,', 'Oui, vas-y'])
  assert.deepEqual(hears('On peut'), ['On peut'])
  ear.close()
})

test('noise is dropped without an answer', () => {
  const { ear, hear, events } = liveEar()
  const [socket] = FakeSocket.all
  socket!.accept()
  const turn = ear.begin()
  hear(2)
  ear.drop(turn)
  ear.close()
  assert.deepEqual(socket!.told, [{ t: 'turn', turn }, { t: 'drop', turn }])
  assert.deepEqual(events, [])
})

test('a broken connection gives its turns up, and the next one gets another', () => {
  const { ear, hear, events } = liveEar()
  FakeSocket.all[0]!.accept()
  const first = ear.begin()
  hear(3)
  ear.commit(first)
  const second = ear.begin()
  FakeSocket.all[0]!.drop()
  assert.deepEqual(events, [['lost', first], ['lost', second]])
  const third = ear.begin()
  FakeSocket.all[1]!.accept()
  assert.deepEqual(FakeSocket.all[1]!.told, [{ t: 'turn', turn: third }])
  ear.close()
})

test('last words that never come are given up, sooner when nothing was heard from the server', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const silent = liveEar()
  FakeSocket.all[0]!.accept()
  silent.ear.commit(silent.ear.begin())
  t.mock.timers.tick(1_600)
  assert.deepEqual(silent.events, [['lost', 1]])

  const slow = liveEar()
  const [socket] = FakeSocket.all
  socket!.accept()
  slow.ear.begin()
  socket!.say({ t: 'partial', turn: 1, text: 'Alors on', finished: 0 })
  socket!.bufferedAmount = 90_000
  slow.ear.commit(1)
  // Still going out: worth waiting for.
  socket!.bufferedAmount = 30_000
  t.mock.timers.tick(4_100)
  assert.equal(slow.events.length, 1)
  t.mock.timers.tick(4_100)
  assert.deepEqual(slow.events.at(-1), ['lost', 1])
})
