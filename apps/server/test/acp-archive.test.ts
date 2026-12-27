import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { gzipSync } from 'node:zlib'
import { Zip, ZipDeflate, ZipPassThrough, zipSync, type Zippable } from 'fflate'
import { ARCHIVE_LIMITS, insidePath, realInside, runnerOf, unpack } from '../src/acp-agents/archive.js'
import { tar, type TarEntry } from './tar-support.js'

const bzip2 = (data: Buffer) => execFileSync('bzip2', ['-c'], { input: data, maxBuffer: 1024 ** 3 })
const ELF = Buffer.from('7f454c4602010100', 'hex')

const zip = (files: Zippable) => Buffer.from(zipSync(files))

async function workshop(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-acp-archive-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  let count = 0
  /** Opens `archive` in a new folder, beside which nothing else may appear. */
  const open = async (archive: Buffer, command = 'agent', limits = ARCHIVE_LIMITS, signal = new AbortController().signal) => {
    const room = join(dir, String(++count))
    const folder = join(room, 'in')
    await mkdir(folder, { recursive: true })
    await writeFile(join(room, 'download'), archive)
    const outcome = await unpack(join(room, 'download'), folder, command, signal, limits).then((path) => ({ path, refused: null }), (err: Error & { code?: string; params?: { reason: string } }) => ({ path: '', refused: err }))
    assert.deepEqual((await readdir(room)).filter((name) => name !== 'download'), ['in'], 'something was written outside')
    return { ...outcome, folder }
  }
  return { dir, open }
}

test('a format is read from the first bytes, and the command it names can run', async (t) => {
  const { open } = await workshop(t)
  const files = tar({ name: './bin/', type: 'folder', mode: 0o500 }, { name: './bin/agent', body: 'tar', mode: 0o644 }, { name: 'bin/link', link: 'agent' }, { name: 'readme', mode: 0o6644 })
  const cases: [string, Buffer, string][] = [
    ['tar', gzipSync(files), './bin/agent'], ['tar', bzip2(files), 'bin\\agent'], ['tar', gzipSync(files), '.\\bin/agent'], ['tar', gzipSync(files), 'bin/link'],
    // What `tar -b` pads after the end is more than a pipe holds: nobody would read it, and bzip2 would not end well.
    ['tar', bzip2(Buffer.concat([files, Buffer.alloc(1024 ** 2)])), 'bin/agent'],
    // As Windows packs it: its separators, and no permission.
    ['zip', zip({ 'bin\\agent': [Buffer.from('zip'), { os: 3, attrs: 0o644 << 16 }], 'bin/empty/': new Uint8Array() }), './bin\\agent'],
    ['zip', zip({ 'bin/agent': [Buffer.from('zip'), { level: 0 }] }), 'bin/agent'],
    [ELF.toString(), ELF, './bin/agent'], ['#!/bin/sh\n', Buffer.from('#!/bin/sh\n'), 'agent.sh'],
  ]
  for (const [content, archive, command] of cases) {
    const { path, refused, folder } = await open(archive, command)
    assert.equal(refused, null, command)
    assert.equal(path, command.replaceAll('\\', '/').replace('./', ''))
    assert.equal(readFileSync(join(folder, path), 'utf8'), content)
    assert.equal(statSync(join(folder, path)).mode & 0o777, 0o755, command)
    // Neither the owner's nor the group's rights go with it, and it can be deleted.
    if (existsSync(join(folder, 'readme'))) assert.equal(statSync(join(folder, 'readme')).mode & 0o7000, 0)
    await rm(folder, { recursive: true })
  }
})

/** A zip written as it is made, by a program that knows the size of a file only once it is written: after it, and in the index. */
async function streamed(files: Record<string, Buffer>, level: 0 | 6): Promise<Buffer> {
  const chunks: Uint8Array[] = []
  const archive = new Zip((error, chunk) => {
    if (error) throw error
    chunks.push(chunk)
  })
  for (const [name, body] of Object.entries(files)) {
    const entry = level === 0 ? new ZipPassThrough(name) : new ZipDeflate(name, { level })
    archive.add(entry)
    entry.push(body, true)
  }
  archive.end()
  return Buffer.concat(chunks)
}

