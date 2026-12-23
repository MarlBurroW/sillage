/**
 * Parakeet at work, in a process of its own: decoding would block the server's event loop, a crash
 * of native code would take it down, and only leaving gives back the gigabyte the model holds.
 * Started by `engine.ts` with the installation folder; answers one piece of sound at a time.
 */
import { createRequire } from 'node:module'
import { join } from 'node:path'

const [root, threads] = process.argv.slice(2)
process.on('disconnect', () => process.exit(0))

const { OfflineRecognizer } = createRequire(join(root, 'recognizer.js'))('sherpa-onnx-node')
const model = (name) => join(root, 'model', name)
const recognizer = new OfflineRecognizer({
  featConfig: { sampleRate: 16_000, featureDim: 80 },
  modelConfig: {
    transducer: { encoder: model('encoder.int8.onnx'), decoder: model('decoder.int8.onnx'), joiner: model('joiner.int8.onnx') },
    tokens: model('tokens.txt'),
    numThreads: Number(threads),
    provider: 'cpu',
    modelType: 'nemo_transducer',
  },
})

process.on('message', ({ id, samples, rate }) => {
  try {
    const stream = recognizer.createStream()
    stream.acceptWaveform({ sampleRate: rate, samples })
    recognizer.decode(stream)
    process.send({ id, text: recognizer.getResult(stream).text })
  } catch (err) {
    process.send({ id, error: err instanceof Error ? err.message : String(err) })
  }
})
