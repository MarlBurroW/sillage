import { Downsampler } from './audio-math'
import { readSileroWeights, VAD_FRAME, type SileroWeights } from './silero'
import modelUrl from './silero-vad.bin?url'

/**
 * Posts the microphone's samples to the page. From a blob rather than a file: it is a few lines,
 * and a worklet module of its own would need its own build entry.
 */
const WORKLET = `registerProcessor('sillage-microphone', class extends AudioWorkletProcessor {
  constructor() { super(); this.block = new Float32Array(1024); this.filled = 0 }
  process([input]) {
    const channel = input && input[0]
    if (!channel) return true
    this.block.set(channel, this.filled)
    this.filled += channel.length
    if (this.filled === this.block.length) {
      this.port.postMessage(this.block, [this.block.buffer])
      this.block = new Float32Array(1024)
      this.filled = 0
    }
    return true
  }
})`

let weights: Promise<SileroWeights> | null = null

/** The detector's weights, fetched once per page; a failed download is tried again next time. */
export function loadWeights(): Promise<SileroWeights> {
  weights ??= fetch(modelUrl)
    .then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return readSileroWeights(await response.arrayBuffer())
    })
    .catch((err: unknown) => {
      weights = null
      throw err
    })
  return weights
}

export interface Microphone {
  stop(): void
}

/**
 * Opens the microphone for a whole conversation and hands over 32 ms frames at 16 kHz. The
 * browser's echo cancellation is what lets the person speak over the agent on a loudspeaker.
 */
export async function openMicrophone(
  context: AudioContext,
  onFrame: (frame: Float32Array) => void,
  onLost: () => void,
): Promise<Microphone> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  })
  try {
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }))
    await context.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url))
  } catch (err) {
    stream.getTracks().forEach((track) => track.stop())
    throw err
  }

  const source = context.createMediaStreamSource(stream)
  const node = new AudioWorkletNode(context, 'sillage-microphone')
  const down = new Downsampler(context.sampleRate)
  let pending = new Float32Array(0)
  node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
    const fresh = down.push(data)
    const joined = new Float32Array(pending.length + fresh.length)
    joined.set(pending)
    joined.set(fresh, pending.length)
    let at = 0
    for (; at + VAD_FRAME <= joined.length; at += VAD_FRAME) onFrame(joined.slice(at, at + VAD_FRAME))
    pending = joined.slice(at)
  }
  // Nodes leading nowhere are not run; this one outputs silence.
  source.connect(node).connect(context.destination)

  let stopped = false
  // A headset going away ends the track: the caller opens whichever microphone remains.
  for (const track of stream.getTracks()) track.addEventListener('ended', () => { if (!stopped) onLost() })

  return {
    stop() {
      stopped = true
      node.port.onmessage = null
      source.disconnect()
      node.disconnect()
      stream.getTracks().forEach((track) => track.stop())
    },
  }
}
