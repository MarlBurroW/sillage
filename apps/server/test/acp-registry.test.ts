import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { eq } from 'drizzle-orm'
import { acpAgents } from '@sillage/db'
import type { AcpAgentListDto, AcpRegistryDto } from '@sillage/protocol'
import { AcpRegistry, installHost, registryEntryDto, type InstallHost, type RegistryEntry } from '../src/acp-agents/registry.js'
import { acpRoutes, GOOSE } from './acp-routes-support.js'

interface PublishedEntry {
  id: string
  version: string
  icon?: string
  distribution: { binary?: Record<string, { archive: string; cmd: string; sha256?: string; args?: string[]; env?: Record<string, string> }>; npx?: { package: string; args?: string[] }; uvx?: { package: string } }
  [field: string]: unknown
}
/** The registry's file and its logos, as published on 25 December 2026. */
const PUBLISHED = JSON.parse(readFileSync(new URL('./fixtures/acp-registry.json', import.meta.url), 'utf8')) as { registry: { agents: PublishedEntry[] }; logos: Record<string, string> }
const published = (id: string) => structuredClone(PUBLISHED.registry.agents.find((agent) => agent.id === id)!)

const SITE = 'https://cdn.agentclientprotocol.com'
const FOLDER = '/registry/v1/latest/'
const HOUR = 60 * 60 * 1000
const realFetch = globalThis.fetch

type Answer = { status?: number; location?: string; body: string; endless?: true } | null

/** Every site, played on this machine: what they were asked, as it arrived. A null answer drops the connection. */
async function site(t: TestContext, agents: PublishedEntry[] = PUBLISHED.registry.agents) {
  const asked: IncomingMessage[] = []
  const played = {
    asked,
    origins: new Set<string>(),
    /** What was asked since the last call, by name. */
    names: () => asked.splice(0).map(({ url }) => url!.replace(FOLDER, '')).sort(),
    /** As `agents` is by then. */
    registry: (): Answer => ({ body: JSON.stringify({ version: '1.0.0', agents }) }),
    logo: (id: string): Answer => ({ body: PUBLISHED.logos[id]! }),
  }
  const server = createServer((request, response) => {
    asked.push(request)
    const [, id] = /([^/]+)\.svg$/.exec(request.url!) ?? []
    const answer = id ? played.logo(id) : request.url === '/moved' ? { body: JSON.stringify({ agents }) } : played.registry()
    if (!answer) return void request.destroy()
    response.writeHead(answer.status ?? 200, answer.location ? { location: answer.location } : {}).write(answer.body)
    if (!answer.endless) response.end()
  })
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const { port } = server.address() as AddressInfo
  t.mock.method(globalThis, 'fetch', (address: string, init?: RequestInit) => {
    const { origin } = new URL(address)
    played.origins.add(origin)
    return realFetch(address.replace(origin, `http://127.0.0.1:${port}`), init)
  })
  t.after(() => { server.closeAllConnections(); server.close() })
  return played
}