test('a file that is itself a zip comes out whole, in a zip that was streamed too', async (t) => {
  const { open } = await workshop(t)
  // As a program that carries its extensions: read as it comes, the first of its files would end the one that holds it.
  const inner = zip({ 'one.txt': [Buffer.from('one'), { level: 0 }], 'two.txt': [Buffer.from('two'), { level: 0 }] })
  for (const level of [0, 6] as const) {
    const { refused, folder } = await open(await streamed({ 'extension.vsix': inner, agent: Buffer.from('#!/bin/sh\n') }, level))
    assert.equal(refused, null)
    assert.deepEqual(readFileSync(join(folder, 'extension.vsix')), inner)
    assert.deepEqual(readdirSync(folder).sort(), ['agent', 'extension.vsix'])
  }
})

test('an archive that would leave its folder, or is not one, is refused', async (t) => {
  const { dir, open } = await workshop(t)
  const agent = { name: 'agent', body: 'x' }
  const outside = join(dir, 'outside')
  const both = (reason: RegExp, ...entries: TarEntry[]) => [gzipSync(tar(agent, ...entries)), bzip2(tar(agent, ...entries))].map((archive) => [reason, archive] as const)
  const packed = (reason: RegExp, name: string) => [reason, zip({ agent: Buffer.from('x'), [name]: Buffer.from('y') })] as const
  const stored = zip({ agent: [Buffer.alloc(9_000), { level: 0 }] })
  /** A zip whose index says `value` at this place of its only entry, or from the end. */
  const relisted = (at: number, value: number) => {
    const archive = zip({ agent: Buffer.from('agent '.repeat(20)) })
    const place = at < 0 ? archive.length + at : archive.indexOf('504b0102', 'hex') + at
    if (at === 10) archive.writeUInt16LE(value, place)
    else archive.writeUInt32LE(value, place)
    return archive
  }
  const refusals: (readonly [RegExp, Buffer, string?])[] = [
    ...both(/contains '\.\.'/, { name: '../out', body: 'x' }),
    ...both(/contains '\.\.'/, { name: 'a/../../out', body: 'x' }),
    ...both(/absolute path/, { name: outside, body: 'x' }),
    ...both(/absolute linkpath/, { name: 'out', link: outside }),
    ...both(/linkpath escapes/, { name: 'out', link: '../../outside' }),
    ...both(/linkpath/, { name: 'out', link: '../outside', type: 'hard link' }),
    ...both(/absolute linkpath/, { name: 'out', link: '/etc/passwd', type: 'hard link' }),
    // Inside, but the second is written where the first one leads.
    ...both(/symbolic link/, { name: 'sub/', type: 'folder' }, { name: 'way', link: 'sub' }, { name: 'way/file', body: 'x' }),
    ...both(/unsupported/, { name: 'null', type: 'device' }),
    ...both(/unsupported/, { name: 'pipe', type: 'fifo' }),
    packed(/leaves its folder: \.\.\/out/, '../out'), packed(/leaves its folder/, 'a/../../out'), packed(/leaves its folder/, 'a\\..\\..\\out'),
    packed(/leaves its folder/, outside), packed(/leaves its folder/, '\\out'), packed(/leaves its folder/, 'C:\\out'), packed(/leaves its folder/, 'C:out'), packed(/leaves its folder/, '.. /out'),
    // Cut short.
    [/cannot be opened|damaged/, gzipSync(tar(agent)).subarray(0, -20)],
    [/cannot be opened|damaged/, bzip2(tar(agent)).subarray(0, -10)],
    [/damaged/, zip({ agent: Buffer.alloc(9_000, 'xyz') }).subarray(0, 40)], [/damaged/, zip({ agent: [Buffer.alloc(9_000), { level: 0 }] }).subarray(0, 2_000)],
    // Its end is there, what comes before is not, or not whole.
    [/damaged/, Buffer.concat([stored.subarray(0, 2_000), stored.subarray(9_000)])], [/damaged/, Buffer.concat([stored.subarray(0, 2_000), Buffer.from('x'), stored.subarray(2_001)])],
    [/unexpected end of file/, relisted(20, 5)], [/damaged/, relisted(24, 5)], [/damaged/, relisted(42, 5)], [/does not read: 12/, relisted(10, 12)], [/index weighs more/, relisted(-10, 0x7fffffff)],
    // A tar that says less, or more, than it holds.
    [/cannot be opened/, gzipSync(tar({ ...agent, size: 1024 ** 4 }))],
    [/neither an archive/, Buffer.from('<!doctype html><title>Not found</title>')], [/neither an archive/, Buffer.alloc(0)], [/neither an archive/, tar(agent)],
    [/cannot be opened/, gzipSync(Buffer.from('not a tar'.repeat(200)))],
    // The command itself.
    [/does not hold the command.*: agnt/, gzipSync(tar(agent)), 'agnt'], [/does not hold the command/, gzipSync(tar(agent, { name: 'sub/', type: 'folder' })), 'sub'],
    ...['../agent', '/agent', 'C:\\agent', 'a/../agent', '..\\agent', '...'].map((command) => [/leaves its folder/, gzipSync(tar(agent)), command] as const),
    [/leaves its folder/, ELF, '../agent'],
  ]
  for (const [reason, archive, command] of refusals) {
    const { refused } = await open(archive, command)
    assert.equal(refused?.code, 'agent_archive_refused', `${reason}: ${refused?.message}`)
    assert.match(refused.params!.reason, reason)
  }
  assert.ok(!existsSync(outside))
  // Two names that are one file, as on a disk that ignores case.
  assert.match((await open(zip({ agent: Buffer.from('x'), './agent': Buffer.from('y') }))).refused!.message, /EEXIST/)
})

