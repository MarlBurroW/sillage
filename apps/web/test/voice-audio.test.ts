import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Downsampler, encodeWav, Stretcher } from '../src/lib/voice/audio-math.js'
import { Endpointer } from '../src/lib/voice/endpointer.js'

const ms = (duration: number) => Math.round(duration / 32)

function listen(pause = 1500) {
  const events: string[] = []
  const pieces: number[] = []
  /** Every frame passed on live, by its number. */
  const sounds: number[] = []
  const ear = new Endpointer({
    onSpeech: (first) => events.push(first ? 'speech' : 'more'),
    onSound: (frame) => sounds.push(frame[0]!),
    onNoise: () => events.push('noise'),
    onPiece: (samples) => { events.push('piece'); pieces.push(Math.round(samples.length / 16)) },
    onTurnEnd: () => events.push('end'),
  })
  ear.pause = pause
  let count = 0
  const hear = (duration: number, probability: number) => { for (let i = 0; i < ms(duration); i++) ear.push(new Float32Array(512).fill(++count), probability) }
  return { ear, hear, events, pieces, sounds }
}

test('a sentence is sent for transcription before the pause ends the turn', () => {
  const { hear, events, pieces } = listen()
  hear(1000, 0)
  hear(2000, 0.9)
  hear(800, 0.05)
  assert.deepEqual(events, ['speech', 'piece'])
  hear(800, 0.05)
  assert.deepEqual(events, ['speech', 'piece', 'end'])
  // Lead before the detection and a short trail after it, not the whole silence.
  assert.ok(pieces[0]! > 2300 && pieces[0]! < 2800, String(pieces))
  hear(5000, 0.05)
  assert.equal(events.length, 3, 'silence ends a turn once')
})

test('thinking aloud keeps the turn open', () => {
  const { hear, events } = listen()
  hear(1500, 0.9)
  hear(1200, 0.05)
  hear(1500, 0.9)
  hear(1700, 0.05)
  assert.deepEqual(events, ['speech', 'piece', 'more', 'piece', 'end'])
})

test('a turn is passed on whole as it is heard, from before its first word to its end', () => {
  const { ear, hear, sounds } = listen()
  hear(1000, 0)
  assert.equal(sounds.length, 0, 'nothing leaves before someone speaks')
  hear(1500, 0.9)
  hear(1000, 0.05)
  hear(1000, 0.9)
  ear.pause = 500
  hear(2000, 0.05)
  const first = sounds[0]!
  assert.ok(first > ms(500) && first < ms(1000), 'the lead holds the first syllable')
  assert.deepEqual(sounds, sounds.map((_, index) => first + index), 'each frame once, in order')
  assert.ok(sounds.at(-1)! < ms(5200), 'and nothing once the turn is over')
})

test('a short pause ends the turn with its piece, a shorter one found meanwhile at once', () => {
  const quick = listen(500)
  quick.hear(1000, 0.9)
  quick.hear(450, 0.05)
  assert.deepEqual(quick.events, ['speech'])
  quick.hear(100, 0.05)
  assert.deepEqual(quick.events, ['speech', 'piece', 'end'])

  const { ear, hear, events } = listen(2200)
  hear(1000, 0.9)
  hear(1000, 0.05)
  assert.deepEqual(events, ['speech', 'piece'])
  ear.pause = 550
  hear(40, 0.05)
  assert.deepEqual(events, ['speech', 'piece', 'end'])
})

test('a click is noise, and ends nothing', () => {
  const { hear, events } = listen()
  hear(130, 0.9)
  hear(3000, 0.02)
  assert.deepEqual(events, ['speech', 'noise'])
  hear(1000, 0.9)
  assert.equal(events.at(-1), 'speech', 'what follows opens a turn of its own')
})

test('a knock during a turn belongs to it', () => {
  const { hear, events } = listen()
  hear(1000, 0.9)
  hear(1000, 0.05)
  hear(130, 0.9)
  hear(2500, 0.02)
  assert.deepEqual(events, ['speech', 'piece', 'more', 'noise', 'end'])
})