async function folder(t: TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'sillage-acp-registry-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

test('the 46 entries of the registry pass, and the requests say nothing of this server', async (t) => {
  const { asked, origins } = await site(t)
  const root = await folder(t)
  const { entries, stale, fetchedAt } = (await new AcpRegistry(root).read(HOUR))!
  assert.deepEqual(entries.map(({ id, version }) => [id, version]), PUBLISHED.registry.agents.map(({ id, version }) => [id, version]))
  assert.equal(entries.length, 46)
  assert.deepEqual([stale, Date.now() - fetchedAt < 60_000], [false, true])
  assert.deepEqual(entries.filter(({ logo }) => !logo).map(({ id }) => id), ['dirac', 'fast-agent', 'vtcode'])
  // Nothing of what the installation will need is lost on the way.
  const { distribution } = published('factory-droid')
  assert.deepEqual(entries.find(({ id }) => id === 'factory-droid')!.distribution, { binary: {}, ...distribution })

  assert.deepEqual([...origins], [SITE])
  assert.deepEqual(asked.map(({ method, url }) => `${method} ${url}`).sort(), ['registry.json', ...entries.map(({ id }) => `${id}.svg`)].map((name) => `GET ${FOLDER}${name}`).sort())
  for (const { headers: { host, 'accept-encoding': _, ...said } } of asked) {
    assert.match(host!, /^127\.0\.0\.1:/)
    // What Node itself says, whatever the program, and a name that is nobody's.
    assert.deepEqual(said, { accept: '*/*', 'accept-language': '*', connection: 'keep-alive', 'sec-fetch-mode': 'cors', 'user-agent': 'acp-client' })
  }
  // Drawing data only: no markup of a third party reaches the disk.
  assert.ok(!(await readFile(join(root, 'registry.json'), 'utf8')).includes('<svg'))
  assert.deepEqual(await readdir(root), ['registry.json'])
})

test('an entry that does not validate is left out, alone', async (t) => {
  const program = { archive: 'https://example.com/a.tar.gz', cmd: './agent' }
  const binary = (fields: object) => ({ distribution: { binary: { 'linux-x86_64': { ...program, ...fields } } } })
  const npx = (name: string, fields = {}) => ({ distribution: { npx: { package: name, ...fields } } })
  const uvx = (name: string) => ({ distribution: { uvx: { package: name } } })
  const base = { id: 'agent', name: 'Agent', version: '1.0.0', description: '', ...npx('agent@1.0.0') }
  const versioned = (version: string) => ({ version, ...npx(`agent@${version}`) })
  const accepted = [
    base, { ...base, ...npx('@scope/agent@1.0.0') }, { ...base, ...uvx('agent==1.0.0') }, { ...base, ...uvx('agent@1.0.0') }, { ...base, ...binary({ sha256: 'AB'.repeat(32) }) },
    { ...base, website: null, repository: null, license: null, authors: ['Somebody'] },
    // Its logo is not asked for: another site would learn this server's address.
    { ...base, icon: 'https://example.com/agent.svg' },
    // Of a kind this version does not know: listed, with nothing to install.
    { ...base, distribution: { docker: {} } },
    ...['2026.12.23', '1.0.0-rc.1', '1.0.0-0-g1f2e+build.5', `1.0.0-${'1'.repeat(58)}`].map((version) => ({ ...base, ...versioned(version) })),
  ].map((entry, index) => ({ ...entry, id: `agent-${index}` }))
  const refused = [
    ...['..', '../..', '1..0', '1/0', '1\\0', '', '-1', '1 0', `1.0.0-${'1'.repeat(59)}`, 1, '1.0.0-', '1.0.0-a..b'].map((version) => versioned(version as string)),
    // npm and uv would choose which one that is, or take it for a file.
    ...['latest', '1', '1.0', '1.x', '1.0.x', '^1.0.0', '1.0.0-a.tgz', '1.0.0-a.tar', '1.0.0-a.TAR.GZ'].map(versioned),
    ...['', '-agent', '../agent', 'Agent', 'a/b', undefined].map((id) => ({ id })),
    { name: '' }, { name: 'x'.repeat(61) }, ...['\u200b', '\u202e', '\n', '\u2028', '\0', '\u3164', '\u2800'].map((hidden) => ({ name: `Ag${hidden}ent` })),
    ...['http://example.com', 'javascript:alert(1)', 'example.com', 'file:///etc/passwd'].flatMap((address) => [{ website: address }, { repository: address }, { icon: address }, binary({ archive: address })]),
    ...['--version@1.0.0', '-g@1.0.0', '@-scope/agent@1.0.0', 'agent', 'agent@latest', 'agent@1.0.1', 'agent@https://example.com/a.tgz', 'https://example.com/a.tgz', './agent@1.0.0', '../agent@1.0.0', 'agent --registry=x@1.0.0'].map((name) => npx(name)),
    ...['--index-url=x==1.0.0', '-r==1.0.0', 'agent', 'agent>=1.0.0', 'agent==1.0.1', 'agent @ https://example.com/a.whl'].map(uvx),
    // Node would refuse to start it, with an error that holds the whole command line.
    npx('agent@1.0.0', { args: ['a\0b'] }), npx('agent@1.0.0', { env: { A: 'a\0b' } }), npx('agent@1.0.0', { env: { 'A=B': 'c' } }), binary({ cmd: './a\0b' }), binary({ cmd: ' ' }), binary({ sha256: 'abc' }),
    { distribution: undefined },
    // The first one of an ID is the one that installs, whatever the page would show.
    { id: 'agent-0' },
  ].map((fields) => ({ ...base, ...fields }))

  const agents = [...accepted, ...refused, 'agent', null, []] as PublishedEntry[]
  // Told apart by a field that is always accepted.
  for (const [index, agent] of agents.entries()) if (agent && typeof agent === 'object') agent.description = String(index)
  const played = await site(t, agents)
  const { entries } = (await new AcpRegistry(await folder(t)).read(HOUR))!
  assert.deepEqual(entries.map(({ description }) => Number(description)), accepted.map((_, index) => index))
  assert.deepEqual(played.names(), ['registry.json'])
  assert.equal(entries[4]!.distribution.binary['linux-x86_64']!.sha256, 'ab'.repeat(32))
})

test('what an entry says of itself is one bounded line, and its addresses are the ones requested', async (t) => {
  const entry = {
    id: 'agent', name: 'Agent', version: '1.0.0', description: `\u202eAn\n\nagent${' of many words'.repeat(1_000)}`,
    authors: ['', ' \u200b ', '\u3164', '\u2800', 'Some\u2028body', 'x'.repeat(5_000), ...Array.from({ length: 50 }, (_, index) => `Author ${index}`)], license: 'MIT\0',
    website: 'https://ex\u0430mple.com/a b', distribution: { binary: { 'linux-x86_64': { archive: 'https://example.com/\u202egpj.tar.gz', cmd: './agent' } } },
  }
  await site(t, [entry] as unknown as PublishedEntry[])
  const [{ description, authors, license, website, distribution }] = (await new AcpRegistry(await folder(t)).read(HOUR))!.entries as [RegistryEntry]
  assert.ok(description.startsWith('An agent of many words') && description.length === 500, description)
  assert.deepEqual([authors.slice(0, 3), authors.length], [['Some body', 'x'.repeat(100), 'Author 0'], 10])
  assert.deepEqual([license, website, distribution.binary['linux-x86_64']!.archive], ['MIT', 'https://xn--exmple-4nf.com/a%20b', 'https://example.com/%E2%80%AEgpj.tar.gz'])
})

test('the registry is asked once an hour, and its last copy serves when it does not answer', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 })
  const root = await folder(t)
  const agents = ['goose', 'gemini', 'dirac'].map(published)
  const played = await site(t, agents)
  const registry = new AcpRegistry(root)
  const answered = played.registry

  // Nothing to serve while it was never reached.
  played.registry = () => null
  assert.equal(await registry.read(HOUR), null)
  assert.deepEqual(played.names(), ['registry.json'])

  played.registry = answered
  const [first, joined] = await Promise.all([registry.read(HOUR), registry.read(HOUR)])
  assert.deepEqual(played.names(), ['dirac.svg', 'gemini.svg', 'goose.svg', 'registry.json'])
  assert.deepEqual([first!.stale, first!.fetchedAt, joined], [false, 1_800_000_000_000, first])

  // Within the hour, and after a restart: the same copy, without the network.
  t.mock.timers.tick(HOUR - 1)
  assert.deepEqual(await registry.read(HOUR), first)
  assert.deepEqual(await new AcpRegistry(root).read(HOUR), first)
  assert.deepEqual(played.names(), [])

  // Then asked again, with the logos of the versions it did not have, or could not draw.
  t.mock.timers.tick(1)
  Object.assign(agents[0]!, { version: '9.9.9' })
  played.logo = (id) => id === 'goose' ? null : { body: PUBLISHED.logos[id]! }
  const second = (await registry.read(HOUR))!
  assert.deepEqual(played.names(), ['dirac.svg', 'goose.svg', 'registry.json'])
  assert.deepEqual([second.fetchedAt, second.entries[0]!.version], [1_800_000_000_000 + HOUR, '9.9.9'])
  // A logo that did not come leaves the one there was.
  assert.deepEqual(second.entries.map(({ logo }) => logo), first!.entries.map(({ logo }) => logo))
  // Now, whatever the age of the copy, and until that logo comes.
  played.logo = (id) => ({ body: PUBLISHED.logos[id === 'goose' ? 'gemini' : id]! })
  const third = (await registry.read(0))!
  assert.deepEqual(played.names(), ['dirac.svg', 'goose.svg', 'registry.json'])
  assert.deepEqual(third.entries[0]!.logo, { version: '9.9.9', mark: first!.entries[1]!.logo!.mark })

  const stored = await readFile(join(root, 'registry.json'), 'utf8')
  t.mock.timers.tick(HOUR)
  const unanswered: Record<string, Answer> = {
    'no answer': null,
    'an error': { status: 500, body: JSON.stringify({ agents }) },
    // It could lead anywhere, plain HTTP included.
    'a redirection': { status: 302, location: '/moved', body: '' },
    'a sign-in page': { body: '<html></html>' },
    'another file': { body: '{}' },
    'nothing it can read': { body: JSON.stringify({ agents: [{ id: 'goose' }] }) },
    'a file over 1 MB': { body: JSON.stringify({ agents, padding: 'x'.repeat(1024 * 1024) }) },
    'too many entries': { body: JSON.stringify({ agents: [...agents, ...Array<number>(1_000).fill(0)] }) },
  }
  for (const [what, answer] of Object.entries(unanswered)) {
    played.registry = () => answer
    for (const reader of [registry, new AcpRegistry(root)]) assert.deepEqual(await reader.read(HOUR), { ...third, stale: true }, what)
    assert.equal(played.names().filter((name) => name === 'registry.json').length, 2, what)
  }
  assert.equal(await readFile(join(root, 'registry.json'), 'utf8'), stored)

  // A copy that cannot be read, or whose date is still to come, is asked again.
  played.registry = answered
  for (const damaged of [stored.slice(0, 100), '{"agents":[]}', JSON.stringify({ ...JSON.parse(stored) as object, fetchedAt: Date.now() + 2 * HOUR })]) {
    await writeFile(join(root, 'registry.json'), damaged)
    const { stale, fetchedAt } = (await new AcpRegistry(root).read(HOUR))!
    assert.deepEqual([stale, fetchedAt, played.names().includes('registry.json')], [false, Date.now(), true])
  }
})

