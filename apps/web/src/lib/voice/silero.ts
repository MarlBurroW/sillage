/**
 * Voice activity detection: Silero VAD v6.3 (github.com/snakers4/silero-vad), 16 kHz branch, run in
 * plain TypeScript. Its MIT notice ships as `public/licenses/silero-vad.txt`. The usual route, ONNX
 * Runtime, is 12 MB of WebAssembly for a network of 310,000 weights; this one needs its weights and
 * about 1 ms per 32 ms of sound.
 * `test/voice-silero.test.ts` holds it to the reference implementation's output.
 */

/** Samples per decision: 32 ms at 16 kHz. */
export const VAD_FRAME = 512
export const VAD_RATE = 16_000

/** The model sees the end of the previous frame before each new one. */
const CONTEXT = 64
const WINDOW = 256
const HOP = 128
const BINS = 129
const PADDED = CONTEXT + VAD_FRAME + 64
const FRAMES = (PADDED - WINDOW) / HOP + 1
const HIDDEN = 128

/** Weights as the safetensors file orders them; shapes are part of the model. */
const LAYOUT = [
  ['conv1.bias', 128],
  ['conv1.weight', 128 * 129 * 3],
  ['conv2.bias', 64],
  ['conv2.weight', 64 * 128 * 3],
  ['conv3.bias', 64],
  ['conv3.weight', 64 * 64 * 3],
  ['conv4.bias', 128],
  ['conv4.weight', 128 * 64 * 3],
  ['final_conv.bias', 1],
  ['final_conv.weight', 128],
  ['lstm_cell.bias_hh', 512],
  ['lstm_cell.bias_ih', 512],
  ['lstm_cell.weight_hh', 512 * 128],
  ['lstm_cell.weight_ih', 512 * 128],
  ['stft_conv.weight', 258 * 256],
] as const

type WeightName = (typeof LAYOUT)[number][0]
export type SileroWeights = Record<WeightName, Float32Array>

/** Reads the weight file: the safetensors payload without its header, little-endian float32. */
export function readSileroWeights(buffer: ArrayBuffer): SileroWeights {
  const total = LAYOUT.reduce((sum, [, size]) => sum + size, 0)
  if (buffer.byteLength !== total * 4) throw new Error(`Unexpected voice model size: ${buffer.byteLength} bytes.`)
  const weights = {} as SileroWeights
  let offset = 0
  for (const [name, size] of LAYOUT) {
    weights[name] = new Float32Array(buffer, offset, size)
    offset += size * 4
  }
  return weights
}

/** 1-D convolution, kernel 3, padding 1, then ReLU. Signals are laid out channel by channel. */
function convolve(
  input: Float32Array, channels: number, length: number,
  weight: Float32Array, bias: Float32Array, stride: number, output: Float32Array,
): number {
  const outputLength = Math.floor((length - 1) / stride) + 1
  for (let out = 0; out < bias.length; out++) {
    for (let step = 0; step < outputLength; step++) {
      let sum = bias[out]!
      const center = step * stride
      for (let tap = 0; tap < 3; tap++) {
        const at = center + tap - 1
        if (at < 0 || at >= length) continue
        let kernel = out * channels * 3 + tap
        let sample = at
        for (let channel = 0; channel < channels; channel++) {
          sum += weight[kernel]! * input[sample]!
          kernel += 3
          sample += length
        }
      }
      output[out * outputLength + step] = sum > 0 ? sum : 0
    }
  }
  return outputLength
}

const sigmoid = (value: number) => 1 / (1 + Math.exp(-value))

/** One microphone's detector. It remembers what it heard: use one per stream, `reset` between streams. */
export class SileroVad {
  private readonly context = new Float32Array(CONTEXT)
  private readonly padded = new Float32Array(PADDED)
  private readonly spectrum = new Float32Array(BINS * FRAMES)
  private readonly first = new Float32Array(128 * FRAMES)
  private readonly second = new Float32Array(64 * FRAMES)
  private readonly third = new Float32Array(64 * FRAMES)
  private readonly features = new Float32Array(128 * FRAMES)
  private readonly hidden = new Float32Array(HIDDEN)
  private readonly cell = new Float32Array(HIDDEN)
  private readonly gates = new Float32Array(HIDDEN * 4)

  constructor(private readonly weights: SileroWeights) {}

  reset(): void {
    this.context.fill(0)
    this.hidden.fill(0)
    this.cell.fill(0)
  }

  /** Probability that `frame` (512 samples at 16 kHz, -1 to 1) holds speech. */
  process(frame: Float32Array): number {
    const { weights, padded, spectrum, hidden, cell, gates } = this
    padded.set(this.context, 0)
    padded.set(frame, CONTEXT)
    this.context.set(frame.subarray(VAD_FRAME - CONTEXT))
    // Reflection padding on the right only, as the model was trained.
    const end = CONTEXT + VAD_FRAME
    for (let i = 0; i < PADDED - end; i++) padded[end + i] = padded[end - 2 - i]!

    const basis = weights['stft_conv.weight']
    for (let step = 0; step < FRAMES; step++) {
      const start = step * HOP
      for (let bin = 0; bin < BINS; bin++) {
        let real = 0
        let imaginary = 0
        const realAt = bin * WINDOW
        const imaginaryAt = (bin + BINS) * WINDOW
        for (let i = 0; i < WINDOW; i++) {
          const sample = padded[start + i]!
          real += basis[realAt + i]! * sample
          imaginary += basis[imaginaryAt + i]! * sample
        }
        spectrum[bin * FRAMES + step] = Math.sqrt(real * real + imaginary * imaginary)
      }
    }

    let length = convolve(spectrum, BINS, FRAMES, weights['conv1.weight'], weights['conv1.bias'], 1, this.first)
    length = convolve(this.first, 128, length, weights['conv2.weight'], weights['conv2.bias'], 2, this.second)
    length = convolve(this.second, 64, length, weights['conv3.weight'], weights['conv3.bias'], 2, this.third)
    length = convolve(this.third, 64, length, weights['conv4.weight'], weights['conv4.bias'], 1, this.features)

    // One LSTM step over the single remaining time step.
    const inputWeight = weights['lstm_cell.weight_ih']
    const hiddenWeight = weights['lstm_cell.weight_hh']
    const inputBias = weights['lstm_cell.bias_ih']
    const hiddenBias = weights['lstm_cell.bias_hh']
    for (let gate = 0; gate < gates.length; gate++) {
      let sum = inputBias[gate]! + hiddenBias[gate]!
      const row = gate * HIDDEN
      for (let i = 0; i < HIDDEN; i++) sum += inputWeight[row + i]! * this.features[i * length]! + hiddenWeight[row + i]! * hidden[i]!
      gates[gate] = sum
    }
    const last = weights['final_conv.weight']
    let score = weights['final_conv.bias'][0]!
    for (let i = 0; i < HIDDEN; i++) {
      const keep = sigmoid(gates[HIDDEN + i]!) * cell[i]! + sigmoid(gates[i]!) * Math.tanh(gates[HIDDEN * 2 + i]!)
      cell[i] = keep
      const shown = sigmoid(gates[HIDDEN * 3 + i]!) * Math.tanh(keep)
      hidden[i] = shown
      if (shown > 0) score += last[i]! * shown
    }
    return sigmoid(score)
  }
}
