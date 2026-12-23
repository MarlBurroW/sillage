/**
 * What Sillage downloads to listen on its own machine: NVIDIA's Parakeet TDT 0.6B v3 (CC BY 4.0, 25
 * European languages) and sherpa-onnx (Apache 2.0), which runs it on a plain processor. Pinned, and
 * checked against these digests: it is code and data Sillage runs unasked.
 */
export interface Download {
  /** Where it goes, from the installation folder. An archive is a folder. */
  path: string
  url: string
  bytes: number
  digest: { algorithm: 'sha256' | 'sha512'; encoding: 'hex' | 'base64'; value: string }
  /** An npm package, unpacked where the engine's own `require` finds it. */
  archive?: true
}

const ENGINE = '2.0.4'
const MODEL = 'https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/47ae16ffe8296c615b38407145d645adf5f9e8c0'

const model = (name: string, bytes: number, value: string): Download => ({
  path: `model/${name}`, url: `${MODEL}/${name}`, bytes, digest: { algorithm: 'sha256', encoding: 'hex', value },
})
const engine = (name: string, bytes: number, value: string): Download => ({
  path: `node_modules/${name}`,
  url: `https://registry.npmjs.org/${name}/-/${name}-${ENGINE}.tgz`,
  bytes,
  digest: { algorithm: 'sha512', encoding: 'base64', value },
  archive: true,
})

/** Prebuilt engines, by `process.platform` and `process.arch`. */
const ENGINES: Record<string, Download> = {
  'linux-x64': engine('sherpa-onnx-linux-x64', 11_957_555, 'jN2ZD8zg7WNLJtE9+qBytyQ6okyppEEfnjOZYE2dRQL1fLlfCwpA94y2W1RoF99dI6KxYHanvWILIqs0jsRSBQ=='),
  'linux-arm64': engine('sherpa-onnx-linux-arm64', 14_753_238, 'iou2bxfwlEhQ+mx5D44dBL3RtpkZGdPmpFUrNEy2wORZRVJHZKSI4o+GyafWw/IkCpRF9eCGGZtFM0K1Nx6eMA=='),
  'darwin-arm64': engine('sherpa-onnx-darwin-arm64', 10_822_267, 's4NckU2HXB+cdWVELMnSGcTEzPUXB4lHGipESIuCWnUdsLWE68YmGuxczykgaWqci5uHFp2Szd19YRcjsSAv4Q=='),
  'darwin-x64': engine('sherpa-onnx-darwin-x64', 12_045_255, '5xy7EAeHETMxumpvH9XVNCu6ObK9SuSdqgYUoU73Ov3POAh7VM0axUGjPrfenRrdfkoomcs2jaTg48NvHama1Q=='),
  'win32-x64': engine('sherpa-onnx-win-x64', 9_321_134, 'Lf1A2KpglbuiGpGDZYmZmsCmo52VzpKJD/3UU2ZGbva1vx2SdrOy6regSTJEJ5+qLS+eyJTYZ6O78gwWNFPR3g=='),
  'win32-arm64': engine('sherpa-onnx-win-arm64', 8_901_508, 'kYLuNMj2Gl+smZhqwrxeVa1t+TyM4Q/flcQ05aAWgt9xZp82augzRZCOozrROZ+Ez/z4teI1d92KmNp5tB/lww=='),
}

/** Everything a machine needs, the longest last; null where no engine is built for it. */
export function parakeetDownloads(platform: string): Download[] | null {
  const own = ENGINES[platform]
  return own ? [
    own,
    engine('sherpa-onnx-node', 15_399, 'VAwp1vsgjFH7k9OyLiAldKujzEGW7fUqXxBLgYfxIA4nQoJL5sHbpuMA+xfT0bo6XIIlOMPQUMTHaVR96++BhA=='),
    model('tokens.txt', 93_939, 'd58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d'),
    model('joiner.int8.onnx', 6_355_277, 'cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98'),
    model('decoder.int8.onnx', 11_845_274, '0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5'),
    model('encoder.int8.onnx', 653_312_901, '269c3819b33395c9a85b68afa6378d76cb52ccb2f38cb9e657285c23e0a1ebe8'),
  ] : null
}