test('a registry or a logo that never ends is given up on, and one too heavy left out', async (t) => {
  const limits: number[] = []
  let stop!: () => void
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    const over = new AbortController()
    limits.push(ms)
    stop = () => over.abort(new Error('timeout'))
    return over.signal
  })
  const played = await site(t, ['goose', 'gemini', 'kimi'].map(published))
  const registry = new AcpRegistry(await folder(t))
  const reachedAfter = async (names: string[]) => {
    const asked = registry.read(0)
    while (played.asked.length < names.length) await delay(5)
    assert.deepEqual(played.names(), names)
    // What has an end is read by then. Turns of this loop, which plays both sides, whatever else loads the machine.
    for (let turn = 0; turn < 50; turn++) await delay(2)
    stop()
    return asked
  }
  const answered = played.registry
  played.registry = () => ({ ...answered()!, endless: true })
  assert.equal(await reachedAfter(['registry.json']), null)

  played.registry = answered
  // Drawn as well as another, were it not for its weight.
  const heavy = (id: string, bytes: number) => PUBLISHED.logos[id]!.replace('</svg>', `<!--${'x'.repeat(bytes)}--></svg>`)
  played.logo = (id) => ({ body: heavy(id, id === 'kimi' ? 256 * 1024 : 200 * 1024), ...(id === 'gemini' && { endless: true }) })
  const { entries } = (await reachedAfter(['gemini.svg', 'goose.svg', 'kimi.svg', 'registry.json']))!
  assert.deepEqual(entries.map(({ id, logo }) => [id, logo !== null]), [['goose', true], ['gemini', false], ['kimi', false]])
  assert.deepEqual(limits, [15_000, 15_000], 'the logos wait no longer than the file')
})