test('an archive that opens to too much is refused before it has', async (t) => {
  const { open } = await workshop(t)
  const zeros = Buffer.alloc(40 * 1024 ** 2)
  const limits = { entries: 50, bytes: 2 * 1024 ** 2 }
  const many = Array.from({ length: 51 }, (_, index) => ({ name: `${index}`, body: '' }))
  const heavy = tar({ name: 'agent', body: zeros })
  const deep = `${'a/'.repeat(49)}x`
  const bombs: [RegExp, Buffer][] = [
    [/more than 2097152 bytes/, gzipSync(heavy)], [/more than 2097152 bytes/, bzip2(heavy)], [/more than 2097152 bytes/, zip({ agent: zeros })],
    [/more than 50 files/, gzipSync(tar(...many))], [/more than 50 files/, zip(Object.fromEntries(many.map(({ name }) => [name, new Uint8Array()])))],
    // One file, and the folders it takes.
    [/more than 50 files/, gzipSync(tar({ name: 'agent', body: '' }, { name: deep, body: '' }))], [/more than 50 files/, zip({ agent: new Uint8Array(), [deep]: new Uint8Array() })],
  ]
  for (const [reason, archive] of bombs) {
    const { refused, folder } = await open(archive, 'agent', limits)
    assert.equal(refused?.code, 'agent_archive_refused')
    assert.match(refused.params!.reason, reason)
    const written = readdirSync(folder).reduce((sum, name) => sum + statSync(join(folder, name)).size, 0)
    assert.ok(written <= limits.bytes, `${written} bytes were written`)
  }
  // A folder that is listed too counts once.
  const folders = Array.from({ length: 24 }, (_, index) => `${index}/`)
  const within = [
    gzipSync(tar({ name: 'agent', body: '' }, ...folders.flatMap((name): TarEntry[] => [{ name, type: 'folder' }, { name: `${name}file`, body: '' }]))),
    zip(Object.fromEntries(['agent', ...folders.flatMap((name) => [name, `${name}file`])].map((name) => [name, new Uint8Array()]))),
  ]
  for (const archive of within) assert.equal((await open(archive, 'agent', limits)).refused, null)
  assert.deepEqual(ARCHIVE_LIMITS, { entries: 20_000, bytes: 2_147_483_648 })
})

