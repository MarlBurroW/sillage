import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { ParakeetEngine } from '../src/voice/parakeet/engine.js'
import { parakeetDownloads, type Download } from '../src/voice/parakeet/release.js'
import { ParakeetService, type ParakeetOptions } from '../src/voice/parakeet/service.js'
import { pieces, readWav } from '../src/voice/parakeet/sound.js'
import { wavHeader } from '../src/voice/wav.js'

const RECOGNIZER = fileURLToPath(new URL('./fixtures/fake-recognizer.mjs', import.meta.url))

/** One file of an npm archive. */
function tarball(name: string, content: string): Buffer {
  const header = Buffer.alloc(512)
  header.write(name, 0)
  header.write(content.length.toString(8).padStart(11, '0'), 124)
  header.write('0', 156)
  const body = Buffer.alloc(Math.ceil(content.length / 512) * 512)
  body.write(content)
  return gzipSync(Buffer.concat([header, body, Buffer.alloc(1024)]))
}

/** The files to download on this machine, and what was asked for them. */
async function machine(t: TestContext, options: ParakeetOptions = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-parakeet-'))
  const files: Record<string, Buffer> = { model: Buffer.alloc(200_000, 'model'), engine: tarball('package/lib/engine.js', 'the engine') }
  const asked: string[] = []
  /** Answers up to so many bytes, then drops the line. */
  const line = { cutAt: Infinity, holds: false }
  const server = createServer((request, response) => {
    const file = files[request.url!.slice(1)]!
    const from = Number(/bytes=(\d+)-/.exec(request.headers.range ?? '')?.[1] ?? 0)
    asked.push(`${request.url} ${from}`)
    response.writeHead(from ? 206 : 200, { 'content-length': file.length - from })
    if (line.holds) return void response.write(file.subarray(from, from + 1_000))
    if (file.length - from <= line.cutAt) return void response.end(file.subarray(from))
    response.write(file.subarray(from, from + line.cutAt), () => response.destroy())
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const downloads = Object.entries(files).map(([name, content]): Download => ({
    path: name,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/${name}`,
    bytes: content.length,
    digest: { algorithm: 'sha256', encoding: 'hex', value: createHash('sha256').update(content).digest('hex') },
    ...(name === 'engine' ? { archive: true as const } : {}),
  }))
  const service = new ParakeetService(dir, { downloads, recognizer: RECOGNIZER, memory: 8e9, ...options })
  t.after(async () => {
    await service.close()
    server.closeAllConnections()
    server.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  })
  /** Installs and waits for the end, good or bad. */
  const install = async () => {
    let ready = false
    service.install(() => { ready = true })
    while ((await service.status()).state === 'installing') await delay(5)
    return ready
  }
  return { root: join(dir, 'voice', 'parakeet'), service, install, files, asked, line, downloads }
}

const recording = (seconds: number) => Buffer.concat([wavHeader(16_000, seconds * 32_000), Buffer.alloc(seconds * 32_000)])

test('it is downloaded, tried, then listens; removing it gives everything back', async (t) => {
  const { root, service, install } = await machine(t)
  await assert.rejects(service.transcribe(recording(1)), { code: 'voice_model_missing' })
  assert.equal(await install(), true)
  const status = await service.status()
  assert.deepEqual([status.state, status.received === status.total, status.error], ['ready', true, null])
  assert.equal(await readFile(join(root, 'engine/lib/engine.js'), 'utf8'), 'the engine')
  assert.equal(await service.transcribe(recording(2)), '2s')
  await service.remove()
  assert.equal(existsSync(root), false)
  assert.equal((await service.status()).state, 'absent')
})

test('an interrupted download goes on from where it stopped', async (t) => {
  const { root, service, install, asked, line } = await machine(t)
  line.cutAt = 100_000
  assert.equal(await install(), false)
  assert.equal((await service.status()).error?.code, 'voice_model_download')
  const kept = (await readFile(join(root, 'model.part'))).length
  assert.ok(kept > 0)
  line.cutAt = Infinity
  assert.equal(await install(), true)
  assert.deepEqual(asked, ['/model 0', `/model ${kept}`, '/engine 0'])
})

test('a file that is not the expected one is never kept nor run', async (t) => {
  const { root, service, install, files } = await machine(t)
  files.model = Buffer.alloc(200_000, 'other')
  assert.equal(await install(), false)
  assert.match(String((await service.status()).error!.params!.detail), /digest/)
  assert.deepEqual([existsSync(join(root, 'model')), existsSync(join(root, 'model.part'))], [false, false])
})

test('cancelling is no failure, and a second request joins the first', async (t) => {
  const { service, asked, line } = await machine(t)
  line.holds = true
  service.install(() => assert.fail('cancelled'))
  service.install(() => assert.fail('cancelled'))
  while (asked.length === 0) await delay(5)
  await service.cancel()
  const { state, error } = await service.status()
  assert.deepEqual([state, error, asked.length], ['absent', null, 1])
})

test('a machine that cannot run it says so before or after the download, and is not left half set up', async (t) => {
  const nowhere = await machine(t, { downloads: null })
  assert.equal((await nowhere.service.status()).unsupported, 'platform')
  assert.throws(() => nowhere.service.install(() => {}), { code: 'voice_model_unsupported' })
  assert.equal((await (await machine(t, { memory: 1e9 })).service.status()).unsupported, 'memory')

  process.env.FAKE_RECOGNIZER = 'broken'
  t.after(() => { delete process.env.FAKE_RECOGNIZER })
  const old = await machine(t)
  assert.equal(await old.install(), false)
  const { state, error } = await old.service.status()
  assert.deepEqual([state, error?.code], ['absent', 'voice_model_failed'])
  assert.match(String(error!.params!.detail), /GLIBC_2\.38 not found/)
})

test('a recognizer that dies fails what it was hearing, and the next words start another', async (t) => {
  const engine = new ParakeetEngine('', RECOGNIZER, 50)
  t.after(() => engine.stop())
  await assert.rejects(engine.hear(new Float32Array([1]), 16_000), /SIGKILL/)
  assert.equal((await engine.hear(new Float32Array(16_000), 16_000)).trim(), '1s')
  while (engine.running) await delay(10)
  assert.equal((await engine.hear(new Float32Array(32_000), 16_000)).trim(), '2s', 'after a rest')
})

test('a long dictation is cut where nobody speaks', () => {
  const rate = 1_000
  const samples = new Float32Array(70 * rate).fill(0.5)
  samples.fill(0, 24 * rate, 25 * rate)
  const cut = pieces({ samples, rate })
  assert.equal(cut.reduce((sum, { length }) => sum + length, 0), samples.length)
  assert.ok(cut.every(({ length }) => length <= 30 * rate))
  assert.ok(cut[0]!.length > 24 * rate && cut[0]!.length < 25 * rate)
  assert.deepEqual(pieces({ samples: samples.slice(0, rate), rate }).map(({ length }) => length), [rate])
})

test('only what it can read is heard', () => {
  const stereo = wavHeader(8_000, 8)
  stereo.writeUInt16LE(2, 22)
  const sound = Buffer.alloc(8)
  sound.writeInt16LE(16_384, 0)
  assert.deepEqual(readWav(Buffer.concat([stereo, sound])), { samples: new Float32Array([0.25, 0]), rate: 8_000 })
  for (const file of [Buffer.alloc(0), Buffer.from('ID3 not a wave file'), wavHeader(16_000, 0).subarray(0, 30)]) {
    assert.throws(() => readWav(file), { code: 'audio_format' })
  }
})

test('every platform Sillage ships for has an engine', () => {
  for (const platform of ['linux-x64', 'linux-arm64', 'darwin-arm64', 'win32-x64']) assert.ok(parakeetDownloads(platform), platform)
  assert.equal(parakeetDownloads('freebsd-x64'), null)
})