test('a stored logo is held to the same rules as one that arrives', async (t) => {
  const played = await site(t, [published('goose')])
  const root = await folder(t)
  const { entries: [goose] } = (await new AcpRegistry(root).read(HOUR))!
  const file = join(root, 'registry.json')
  const altered = JSON.parse(await readFile(file, 'utf8')) as { agents: { logo: { mark: { viewBox: string } } }[] }
  altered.agents[0]!.logo.mark.viewBox += '"onload="alert(1)'
  await writeFile(file, JSON.stringify(altered))
  played.names()
  assert.deepEqual((await new AcpRegistry(root).read(HOUR))!.entries, [{ ...goose!, logo: null }])
  assert.deepEqual(played.names(), [])
})

test('a folder that refuses the copy costs the copy only', async (t) => {
  await site(t, [published('goose')])
  const root = join(await folder(t), 'taken')
  await writeFile(root, '')
  const registry = new AcpRegistry(root)
  assert.equal((await registry.read(HOUR))!.stale, false)
})

test('what installs here is the first possible way, or the reason there is none', async (t) => {
  const { sigit, ...agents } = Object.fromEntries(PUBLISHED.registry.agents.map(({ id }) => [id, published(id)]))
  for (const program of Object.values(sigit!.distribution.binary!)) delete program.sha256
  const programs = (archive: string) => ({ binary: { 'linux-x86_64': { archive, cmd: './agent' } } })
  const bzip2 = ['a.tar.bz2?token=1', 'a.TAR.BZ2', 'a.tbz2', 'a.tbz', 'download?file=a.tar.bz2'].map((name, index) => ({ ...published('goose'), id: `bzip2-${index}`, distribution: programs(`https://example.com/${name}`) }))
  await site(t, [
    ...Object.values(agents), { ...sigit!, id: 'sigit-unverified' }, published('sigit'), ...bzip2,
    { ...published('fast-agent'), id: 'program-or-uv', distribution: { ...programs('https://example.com/bz2/a.tar.gz'), ...published('fast-agent').distribution } },
  ])
  const { entries } = (await new AcpRegistry(await folder(t)).read(HOUR))!
  const on = (host: Partial<InstallHost>) => {
    const dtos = entries.map((entry) => registryEntryDto(entry, { system: 'linux-x86_64', uv: true, bzip2: true, ...host }, null))
    for (const { id, distribution, unavailable } of dtos) assert.equal(distribution === null, unavailable !== null, id)
    return {
      of: (id: string) => {
        const { distribution, unavailable } = dtos.find((entry) => entry.id === id)!
        return unavailable ?? `${distribution!.kind}${distribution!.verified ? '' : ', unverified'}`
      },
      unverified: dtos.filter(({ distribution }) => distribution?.verified === false).map(({ id }) => id),
    }
  }

  const linux = on({})
  // A program of a known digest, then npm, then a program without one, then uv.
  assert.deepEqual(['sigit', 'sigit-unverified', 'cursor', 'gemini', 'fast-agent'].map(linux.of), ['binary', 'npx', 'binary, unverified', 'npx', 'uvx'])
  assert.deepEqual(linux.unverified, ['cortex-code', 'corust-agent', 'cursor', 'devin', 'junie', 'stakpak', 'vtcode', ...bzip2.map(({ id }) => id), 'program-or-uv'])
  assert.equal(on({ uv: false }).of('fast-agent'), 'uv_missing')
  assert.deepEqual([...bzip2.map(({ id }) => id), 'program-or-uv'].map(on({ bzip2: false }).of), [...bzip2.map(() => 'bzip2_missing'), 'binary, unverified'])
  assert.deepEqual([linux.of('goose'), on({ bzip2: false }).of('goose')], ['binary', 'bzip2_missing'])
  // The musl builds on musl systems, and never elsewhere: `vtcode` gives a digest for that one alone.
  const musl = on({ system: 'linux-x86_64-musl' })
  assert.deepEqual(['goose', 'vtcode', 'amp-acp', 'gemini'].map(musl.of), ['binary', 'binary', 'platform', 'npx'])
  assert.equal(linux.of('vtcode'), 'binary, unverified')
  // Of a launcher that npm did not write, on Windows, nothing can be said before it runs in a shell.
  const windows = on({ system: 'windows-x86_64', bzip2: false })
  assert.deepEqual(['cursor', 'goose', 'gemini', 'kiro'].map(windows.of), ['command_unsupported', 'binary', 'npx', 'platform'])
  assert.deepEqual(['corust-agent', 'sigit'].map(on({ system: 'linux-aarch64' }).of), ['platform', 'binary'])

  const system = { linux: 'linux', darwin: 'darwin', win32: 'windows' }[process.platform as 'linux']
  const cpu = { x64: 'x86_64', arm64: 'aarch64' }[process.arch as 'x64']
  // The C library this very process has loaded.
  const libc = process.platform === 'linux' && readFileSync('/proc/self/maps', 'utf8').includes('ld-musl') ? '-musl' : ''
  assert.equal(installHost().system, `${system}-${cpu}${libc}`)
})

