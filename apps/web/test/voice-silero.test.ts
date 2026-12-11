import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { readSileroWeights, SileroVad, VAD_FRAME } from '../src/lib/voice/silero.js'

/**
 * Two seconds of a synthetic voice (a buzz through three vowel resonances, in syllables) between
 * hiss: enough like speech for the model, and identical on every machine.
 */
function syntheticVoice(): Float32Array {
  const rate = 16_000
  const samples = new Float32Array(VAD_FRAME * 90)
  let seed = 7
  const noise = () => { seed = (seed * 16_807) % 2_147_483_647; return seed / 1_073_741_823.5 - 1 }
  const formants = [[700, 110], [1_220, 120], [2_600, 160]].map(([hz, width]) => {
    const r = Math.exp((-Math.PI * width!) / rate)
    return { a: 2 * r * Math.cos((2 * Math.PI * hz!) / rate), b: -r * r, y1: 0, y2: 0 }
  })
  let phase = 0
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate
    const voiced = t > 0.5 && t < 2.3 ? Math.max(0, Math.sin(Math.PI * 4 * (t - 0.5))) ** 0.5 : 0
    phase += (120 + 20 * Math.sin(2 * Math.PI * 1.3 * t)) / rate
    const pulse = phase >= 1 ? 1 : 0
    phase %= 1
    let sound = 0
    for (const f of formants) {
      const y = pulse + f.a * f.y1 + f.b * f.y2
      f.y2 = f.y1
      f.y1 = y
      sound += y
    }
    samples[i] = sound * 0.06 * voiced + noise() * 0.002
  }
  return samples
}

/** Output of the reference model (`silero_vad_16k_op15.onnx` v6.3, ONNX Runtime) on that signal, every third frame. */
const REFERENCE = [
  0.0932, 0.0218, 0.0112, 0.0093, 0.0077, 0.2826, 0.9286, 0.8765, 0.2665, 0.0505,
  0.0039, 0.5941, 0.5082, 0.3563, 0.0405, 0.0061, 0.2182, 0.2171, 0.1924, 0.0641,
  0.0125, 0.1687, 0.3003, 0.2420, 0.0644, 0.0108, 0.0064, 0.0038, 0.0033, 0.0029,
]

test('the TypeScript detector agrees with the reference implementation', () => {
  const file = readFileSync(new URL('../src/lib/voice/silero-vad.bin', import.meta.url))
  const weights = readSileroWeights(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength))
  const samples = syntheticVoice()
  const hear = (vad: SileroVad) =>
    Array.from({ length: samples.length / VAD_FRAME }, (_, i) => vad.process(samples.subarray(i * VAD_FRAME, (i + 1) * VAD_FRAME)))
  const vad = new SileroVad(weights)
  const heard = hear(vad)
  for (const [index, expected] of REFERENCE.entries()) {
    assert.ok(Math.abs(heard[index * 3]! - expected) < 5e-4, `frame ${index * 3}: ${heard[index * 3]} instead of ${expected}`)
  }
  assert.ok(Math.max(...heard) > 0.8 && heard[5]! < 0.2, 'the signal exercises both answers')
  vad.reset()
  assert.deepEqual(hear(vad), heard, 'a reset detector remembers nothing')
})

test('a truncated model file is refused', () => {
  assert.throws(() => readSileroWeights(new ArrayBuffer(1_000)), /Unexpected voice model size/)
})