test('an extraction stops when it is asked to, with the reason, and leaves no process', async (t) => {
  const { dir, open } = await workshop(t)
  const files = tar({ name: 'agent', body: Buffer.alloc(8 * 1024 ** 2, 'agent') })
  for (const archive of [gzipSync(files), bzip2(files), zip({ agent: files })]) {
    const { refused } = await open(archive, 'agent', undefined, AbortSignal.abort(new Error('the disk is full')))
    assert.equal(refused?.message, 'the disk is full')
  }

  // A bzip2 that nobody reads any more does not always end by itself.
  await writeFile(join(dir, 'bzip2'), `#!${process.execPath}
require('node:fs').writeFileSync(${JSON.stringify(join(dir, 'pid'))}, String(process.pid))
process.stdout.on('error', () => {}).write('not an archive'.repeat(100))
setInterval(() => {}, 1000)
`, { mode: 0o755 })
  const path = process.env.PATH
  t.after(() => { process.env.PATH = path })
  process.env.PATH = dir
  assert.equal((await open(Buffer.from('BZh9'))).refused?.code, 'agent_archive_refused')
  const pid = Number(readFileSync(join(dir, 'pid'), 'utf8'))
  t.after(() => { try { process.kill(pid, 'SIGKILL') } catch { /* Gone, as it should. */ } })
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
})

test('how a file runs is read from the file', async (t) => {
  const { dir } = await workshop(t)
  const runs: [string, string | Buffer, string, string[]][] = [
    ['cli.js', 'export {}', 'node', []], ['cli.MJS', '', 'node', []], ['cli.cjs', '// #!/bin/sh', 'node', []],
    ['agent', '#!/usr/bin/env node\nimport "x"', 'node', []], ['agent', '#!/usr/bin/env node\r\n', 'node', []], ['agent', '#! /usr/local/bin/node', 'node', []],
    // gemini's.
    ['gemini.js', '#!/usr/bin/env -S node --no-warnings=DEP0040\n', 'node', ['--no-warnings=DEP0040']],
    ['agent', '#!/usr/bin/env -S node --no-warnings  --expose-gc \n', 'node', ['--no-warnings', '--expose-gc']],
    // factory-droid's script puts a program where a launcher was.
    ['droid.js', ELF, 'direct', []], ['droid', ELF, 'direct', []], ['agent.exe', 'MZ\0', 'direct', []],
    ['agent.js', '#!/usr/bin/env bun\n', 'direct', []], ['agent', '#!/bin/sh\nexec node "$0"', 'direct', []], ['agent', '#!/opt/node/bin/python', 'direct', []], ['agent', '#!/usr/bin/env ts-node', 'direct', []], ['agent', '', 'direct', []],
  ]
  for (const [name, content, run, nodeArgs] of runs) {
    await writeFile(join(dir, name), content)
    assert.deepEqual(await runnerOf(join(dir, name)), { run, nodeArgs }, `${name}: ${content.toString()}`)
  }
})

test('a path is inside a folder once its links are followed, and never the folder itself', async (t) => {
  const { dir } = await workshop(t)
  await mkdir(join(dir, 'folder/sub'), { recursive: true })
  await mkdir(join(dir, 'folder-2'))
  await symlink(dirname(dir), join(dir, 'folder/up'))
  const inside = (path: string) => realInside(join(dir, 'folder'), join(dir, path)).then((real) => real !== null)
  assert.deepEqual(await Promise.all(['folder/sub', 'folder', 'folder/up', 'folder-2', 'folder/missing'].map(inside)), [true, false, false, false, false])
  assert.equal(insidePath('./a//b\\.\\c'), 'a/b/c')
})