test('the route tells the built-in ones and those already installed apart', async (t) => {
  const h = await acpRoutes(t)
  assert.equal((await h.refusal('GET', '/api/acp-registry')).refused, '502 agent_registry_unavailable')

  const played = await site(t)
  const read = async (query = '') => {
    const { status, body } = await h.call<AcpRegistryDto>('GET', `/api/acp-registry${query}`)
    assert.equal(status, 200)
    return body
  }
  const { entries, stale } = await read()
  assert.equal(stale, false)
  assert.deepEqual(Object.fromEntries(entries.filter(({ builtin }) => builtin).map(({ id, builtin }) => [id, builtin])), {
    'antigravity-acp': 'antigravity', 'claude-acp': 'claude', 'codex-acp': 'codex', 'github-copilot-cli': 'copilot', 'grok-build': 'grok', opencode: 'opencode', 'opencode-v2': 'opencode',
  })
  const { mark, distribution, unavailable, ...goose } = entries.find(({ id }) => id === 'goose')!
  const { name, version, description, authors, license, website, repository } = published('goose')
  assert.deepEqual(goose, { id: 'goose', name, version, description, authors, license, website, repository, builtin: null, installed: null })
  assert.equal(mark!.viewBox, '0 0 24 24')
  assert.equal(distribution === null, unavailable !== null)
  assert.deepEqual(entries.filter(({ installed }) => installed), [])

  // Its row is written by hand, and read again when it changes.
  await h.add(await h.launch({}))
  const installed = { version, distribution: 'binary', directory: 'acp-goose/one', command: 'goose', run: 'direct', nodeArgs: [], args: [], env: {}, sha256: null, verified: true, consent: null, scripts: { packages: [], ran: false }, leftOut: [] }
  h.db.update(acpAgents).set({ source: 'registry', install: JSON.stringify({ registryId: 'goose', current: installed, previous: null }) }).where(eq(acpAgents.key, GOOSE)).run()
  assert.equal((await h.call<AcpAgentListDto>('PATCH', `/api/acp-agents/${GOOSE}`, { name: 'My goose' })).status, 200)
  played.names()
  assert.deepEqual((await read()).entries.flatMap((entry) => entry.installed ? [[entry.id, entry.installed]] : []), [['goose', GOOSE]])
  assert.deepEqual(played.names(), [])
  await read('?refresh=1')
  assert.ok(played.names().includes('registry.json'))
  played.registry = () => null
  assert.deepEqual([(await read('?refresh=1')).stale, (await read()).stale], [true, false])
})