test('the agent speaking takes a surer voice to interrupt', () => {
  const { ear, hear, events } = listen()
  ear.guarded = true
  hear(500, 0.7)
  hear(160, 0.95)
  hear(500, 0.1)
  assert.deepEqual(events, [])
  hear(300, 0.95)
  assert.deepEqual(events, ['speech'])
})

test('asking for the answer now skips the pause', () => {
  const { ear, hear, events } = listen()
  hear(1000, 0.9)
  ear.finish()
  assert.deepEqual(events, ['speech', 'piece', 'end'])
  ear.finish()
  assert.equal(events.length, 3)
})

test('an endless sentence is cut without losing the turn', () => {
  const { hear, events, pieces } = listen()
  hear(60_000, 0.9)
  hear(2000, 0.05)
  assert.deepEqual(events, ['speech', 'piece', 'piece', 'end'])
  assert.ok(pieces[0]! + pieces[1]! > 59_000)
})

const tone = (hz: number, rate: number, seconds: number) =>
  Float32Array.from({ length: rate * seconds }, (_, i) => Math.sin((2 * Math.PI * hz * i) / rate))
const rms = (samples: Float32Array) => Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length)
/** Zero crossings per second, halved: the pitch of a tone. */
const pitch = (samples: Float32Array, rate: number) => {
  let crossings = 0
  for (let i = 1; i < samples.length; i++) if (samples[i - 1]! < 0 !== samples[i]! < 0) crossings++
  return (crossings / 2) * (rate / samples.length)
}

test('resampling keeps speech and drops what 16 kHz cannot carry', () => {
  for (const rate of [48_000, 44_100, 24_000]) {
    const down = new Downsampler(rate)
    const input = tone(440, rate, 1)
    // In the worklet's small blocks, as the microphone delivers.
    const parts: number[] = []
    for (let at = 0; at < input.length; at += 1024) parts.push(...down.push(input.subarray(at, at + 1024)))
    assert.ok(Math.abs(parts.length - 16_000) < 20, `${rate}: ${parts.length}`)
    const output = Float32Array.from(parts).subarray(400)
    assert.ok(Math.abs(pitch(output, 16_000) - 440) < 3)
    assert.ok(Math.abs(rms(output) - Math.SQRT1_2) < 0.02)
  }
  const above = new Downsampler(48_000).push(tone(12_000, 48_000, 1)).subarray(400)
  assert.ok(rms(above) < 0.02, 'a tone above the limit would come back as a false one')
})

test('speed changes the duration, not the pitch', () => {
  const input = tone(220, 24_000, 2)
  for (const speed of [0.8, 1, 1.25, 1.6]) {
    // Whole, then in uneven pieces as it downloads: the same sound either way.
    const whole = stretch(input, speed, [input.length])
    const pieces = stretch(input, speed, [100, 5_000, 333, 20_000])
    assert.deepEqual(pieces, whole, `${speed}: cut differently`)
    assert.ok(Math.abs(whole.length / 24_000 - 2 / speed) < 0.06, `${speed}: ${whole.length / 24_000}`)
    const heard = Float32Array.from(whole.slice(0, -2_400))
    assert.ok(Math.abs(pitch(heard, 24_000) - 220) < 6, `${speed}: ${pitch(heard, 24_000)}`)
    assert.ok(Math.abs(rms(heard) - Math.SQRT1_2) < 0.03, `${speed}: ${rms(heard)}`)
  }
})

function stretch(input: Float32Array, speed: number, sizes: number[]): number[] {
  const stretcher = new Stretcher(24_000, speed)
  const output: number[] = []
  let at = 0
  for (let turn = 0; at < input.length; turn++) {
    const size = sizes[turn % sizes.length]!
    output.push(...stretcher.push(input.subarray(at, at + size)))
    at += size
  }
  output.push(...stretcher.flush())
  return output
}

test('the WAV header matches its samples', async () => {
  const view = new DataView(await encodeWav(new Float32Array([0, 1, -1])).arrayBuffer())
  assert.equal(view.byteLength, 50)
  assert.equal(view.getUint32(24, true), 16_000)
  assert.equal(view.getUint32(40, true), 6)
  assert.equal(view.getInt16(46, true), 32_767)
})
