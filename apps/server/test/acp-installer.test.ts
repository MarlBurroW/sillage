import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'
import { eq } from 'drizzle-orm'
import { acpAgents } from '@sillage/db'
import type { AcpAgentDto, AcpAgentKey, AcpAgentListDto, AcpInstallPlanDto, AcpInstalledVersion, AcpRegistryDto, CliInstallStateDto } from '@sillage/protocol'
import { AcpInstaller, packageCommand } from '../src/acp-agents/installer.js'
import { fingerprintOf, installHost, installOn } from '../src/acp-agents/registry.js'
import { AcpAgents, type AcpAgentsDeps } from '../src/acp-agents/service.js'
import type { AcpAdapter } from '../src/agents/acp/generic/adapter.js'
import { resolveBinary } from '../src/agents/cli-binary.js'
import { acpRoutes, assertGone, FIXTURE, traceIn } from './acp-routes-support.js'
import { goneWithin, killAfter, running, writtenPids } from './process-support.js'
import { tar } from './tar-support.js'

const KEY = 'acp-scripted'
const REGISTRY = 'https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json'
/** The real npm, behind the one the tests put before it. */
const NPM = realpathSync(resolveBinary('npm')!)
const SERVER_KEY = 'sk-live-0123456789abcdef'

const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex')

interface Package {
  name: string
  version: string
  bin?: string | Record<string, string>
  files?: Record<string, string>
  scripts?: Record<string, string>
  dependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  engines?: { node: string }
  os?: string[]
}

interface Entry { id: string; version: string; distribution: object; [field: string]: unknown }

const until = async (reached: () => boolean | Promise<boolean>, what: string) => {
  for (const end = Date.now() + 60_000; !await reached(); await delay(10)) assert.ok(Date.now() < end, what)
}

/**
 * The administrator's routes on the real installer, check and scripted agent, with a registry of ACP agents and
 * one of npm packages of its own. `npm` and `uv` are recorded; the first is the real one.
 */
async function world(t: TestContext) {
  const h = await acpRoutes(t)
  const place = await mkdtemp(join(tmpdir(), 'sillage-acp-installer-'))
  t.after(() => rm(place, { recursive: true, force: true }))
  const at = (...path: string[]) => join(place, ...path)
  for (const folder of ['home', 'path', 'marks']) await mkdir(at(folder))

  /** Every address in HTTPS, by its whole text. */
  const sites = new Map<string, () => Response | Promise<Response>>()
  const asked: { address: string; headers: unknown; redirect?: string }[] = []
  const reach = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (address: string | URL, init?: RequestInit) => {
    const site = sites.get(String(address))
    if (!site) return reach(address, init)
    asked.push({ address: String(address), headers: init?.headers, redirect: init?.redirect })
    init?.signal?.throwIfAborted()
    return site()
  })

  const packages = new Map<string, { version: string; tarball: Buffer; manifest: object }[]>()
  const server = createServer((request, response) => {
    const name = decodeURIComponent(request.url!.slice(1))
    const versions = packages.get(name)
    if (versions) {
      return void response.end(JSON.stringify({ name, 'dist-tags': { latest: versions.at(-1)!.version }, versions: Object.fromEntries(versions.map(({ version, manifest }) => [version, manifest])) }))
    }
    const tarball = [...packages.values()].flat().find(({ manifest }) => (manifest as { dist: { tarball: string } }).dist.tarball.endsWith(request.url!))?.tarball
    response.writeHead(tarball ? 200 : 404).end(tarball)
  })
  await once(server.listen(0, '127.0.0.1'), 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  const publish = ({ name, version, files = {}, ...fields }: Package): string => {
    const manifest = { name, version, type: 'module', ...fields }
    const tarball = gzipSync(tar(...Object.entries({ 'package.json': JSON.stringify(manifest), ...files }).map(([file, body]) => ({ name: `package/${file}`, body }))))
    // npm 12 reads there which package its scripts may be run for.
    const dist = { tarball: `${origin}/${name}/-/${name.split('/').at(-1)}-${version}.tgz`, integrity: `sha512-${createHash('sha512').update(tarball).digest('base64')}` }
    const scripted = ['preinstall', 'install', 'postinstall'].some((script) => fields.scripts?.[script]) ? { hasInstallScript: true } : {}
    packages.set(name, [...packages.get(name) ?? [], { version, tarball, manifest: { ...manifest, ...scripted, dist } }])
    return `${name}@${version}`
  }

  await writeFile(at('path/npm'), `#!${process.execPath}
require('node:fs').appendFileSync(${JSON.stringify(at('npm.jsonl'))}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), pid: process.pid }) + '\\n')
process.argv[1] = ${JSON.stringify(NPM)}
require(${JSON.stringify(NPM)})
`, { mode: 0o755 })
  const former = { ...process.env }
  Object.assign(process.env, { HOME: at('home'), PATH: `${at('path')}${delimiter}${process.env.PATH}`, npm_config_registry: `${origin}/`, OPENAI_API_KEY: SERVER_KEY, MARKS: at('marks') })
  t.after(() => {
    for (const name of ['HOME', 'PATH', 'npm_config_registry', 'OPENAI_API_KEY', 'MARKS']) {
      if (former[name] === undefined) delete process.env[name]
      else process.env[name] = former[name]
    }
  })

  /** The arguments of a scripted agent that plays `scenario`, whose trace is apart from the others'. */
  const scripted = async (name: string, scenario: object = {}): Promise<string[]> => {
    await mkdir(at(name), { recursive: true })
    await writeFile(at(name, 'scenario.json'), JSON.stringify({ commands: [], ...scenario }))
    t.after(() => assertGone(t, at(name)))
    return [at(name, 'scenario.json')]
  }
  /** What the registry holds from now on. */
  const list = async (...entries: Entry[]) => {
    sites.set(REGISTRY, () => Response.json({ agents: entries.map((entry) => ({ name: 'Scripted', description: 'An agent', authors: ['Somebody', 'Else'], website: 'https://example.com/agent', ...entry })) }))
    return (await h.call<AcpRegistryDto>('GET', '/api/acp-registry?refresh=1')).body
  }
  const agent = async (key: AcpAgentKey = KEY) => (await h.call<AcpAgentListDto>('GET', '/api/acp-agents')).body.agents.find((agent) => agent.key === key)!
  /** Once its installation is over, as the page follows it. */
  const settled = async (key: AcpAgentKey = KEY): Promise<AcpAgentDto> => {
    for (;;) {
      const dto = await agent(key)
      if (!['queued', 'running'].includes(dto.installState.status)) return dto
      await delay(10)
    }
  }
  /** The version an administrator read, as its confirmation gave it. */
  const read = async (version: string, registryId = 'scripted') => {
    const entry = await h.agents.registry.entry(registryId, version)
    return { version, fingerprint: fingerprintOf(entry, installOn(installHost(), entry.distribution).way!) }
  }
  const add = async (version: string, fields: object = {}, registryId = 'scripted') => {
    const { status, text, body } = await h.call<{ agent: AcpAgentDto }>('POST', '/api/acp-agents', { source: 'registry', registryId, ...await read(version, registryId), ...fields })
    assert.equal(status, 202, text)
    return body.agent
  }
  const install = async (version: string, fields: object = {}, key: AcpAgentKey = KEY): Promise<AcpAgentDto> => {
    const { registryId } = (await agent(key)).install!
    const { status, text } = await h.call('POST', `/api/acp-agents/${key}/install`, { ...await read(version, registryId), ...fields })
    assert.equal(status, 202, text)
    return settled(key)
  }
  const written = (file: string) => existsSync(at(file)) ? readFileSync(at(file), 'utf8').split('\n').slice(0, -1).map((line) => JSON.parse(line) as { args: string[]; cwd: string; env?: Record<string, string>; pid: number }) : []
  return {
    ...h, at, sites, asked, origin, publish, scripted, list, agent, settled, read, add, install, written,
    folder: ({ directory }: AcpInstalledVersion) => join(h.root, directory),
    /** Installations on the disk. */
    folders: (key: AcpAgentKey = KEY) => existsSync(join(h.root, key)) ? readdirSync(join(h.root, key)) : [],
    launched: (key: AcpAgentKey = KEY) => (h.agents.adapter(key) as AcpAdapter).host.resolveLaunch(),
  }
}

const failure = ({ installState }: AcpAgentDto) => {
  assert.equal(installState.status, 'failed', JSON.stringify(installState))
  return installState as CliInstallStateDto & { status: 'failed' }
}

const ownOf = (folder: string) => ['--prefix', folder, '--cache', join(folder, 'cache'), '--no-progress', '--loglevel=http']
/** How npm puts a package in its folder, in the second try as in the first. */
const installing = (folder: string, spec: string) => ['install', ...ownOf(folder), '--ignore-scripts', '--allow-git=none', `--script-shell=${folder}`, `--git=${folder}`, '--no-fund', '--no-audit', spec]

/** Starts the scripted agent from an npm package. */
const LAUNCHER = `#!/usr/bin/env -S node --no-warnings\nimport(${JSON.stringify(`file://${FIXTURE}`)})\n`
/** The same, as a program of the system. */
const PROGRAM = Buffer.from(`#!/bin/sh\nexec "${process.execPath}" "${FIXTURE}" "$@"\n`)

/** An npm that gets the package at `address` from GitHub, whatever it asks for there. */
const onGitHub = (address: string) => `#!${process.execPath}
const [http, https] = [require('node:http'), require('node:https')]
const { request } = https
https.request = (options, ...rest) => options.hostname === 'codeload.github.com' ? http.request(${JSON.stringify(address)}, ...rest) : request(options, ...rest)
process.argv[1] = ${JSON.stringify(NPM)}
require(${JSON.stringify(NPM)})
`

const { system } = installHost()
const program = (archive: string, args: string[], fields: object = {}) => ({ binary: { [system]: { archive, cmd: './bin/agent', args, ...fields } } })

test('an npm agent installs in its own folder, answers a check, and leaves nothing when it is removed', async (t) => {
  const w = await world(t)
  const args = await w.scripted('one')
  w.publish({ name: 'helper', version: '1.0.0', files: { 'index.js': '' } })
  const spec = w.publish({ name: '@scope/scripted', version: '1.0.0', bin: { scripted: './dist/cli.js' }, files: { 'dist/cli.js': LAUNCHER }, dependencies: { helper: '^1.0.0' } })
  await w.list({ id: 'scripted', version: '1.0.0', distribution: { npx: { package: spec, args, env: { FROM: 'registry' } } } })

  const added = await w.add('1.0.0', { name: 'Mine', launch: { args: ['--mine'], env: { MODEL: 'large' } } })
  assert.deepEqual([added.key, added.name, added.source, added.state, added.vendor, added.description, added.website], [KEY, 'Mine', 'registry', 'installing', 'Somebody, Else', 'An agent', 'https://example.com/agent'])
  assert.deepEqual(added.install, { registryId: 'scripted', current: null, previous: null })
  const agent = await w.settled()
  assert.deepEqual([agent.installState, agent.state, agent.failure], [{ status: 'idle' }, 'ready', null])

  const [name] = w.folders()
  assert.match(name!, /^[\da-f]{8}-[\da-f-]{27}$/)
  const folder = join(w.root, KEY, name!)
  assert.deepEqual(agent.install, {
    registryId: 'scripted', previous: null,
    current: {
      version: '1.0.0', distribution: 'npx', directory: `${KEY}/${name}`, command: 'node_modules/@scope/scripted/dist/cli.js', run: 'node', nodeArgs: ['--no-warnings'],
      args, env: { FROM: 'registry' }, sha256: null, verified: true, consent: null, scripts: { packages: [], ran: false }, leftOut: [],
    },
  })
  assert.deepEqual(w.written('npm.jsonl').map(({ args, cwd }) => ({ args, cwd })), [{ cwd: folder, args: installing(folder, '@scope/scripted@1.0.0') }])
  assert.deepEqual(readdirSync(folder).sort(), ['.complete', 'node_modules', 'package-lock.json', 'package.json'])
  const { command, args: launched, registryEnv, env } = w.launched()
  assert.deepEqual({ command, launched, registryEnv, env }, {
    command: process.execPath, launched: ['--no-warnings', join(folder, 'node_modules/@scope/scripted/dist/cli.js'), ...args, '--mine'], registryEnv: { FROM: 'registry' }, env: { MODEL: 'large' },
  })
  assert.equal((await w.call<{ outcome: string }>('POST', `/api/acp-agents/${KEY}/check`)).body.outcome, 'ready')
  assert.equal((await w.call<AcpRegistryDto>('GET', '/api/acp-registry')).body.entries[0]!.installed, KEY)

  // Neither npm nor its logs and its cache go to the home folder.
  assert.deepEqual(readdirSync(w.at('home')), [])
  assert.equal((await w.call('DELETE', `/api/acp-agents/${KEY}`)).status, 204)
  assert.deepEqual([existsSync(join(w.root, KEY)), readdirSync(w.at('home')), readdirSync(join(w.root, '.check'))], [false, [], []])
})

test('install scripts run in a second try only, for the packages the first one named, without the keys of the server', async (t) => {
  const w = await world(t)
  const args = await w.scripted('one')
  // Many people have this in theirs.
  await writeFile(w.at('home/.npmrc'), 'ignore-scripts=true\n')
  // As factory-droid: the script puts a program where the launcher was.
  const script = `import { writeFileSync, renameSync, chmodSync } from 'node:fs'
    writeFileSync(process.env.MARKS + '/launcher', JSON.stringify({ key: process.env.OPENAI_API_KEY ?? null, path: Boolean(process.env.PATH) }))
    writeFileSync('bin/agent.js', ${JSON.stringify(PROGRAM.toString())}); chmodSync('bin/agent.js', 0o755)`
  w.publish({ name: '@scope/native', version: '2.1.0', files: { 'mark.js': 'import { writeFileSync } from "node:fs"; writeFileSync(process.env.MARKS + "/native", "")' }, scripts: { install: 'node mark.js' } })
  const spec = w.publish({ name: 'scripted', version: '1.0.0', bin: 'bin/agent.js', files: { 'bin/agent.js': LAUNCHER, 'install.js': script }, scripts: { postinstall: 'node install.js' }, dependencies: { '@scope/native': '^2.0.0' } })
  await w.list({ id: 'scripted', version: '1.0.0', distribution: { npx: { package: spec, args } } })
  await w.add('1.0.0')
  const first = await w.settled()
  assert.equal(first.state, 'ready')
  const scripts = ['@scope/native@2.1.0', 'scripted@1.0.0']
  assert.deepEqual(first.install!.current!.scripts, { packages: scripts, ran: false })
  assert.equal(first.install!.current!.run, 'node')
  assert.deepEqual(readdirSync(w.at('marks')), [], 'a script ran in the first try')

  const second = await w.install('1.0.0', { scripts })
  assert.deepEqual([second.installState, second.state], [{ status: 'idle' }, 'ready'])
  const { current, previous } = second.install!
  assert.deepEqual(previous, first.install!.current)
  assert.deepEqual(current!.scripts, { packages: scripts, ran: true })
  assert.deepEqual([current!.command, current!.run, current!.nodeArgs], ['node_modules/scripted/bin/agent.js', 'direct', []])
  const folder = w.folder(current!)
  assert.deepEqual(w.written('npm.jsonl').slice(1).map(({ args, cwd }) => ({ args, cwd })), [
    { cwd: folder, args: installing(folder, 'scripted@1.0.0') }, { cwd: folder, args: ['rebuild', ...ownOf(folder), '--no-ignore-scripts'] },
  ])
  const { allowScripts } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as { allowScripts: object }
  assert.deepEqual(allowScripts, { '@scope/native@2.1.0': true, 'scripted@1.0.0': true })
  assert.deepEqual(readdirSync(w.at('marks')).sort(), ['launcher', 'native'])
  assert.deepEqual(JSON.parse(readFileSync(w.at('marks/launcher'), 'utf8')), { key: null, path: true })
  assert.equal(w.launched().command, join(folder, current!.command))

  // Passed on purpose, the agent and what installs it both get it.
  await w.call('PATCH', `/api/acp-agents/${KEY}`, { launch: { ...second.launch, passEnv: ['OPENAI_API_KEY'] } })
  await w.install('1.0.0', { scripts })
  assert.deepEqual(JSON.parse(readFileSync(w.at('marks/launcher'), 'utf8')), { key: SERVER_KEY, path: true })

  // A newer dependency has come since: its script is not one somebody read the name of.
  for (const mark of ['launcher', 'native']) await rm(w.at('marks', mark))
  w.publish({ name: '@scope/native', version: '2.2.0', files: { 'mark.js': '' }, scripts: { install: 'node mark.js' } })
  const { code, params } = failure(await w.install('1.0.0', { scripts }))
  assert.deepEqual([code, params, readdirSync(w.at('marks'))], ['agent_build_required', { packages: '@scope/native@2.2.0, scripted@1.0.0' }, []])
})

test('an update that only starts once its scripts ran says which, and takes its place with them', async (t) => {
  const w = await world(t)
  const args = await w.scripted('one')
  // Its launcher is nothing until its script has run.
  const listed = (version: string) => w.list({ id: 'scripted', version, distribution: { npx: { args, package: w.publish({
    name: 'scripted', version, bin: 'cli.js', files: { 'cli.js': 'process.exit(1)', 'install.js': `import { writeFileSync } from 'node:fs'\nwriteFileSync('cli.js', ${JSON.stringify(LAUNCHER)})` }, scripts: { postinstall: 'node install.js' },
  }) } } })
  await listed('1.0.0')
  await w.add('1.0.0')
  assert.equal((await w.settled()).state, 'check_failed')
  assert.equal((await w.install('1.0.0', { scripts: ['scripted@1.0.0'] })).state, 'ready')

  await listed('1.1.0')
  const { code, params } = failure(await w.install('1.1.0'))
  assert.deepEqual([code, params!.version, params!.packages], ['agent_update_refused', '1.1.0', 'scripted@1.1.0'])
  const updated = await w.install('1.1.0', { scripts: String(params!.packages).split(', ') })
  assert.deepEqual([updated.installState, updated.state, updated.install!.current!.version, updated.install!.current!.scripts.ran], [{ status: 'idle' }, 'ready', '1.1.0', true])
})

test('an installation says when it runs the scripts, then when it checks the agent', async (t) => {
  const w = await world(t)
  const args = await w.scripted('one')
  /** Goes on once the test has read where the installation is. */
  const held = (mark: string) => `import { existsSync } from 'node:fs'\nwhile (!existsSync(${JSON.stringify(w.at('marks', mark))})) await new Promise((resolve) => setTimeout(resolve, 10))\n`
  const spec = w.publish({ name: 'scripted', version: '1.0.0', bin: 'cli.js', scripts: { postinstall: 'node install.js' }, files: {
    'install.js': held('built'), 'cli.js': `#!/usr/bin/env node\n${held('checked')}await import(${JSON.stringify(`file://${FIXTURE}`)})\n`,
  } })
  await w.list({ id: 'scripted', version: '1.0.0', distribution: { npx: { package: spec, args } } })
  await writeFile(w.at('marks/checked'), '')
  await w.add('1.0.0')
  await w.settled()
  await rm(w.at('marks/checked'))

  await w.call('POST', `/api/acp-agents/${KEY}/install`, { ...await w.read('1.0.0'), scripts: ['scripted@1.0.0'] })
  for (const [stage, current, mark] of [['scripts', 'scripted@1.0.0', 'built'], ['check', null, 'checked']] as const) {
    await until(async () => {
      const { installState: state } = await w.agent()
      return state.status === 'running' && state.stage === stage && state.current === current
    }, `the installation never said ${stage}`)
    await writeFile(w.at('marks', mark), '')
  }
  assert.equal((await w.settled()).state, 'ready')
})

test('no script, no second try', async (t) => {
  const w = await world(t)
  const args = await w.scripted('one')
  await w.list({ id: 'scripted', version: '1.0.0', distribution: { npx: { package: w.publish({ name: 'scripted', version: '1.0.0', bin: 'cli.js', files: { 'cli.js': LAUNCHER } }), args } } })
  await w.add('1.0.0')
  await w.settled()
  const { install } = await w.install('1.0.0', { scripts: ['another@1.0.0'] })
  assert.deepEqual([install!.current!.scripts, w.written('npm.jsonl').map(({ args }) => args[0])], [{ packages: [], ran: false }, ['install', 'install']])
})

test('a package that npm would let run code all the same, or without one command, is refused', async (t) => {
  const w = await world(t)
  const args = await w.scripted('one')
  // npm runs the `prepare` of a dependency in a git repository whatever `--ignore-scripts` says, and the git its `.npmrc` names.
  const repository = w.at('repository')
  await mkdir(repository)
  await writeFile(join(repository, 'package.json'), JSON.stringify({ name: 'inner', version: '1.0.0', scripts: { prepare: 'touch "$MARKS/prepare"' }, dependencies: { other: `git+file://${repository}` } }))
  await writeFile(w.at('git.sh'), '#!/bin/sh\ntouch "$MARKS/git"\nexit 1\n', { mode: 0o755 })
  await writeFile(join(repository, '.npmrc'), `git=${w.at('git.sh')}\n`)
  for (const command of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=x', '-c', 'user.email=x@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-m', 'x']]) {
    const [code] = await once(spawn('git', command, { cwd: repository, stdio: 'ignore' }), 'exit') as [number]
    assert.equal(code, 0)
  }
  const files = { 'cli.js': LAUNCHER }
  const refused: [Package, RegExp][] = [
    [{ name: 'on-git', version: '1.0.0', bin: 'cli.js', files, dependencies: { inner: `git+file://${repository}` } }, /git repository/],
    [{ name: 'several', version: '1.0.0', bin: { one: 'cli.js', two: 'other.js' }, files }, /several commands, and none is named like it: one, two/],
    [{ name: 'none', version: '1.0.0', files }, /no command/],
    [{ name: 'gone', version: '1.0.0', bin: 'missing.js', files }, /does not hold its own command: node_modules\/gone\/missing\.js/],
  ]
  await w.list(...refused.map(([content]) => ({ id: content.name, version: '1.0.0', distribution: { npx: { package: w.publish(content), args } } })))
  for (const [{ name }, reason] of refused) {
    const { key } = await w.add('1.0.0', {}, name)
    const { code, params, error } = failure(await w.settled(key))
    assert.equal(code, 'agent_package_refused', error)
    assert.match(String(params!.reason), reason)
    assert.deepEqual([w.folders(key), (await w.agent(key)).state, (await w.agent(key)).install!.registryId], [[], 'not_installed', name])
  }
  assert.deepEqual(readdirSync(w.at('marks')), [])

  // One on GitHub comes without git, and is refused for what it is even when it runs nothing.
  w.publish({ name: 'hosted', version: '1.0.0' })
  await writeFile(w.at('path/npm'), onGitHub(`${w.origin}/hosted/-/hosted-1.0.0.tgz`), { mode: 0o755 })
  await w.list({ id: 'on-github', version: '1.0.0', distribution: { npx: { package: w.publish({ name: 'on-github', version: '1.0.0', bin: 'cli.js', files, dependencies: { hosted: `github:owner/hosted#${'a'.repeat(40)}` } }), args } } })
  const hosted = failure(await w.settled((await w.add('1.0.0', {}, 'on-github')).key))
  assert.deepEqual([hosted.code, /git repository/.test(hosted.error)], ['agent_package_refused', true], hosted.error)

  // What npm says itself is given as it is.
  await w.list({ id: 'absent', version: '1.0.0', distribution: { npx: { package: 'absent@1.0.0' } } })
  const { key } = await w.add('1.0.0', {}, 'absent')
  const { code, error } = failure(await w.settled(key))
  assert.equal(code, undefined)
  assert.match(error, /^npm (?:error|ERR!)[\s\S]*absent@1\.0\.0/)
})

test('the code of an optional dependency in a git repository runs in neither try', async (t) => {
  const w = await world(t)
  const args = await w.scripted('one')
  const files = { 'cli.js': LAUNCHER, 'mark.cjs': "require('node:fs').writeFileSync(process.env.MARKS + '/' + process.argv[2], '')" }
  w.publish({ name: 'hosted', version: '1.0.0', files, scripts: { prepare: 'node mark.cjs prepare', install: 'node mark.cjs hosted' } })
  w.publish({ name: 'elsewhere', version: '1.0.0', os: ['aix'] })
  await writeFile(w.at('path/npm'), onGitHub(`${w.origin}/hosted/-/hosted-1.0.0.tgz`), { mode: 0o755 })
  const spec = w.publish({ name: 'scripted', version: '1.0.0', bin: 'cli.js', files, scripts: { postinstall: 'node mark.cjs own' }, optionalDependencies: {
    hosted: `github:owner/hosted#${'a'.repeat(40)}`,
    // Missing too, and not worth a word: npm only takes it on its own system.
    elsewhere: '^1.0.0',
  } })
  await w.list({ id: 'scripted', version: '1.0.0', distribution: { npx: { package: spec, args } } })
  await w.add('1.0.0')
  const { scripts, leftOut } = (await w.settled()).install!.current!
  assert.deepEqual([scripts, leftOut], [{ packages: ['scripted@1.0.0'], ran: false }, ['hosted']])
  const { installState, install } = await w.install('1.0.0', { scripts: scripts.packages })
  assert.deepEqual([installState.status, install!.current!.scripts.ran, install!.current!.leftOut, readdirSync(w.at('marks'))], ['idle', true, ['hosted'], ['own']])
})

// `bin` of every npm package of the registry on 25 December 2026, and the file each entry runs.
for (const [name, bin, path] of [
  ['@agentclientprotocol/claude-agent-acp', { 'claude-agent-acp': 'dist/index.js' }, 'dist/index.js'],
  ['@agentclientprotocol/codex-acp', { 'codex-acp': 'dist/index.js' }, 'dist/index.js'],
  ['@augmentcode/auggie', { auggie: 'auggie-v2.mjs' }, 'auggie-v2.mjs'],
  ['cline', { cline: 'bin/cline' }, 'bin/cline'],
  ['@compass-ai/nova', { nova: 'scripts/bin-wrapper.mjs', compass: 'scripts/bin-wrapper.mjs' }, 'scripts/bin-wrapper.mjs'],
  ['deepagents-acp', { 'deepagents-acp': 'dist/cli.js' }, 'dist/cli.js'],
  ['dimcode', { dim: 'bin/dim.mjs', dimcode: 'bin/dim.mjs' }, 'bin/dim.mjs'],
  ['dirac-cli', { dirac: 'dist/cli.mjs' }, 'dist/cli.mjs'],
  ['droid', { droid: 'bin/droid' }, 'bin/droid'],
  ['@github/copilot', { copilot: 'npm-loader.js' }, 'npm-loader.js'],
  ['glm-acp-agent', { 'glm-acp-agent': 'dist/index.js' }, 'dist/index.js'],
  ['@google/gemini-cli', { gemini: 'bundle/gemini.js' }, 'bundle/gemini.js'],
  ['@ibm/bob', { bob: 'dist/bob.js' }, 'dist/bob.js'],
  ['@kilocode/cli', { kilo: 'bin/kilo', kilocode: 'bin/kilo' }, 'bin/kilo'],
  ['@minimax-ai/code-acp', { 'code-acp': 'acp.js' }, 'acp.js'],
  ['@moonshot-ai/kimi-code', { kimi: 'dist/main.mjs' }, 'dist/main.mjs'],
  ['pi-acp', { 'pi-acp': 'dist/index.js' }, 'dist/index.js'],
  ['@qoder-ai/qodercli', { qoder: 'bundle/qoder-npm-dispatcher.cjs', qodercli: 'bundle/qodercli.js' }, 'bundle/qodercli.js'],
  ['@qwen-code/qwen-code', { qwen: 'cli-entry.js' }, 'cli-entry.js'],
  ['@smbcloud/sigit', { sigit: 'lib/index.js' }, 'lib/index.js'],
  ['@tencent-ai/codebuddy-code', { cbc: 'bin/codebuddy', codebuddy: 'bin/codebuddy', 'cbc-prewarm': 'bin/cbc-prewarm', 'codebuddy-code': 'bin/codebuddy', 'codebuddy-lowmem': 'bin/codebuddy-lowmem', 'codebuddy-acp-server': 'bin/codebuddy-acp-server' }, 'bin/codebuddy'],
  ['@xai-official/grok', { grok: 'bin/grok' }, 'bin/grok'],
  // One file under two spellings, and the short form.
  ['@scope/agent', { a: './cli.js', b: 'cli.js' }, 'cli.js'], ['@scope/agent', './cli.js', 'cli.js'],
] as const) test(`the command of ${name} is ${path}`, () => assert.equal(packageCommand(name, bin), path))

test('a command that leaves its package is refused', () => {
  for (const bin of ['../../../outside', '/bin/sh', { agent: '..\\..\\outside' }]) assert.throws(() => packageCommand('agent', bin), { code: 'agent_archive_refused' })
})

/** Records its arguments and its environment, then does what uv does: a tool, and its commands beside it. */
const UV = (log: string) => `#!${process.execPath}
const fs = require('node:fs')
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => /^UV_|^OPENAI|^NODE_ENV$/.test(name)))
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), env, pid: process.pid }) + '\\n')
const spec = process.argv.at(-1)
fs.mkdirSync(process.env.UV_CACHE_DIR, { recursive: true })
if (spec.startsWith('unbuilt') && process.argv.includes('--no-build')) {
  console.error('error: No solution found when resolving dependencies\\n\\nhint: Wheels are required for \`docopt\` because building from source is disabled for all packages (i.e., with \`--no-build\`)')
  process.exit(1)
}
if (spec.startsWith('unbuilt')) console.error('   Building docopt==0.6.2\\n      Built docopt==0.6.2')
if (spec.startsWith('unknown')) {
  console.error('Resolving through ' + process.env.HTTPS_PROXY)
  while (!fs.existsSync(process.env.MARKS + '/heard')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10)
  console.error('error: No answer through ' + process.env.HTTPS_PROXY)
  process.exit(1)
}
fs.mkdirSync(process.env.UV_TOOL_BIN_DIR, { recursive: true })
fs.mkdirSync(process.env.UV_TOOL_DIR + '/tool/bin', { recursive: true })
for (const name of [spec.split('==')[0], ...(spec.startsWith('unbuilt') ? ['other'] : [])]) {
  fs.writeFileSync(process.env.UV_TOOL_DIR + '/tool/bin/' + name, ${JSON.stringify(PROGRAM.toString())}, { mode: 0o755 })
  fs.symlinkSync(process.env.UV_TOOL_DIR + '/tool/bin/' + name, process.env.UV_TOOL_BIN_DIR + '/' + name)
}
`

test('a Python agent installs without a build, all of it in its folder, and names what it would have to build', async (t) => {
  const w = await world(t)
  await writeFile(w.at('path/uv'), UV(w.at('uv.jsonl')), { mode: 0o755 })
  const args = await w.scripted('one')
  await w.list(
    { id: 'scripted', version: '1.0.0', distribution: { uvx: { package: 'scripted@1.0.0', args } } },
    { id: 'unbuilt', version: '1.2.3', distribution: { uvx: { package: 'unbuilt==1.2.3', args } } },
    { id: 'unknown', version: '1.0.0', distribution: { uvx: { package: 'unknown==1.0.0' } } },
  )
  await w.add('1.0.0')
  const { state, install } = await w.settled()
  assert.equal(state, 'ready')
  const { command, run, distribution, sha256, verified, scripts } = install!.current!
  assert.deepEqual({ command, run, distribution, sha256, verified, scripts }, { command: 'bin/scripted', run: 'direct', distribution: 'uvx', sha256: null, verified: true, scripts: { packages: [], ran: false } })
  const folder = w.folder(install!.current!)
  const env = (folder: string) => ({ UV_TOOL_DIR: join(folder, 'tools'), UV_TOOL_BIN_DIR: join(folder, 'bin'), UV_PYTHON_INSTALL_DIR: join(folder, 'python'), UV_CACHE_DIR: join(folder, 'cache') })
  const calls = () => w.written('uv.jsonl').map(({ args, cwd, env }) => ({ args, cwd, env }))
  assert.deepEqual(calls(), [{ args: ['tool', 'install', '--no-build', 'scripted==1.0.0'], cwd: folder, env: env(folder) }])
  assert.deepEqual(readdirSync(folder).sort(), ['.complete', 'bin', 'tools'])

  const { key } = await w.add('1.2.3', {}, 'unbuilt')
  const { code, params } = failure(await w.settled(key))
  assert.deepEqual([code, params], ['agent_build_required', { packages: 'docopt' }])
  assert.deepEqual(w.folders(key), [])
  const built = await w.install('1.2.3', { scripts: ['docopt'] }, key)
  assert.equal(built.state, 'ready')
  assert.deepEqual(built.install!.current!.scripts, { packages: ['docopt@0.6.2'], ran: true })
  assert.equal(built.install!.current!.command, 'bin/unbuilt', 'of two commands, the one named like the package')
  assert.deepEqual(calls().at(-1), { args: ['tool', 'install', 'unbuilt==1.2.3'], cwd: w.folder(built.install!.current!), env: env(w.folder(built.install!.current!)) })

  // The network stops working without the address of a proxy, whose password is no part of what is told.
  process.env.HTTPS_PROXY = 'http://me:hunter2-secret@proxy.example.com'
  t.after(() => { delete process.env.HTTPS_PROXY })
  const unknown = await w.add('1.0.0', {}, 'unknown')
  const told = async () => {
    const { installState } = await w.agent(unknown.key)
    return installState.status === 'running' ? installState.current : null
  }
  for (const end = Date.now() + 60_000; await told() === null; await delay(10)) assert.ok(Date.now() < end, 'uv says nothing')
  assert.equal(await told(), 'Resolving through [redacted]')
  await writeFile(w.at('marks/heard'), '')
  assert.deepEqual(failure(await w.settled(unknown.key)), { status: 'failed', version: '1.0.0', error: 'Resolving through [redacted]\nerror: No answer through [redacted]' })
})

test('a program is opened only when its digest is the one the registry gives', async (t) => {
  const w = await world(t)
  const args = await w.scripted('one')
  const archive = gzipSync(tar({ name: 'bin/agent', body: PROGRAM, mode: 0o644 }))
  // muse-code's ends in a query; the first address leads to another.
  const address = 'https://example.com/download?file=agent&token=abc'
  w.sites.set(address, () => new Response(null, { status: 302, headers: { location: '/real/agent' } }))
  w.sites.set('https://example.com/real/agent', () => new Response(archive))
  const listed = (digest: string, version = '1.0.0') => w.list({ id: 'scripted', version, distribution: { ...program(address, args, { sha256: digest.toUpperCase(), cmd: './bin\\agent', env: { FROM: 'registry' } }), npx: { package: `unused@${version}` } } })

  await listed('0'.repeat(64))
  await w.add('1.0.0', { unverified: true })
  const { code, params } = failure(await w.settled())
  assert.deepEqual([code, params], ['agent_digest_mismatch', { current: sha256(archive), previous: '0'.repeat(64) }])
  assert.deepEqual(w.folders(), [])

  await listed(sha256(archive))
  const { state, install } = await w.install('1.0.0')
  assert.equal(state, 'ready')
  const { directory, ...installed } = install!.current!
  assert.deepEqual(installed, {
    version: '1.0.0', distribution: 'binary', command: 'program/bin/agent', run: 'direct', nodeArgs: [], args, env: { FROM: 'registry' },
    sha256: sha256(archive), verified: true, consent: null, scripts: { packages: [], ran: false }, leftOut: [],
  })
  assert.deepEqual(readdirSync(join(w.root, directory)).sort(), ['.complete', 'program'])
  assert.deepEqual(w.written('npm.jsonl'), [])
  // The requests say nothing of this server, and no redirection is followed unseen.
  for (const { headers, redirect } of w.asked.filter(({ address }) => address.startsWith('https://example.com/'))) assert.deepEqual([headers, redirect], [{ 'user-agent': 'acp-client', 'accept-encoding': 'identity' }, 'manual'])
})

test('a program nobody vouches for takes a consent for each version, and another one when its file changed', async (t) => {
  const w = await world(t)
  const args = await w.scripted('one')
  let served = PROGRAM
  const address = 'https://example.com/agent'
  for (const site of [address, 'https://example.com/moved']) w.sites.set(site, () => new Response(served))
  const listed = (version: string, from = address) => w.list({ id: 'scripted', version, distribution: program(from, args) })
  await listed('1.0.0')
  const entry = { source: 'registry', registryId: 'scripted', ...await w.read('1.0.0') }
  assert.equal((await w.refusal('POST', '/api/acp-agents', { ...entry, secrets: { KEY: 'value' } })).refused, '409 agent_consent_required')
  assert.deepEqual([(await w.call<AcpAgentListDto>('GET', '/api/acp-agents')).body.agents, w.secrets.has('KEY')], [[], false], 'a refusal stored something')

  await w.add('1.0.0', { unverified: true })
  const first = (await w.settled()).install!.current!
  assert.deepEqual([first.verified, first.sha256, first.consent!.userId, Date.now() - first.consent!.at < 60_000], [false, sha256(PROGRAM), 'admin', true])
  // Again for the same version, and for the next one.
  assert.equal((await w.refusal('POST', `/api/acp-agents/${KEY}/install`, await w.read('1.0.0'))).refused, '409 agent_consent_required')
  assert.equal((await w.install('1.0.0', { unverified: true })).installState.status, 'idle')
  // And when it now comes from elsewhere than whoever agreed was told.
  const accepted = { ...await w.read('1.0.0'), unverified: true }
  await listed('1.0.0', 'https://example.com/moved')
  assert.equal((await w.refusal('POST', `/api/acp-agents/${KEY}/install`, accepted)).refused, '409 agent_registry_entry_changed')
  await listed('1.0.0')

  served = Buffer.concat([PROGRAM, Buffer.from('# changed\n')])
  const changed = { current: sha256(served), previous: sha256(PROGRAM) }
  for (const acceptDigest of [undefined, sha256(PROGRAM)]) {
    const { code, params, error } = failure(await w.install('1.0.0', { unverified: true, acceptDigest }))
    assert.deepEqual([code, params], ['agent_digest_changed', changed])
    assert.ok(error.includes(changed.current) && error.includes(changed.previous))
  }
  assert.equal((await w.agent()).install!.current!.sha256, changed.previous)
  const { installState, install } = await w.install('1.0.0', { unverified: true, acceptDigest: changed.current })
  assert.deepEqual([installState.status, install!.current!.sha256], ['idle', changed.current])

  await listed('1.1.0')
  assert.equal((await w.refusal('POST', `/api/acp-agents/${KEY}/install`, await w.read('1.1.0'))).refused, '409 agent_consent_required')
  // Of a new version, another file is what one expects.
  served = PROGRAM
  assert.equal((await w.install('1.1.0', { unverified: true })).installState.status, 'idle')
})

test('what installs is what was read, whoever vouches for it, and an entry is added once', async (t) => {
  const w = await world(t)
  const args = await w.scripted('one')
  const npm = (name: string, more: string[] = []) => ({ npx: { package: `${name}@1.0.0`, args: [...args, ...more] } })
  for (const name of ['good', 'other']) w.publish({ name, version: '1.0.0', bin: 'cli.js', files: { 'cli.js': LAUNCHER } })
  const listed = (fields: object = {}) => w.list({ id: 'scripted', version: '1.0.0', distribution: npm('good'), ...fields })
  // An agent somebody typed the command of has the key this entry would get.
  await w.call('POST', '/api/acp-agents', { source: 'command', name: 'Scripted', launch: { command: process.execPath, args: [FIXTURE, ...args] } })
  await listed()
  const entry = { source: 'registry', registryId: 'scripted', ...await w.read('1.0.0') }

  // Of the same version, npm would verify another package as well as the one that was read.
  for (const fields of [{ distribution: npm('other') }, { distribution: npm('good', ['--more']) }, { authors: ['Someone', 'Else'] }]) {
    await listed(fields)
    assert.equal((await w.refusal('POST', '/api/acp-agents', entry)).refused, '409 agent_registry_entry_changed')
  }
  assert.deepEqual([(await w.agent('acp-scripted-2')) ?? null, w.written('npm.jsonl')], [null, []])

  await listed()
  assert.equal((await w.add('1.0.0')).key, 'acp-scripted-2')
  // From another tab, or because the answer never came.
  assert.deepEqual(await w.refusal('POST', '/api/acp-agents', entry), { refused: '409 agent_already_added', params: { agent: 'Scripted', key: 'acp-scripted-2' } })
  assert.equal((await w.settled('acp-scripted-2')).state, 'ready')
  assert.equal((await w.call('DELETE', '/api/acp-agents/acp-scripted-2')).status, 204)
  assert.deepEqual(await w.refusal('POST', '/api/acp-agents', entry), {
    refused: '409 agent_restorable', params: { agent: 'Scripted', key: 'acp-scripted-2', conversations: 0, tokens: 0, schedules: 0 },
  })
  assert.equal((await w.add('1.0.0', { asNew: true })).key, 'acp-scripted-3')
  assert.equal((await w.refusal('POST', '/api/acp-agents', entry)).refused, '409 agent_already_added')
  assert.equal((await w.settled('acp-scripted-3')).state, 'ready')
})

test('a download stays in HTTPS, is not followed for ever, and is not kept when it is too heavy or missing', async (t) => {
  const w = await world(t)
  const sites: [string, () => Response, string | undefined, RegExp][] = [
    ['http', () => new Response(null, { status: 301, headers: { location: 'http://example.com/agent' } }), 'agent_archive_refused', /out of HTTPS, to example\.com/],
    ['loop', () => new Response(null, { status: 302, headers: { location: 'https://example.com/loop' } }), 'agent_archive_refused', /more than 5 times/],
    // Whatever size it announced.
    ['heavy', () => new Response(new ReadableStream({ pull: (stream) => stream.enqueue(new Uint8Array(601 * 1024 ** 2)) }), { headers: { 'content-length': '12' } }), 'agent_archive_refused', /more than 600 MB/],
    ['missing', () => new Response('Not found', { status: 404 }), undefined, /HTTP 404/],
    // Opened on the way, it is another file than the one of its checksum.
    ['encoded', () => new Response(gzipSync(PROGRAM), { headers: { 'content-encoding': 'gzip' } }), 'agent_archive_refused', /example\.com sends it compressed \(gzip\)/],
    ['cut', () => { throw new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED') }) }, undefined, /example\.com cannot be reached: connect ECONNREFUSED/],
    ['page', () => new Response('<!doctype html>'), 'agent_archive_refused', /neither an archive nor a program/],
  ]
  await w.list(...sites.map(([id]) => ({ id, version: '1.0.0', distribution: program(`https://example.com/${id}`, []) })))
  for (const [id, answer, code, message] of sites) {
    w.sites.set(`https://example.com/${id}`, answer)
    const { key } = await w.add('1.0.0', { unverified: true }, id)
    const failed = failure(await w.settled(key))
    assert.equal(failed.code, code)
    assert.match(failed.error, message)
    assert.deepEqual(w.folders(key), [])
  }
  assert.equal(w.asked.filter(({ address }) => address === 'https://example.com/loop').length, 6)
})

test('an update that does worse than the version in use does not take its place', async (t) => {
  const w = await world(t)
  const good = await w.scripted('good')
  const versions: [string, string[]][] = [
    ['1.0.0', good], ['1.1.0', await w.scripted('signed-out', { signIn: { error: { code: -32000, message: 'Sign in first' } } })],
    ['1.2.0', await w.scripted('broken', { stderr: 'out of order', exit: 3 })], ['1.3.0', await w.scripted('other', { initialize: { protocolVersion: 2 } })], ['2.0.0', good],
  ]
  const listed = (index: number) => w.list({ id: 'scripted', version: versions[index]![0], description: `Version ${versions[index]![0]}`, distribution: { npx: { package: w.publish({ name: 'scripted', version: versions[index]![0], bin: 'cli.js', files: { 'cli.js': LAUNCHER } }), args: versions[index]![1] } } })
  await listed(0)
  await w.add('1.0.0')
  const before = await w.settled()
  assert.deepEqual([before.state, before.update], ['ready', null])
  // All of it, but why the last installation failed.
  const row = () => {
    const { install, ...rest } = w.db.select().from(acpAgents).where(eq(acpAgents.key, KEY)).get()!
    return { ...rest, install: { ...JSON.parse(install!) as object, failure: null } }
  }
  const stored = row()
  for (const [index, reason] of [[1, /^It asks for a sign-in\.$/], [2, /.+/], [3, /version/]] as const) {
    const [version] = versions[index]!
    await listed(index)
    assert.deepEqual((await w.agent()).update, { version })
    const after = await w.install(version)
    const { code, params } = failure(after)
    assert.equal(code, 'agent_update_refused')
    assert.equal(params!.version, version)
    assert.match(String(params!.reason), reason)
    assert.deepEqual([row(), after.state, w.folders().length], [stored, 'ready', 1], 'something changed all the same')
  }
  await listed(4)
  const updated = await w.install('2.0.0')
  assert.deepEqual([updated.state, updated.update, updated.description, updated.install!.current!.version, updated.install!.previous!.version], ['ready', null, 'Version 2.0.0', '2.0.0', '1.0.0'])
  assert.deepEqual(w.released, [KEY, KEY], 'idle sessions still run the former version')
  assert.deepEqual(readdirSync(join(w.root, '.check')), [KEY].filter((key) => existsSync(join(w.root, '.check', key))))
})

test('a session keeps the folder it runs from, and going back finds the former version again', async (t) => {
  const w = await world(t)
  const args = await w.scripted('one')
  const spec = w.publish({ name: 'scripted', version: '1.0.0', bin: 'cli.js', files: { 'cli.js': LAUNCHER } })
  await w.list({ id: 'scripted', version: '1.0.0', distribution: { npx: { package: spec, args } } })
  await w.add('1.0.0')
  const first = (await w.settled()).install!.current!
  assert.equal((await w.refusal('POST', `/api/acp-agents/${KEY}/rollback`)).refused, '409 agent_no_previous_version')

  const { command, args: launched } = w.launched()
  const session = spawn(command, launched, { stdio: ['pipe', 'pipe', 'ignore'] })
  killAfter(t, session.pid!)
  t.after(() => session.kill())
  await once(session, 'spawn')
  w.outdated.add(KEY)
  const second = (await w.install('1.0.0')).install!
  assert.notEqual(second.current!.directory, first.directory)
  assert.deepEqual(second.previous, first)
  assert.ok(running(session.pid!) && existsSync(launched.at(-args.length - 1)!), 'the session lost its files')

  const back = await w.call<{ agent: AcpAgentDto }>('POST', `/api/acp-agents/${KEY}/rollback`)
  assert.deepEqual([back.status, back.body.agent.install], [200, { registryId: 'scripted', current: first, previous: second.current }])
  assert.deepEqual(w.launched().args, launched)
  await w.agents.check(KEY)
  assert.equal((await w.agent()).state, 'ready')

  // Of the two that are left, the one before goes, once nothing can run from it any more: neither a session, nor a check, nor a sign-in.
  const third = (await w.install('1.0.0')).install!
  assert.deepEqual(third.previous, first)
  const kept = async (why: string) => {
    await delay(1_500)
    assert.equal(w.folders().length, 3, why)
  }
  await kept('deleted while a session may run from it')
  const signIns = w.agents.signInsOf(KEY)
  const { startedAt } = signIns.start(KEY, { methodId: '', refused: null, program: (_cwd, signal) => ({ ended: once(signal, 'abort').then(() => {}), view: () => ({ screen: null, url: null, code: null }) }), check: () => w.agents.check(KEY) })
  w.outdated.clear()
  await kept('deleted while a sign-in may run from it')
  await w.scripted('one', { delay: 3_000 })
  const check = w.agents.check(KEY)
  await signIns.cancel(KEY, startedAt)
  await kept('deleted while a check may run from it')
  await check
  await until(() => w.folders().length === 2, 'the installation nothing names stays')
  assert.deepEqual(w.folders().map((name) => `${KEY}/${name}`).sort(), [first.directory, third.current!.directory].sort())
  session.stdin.end()
  await once(session, 'exit')

  // One whose folder is not whole is no version to go back to, nor one to keep.
  await rm(join(w.folder(first), '.complete'))
  assert.equal((await w.refusal('POST', `/api/acp-agents/${KEY}/rollback`)).refused, '409 agent_no_previous_version')
  await writeFile(join(w.folder(first), '.complete'), '')
  await rm(join(w.folder(third.current!), '.complete'))
  await w.scripted('one')
  assert.deepEqual((await w.install('1.0.0')).install!.previous, first)
})

test('an installation can be waited for, stopped, and not taken by another change', async (t) => {
  const w = await world(t)
  const args = await w.scripted('one')
  // An npm that says who it is, then lasts, with a program of its own that ignores the first signal.
  await writeFile(w.at('path/npm'), `#!/bin/sh\necho $$ > "$MARKS/npm.new"\nsh -c 'trap "" TERM; echo $$ > "$MARKS/child"; while :; do sleep 1; done' &\nmv "$MARKS/npm.new" "$MARKS/npm"\nwait\n`, { mode: 0o755 })
  const spec = w.publish({ name: 'scripted', version: '1.0.0', bin: 'cli.js', files: { 'cli.js': LAUNCHER } })
  await w.list({ id: 'scripted', version: '1.0.0', distribution: { npx: { package: spec, args } } }, { id: 'other', version: '1.0.0', distribution: { npx: { package: spec, args } } })
  const pids = async () => {
    const found = await writtenPids(w.at('marks'), ['npm', 'child'])
    killAfter(t, ...found)
    return found
  }
  const started = async (key: AcpAgentKey) => (await w.agent(key)).installState.status

  await w.add('1.0.0')
  const first = await pids()
  assert.equal((await w.agent()).state, 'installing')
  assert.deepEqual(await w.refusal('POST', `/api/acp-agents/${KEY}/install`, await w.read('1.0.0')), { refused: '409 install_in_progress', params: { label: 'Scripted' } })
  assert.equal((await w.refusal('DELETE', `/api/acp-agents/${KEY}`)).refused, '409 agent_busy')
  assert.equal((await w.refusal('POST', `/api/acp-agents/${KEY}/rollback`)).refused, '409 agent_busy')

  // One at a time: the other waits, and can be called off at once.
  await w.add('1.0.0', {}, 'other')
  assert.deepEqual((await w.agent('acp-other')).installState, { status: 'queued', version: '1.0.0', reason: 'installation' })
  assert.equal((await w.refusal('DELETE', '/api/acp-agents/acp-other')).refused, '409 agent_busy')
  assert.equal((await w.call('DELETE', '/api/acp-agents/acp-other/install')).status, 204)
  assert.deepEqual([await started('acp-other'), (await w.agent('acp-other')).state], ['idle', 'not_installed'])
  assert.equal((await w.call('DELETE', '/api/acp-agents/acp-other')).status, 204)

  assert.equal((await w.call('DELETE', `/api/acp-agents/${KEY}/install`)).status, 204)
  assert.deepEqual([(await w.agent()).state, (await w.agent()).installState, w.folders()], ['not_installed', { status: 'idle' }, []])
  assert.deepEqual(first.filter(running), [], 'npm or what it started outlived the installation')
  // None to stop is no error.
  assert.equal((await w.call('DELETE', `/api/acp-agents/${KEY}/install`)).status, 204)

  // Turning the agent off stops it, and nothing installs an agent that is off.
  for (const file of ['npm', 'child']) await rm(w.at('marks', file))
  await w.call('POST', `/api/acp-agents/${KEY}/install`, await w.read('1.0.0'))
  const second = await pids()
  await w.call('PATCH', `/api/acp-agents/${KEY}`, { enabled: false })
  await until(() => w.folders().length === 0, 'the installation goes on')
  assert.ok((await Promise.all(second.map((pid) => goneWithin(pid)))).every(Boolean))
  assert.equal((await w.refusal('POST', `/api/acp-agents/${KEY}/install`, await w.read('1.0.0'))).refused, '409 agent_disabled')
  await w.call('PATCH', `/api/acp-agents/${KEY}`, { enabled: true })

  // So does the end of the server.
  for (const file of ['npm', 'child']) await rm(w.at('marks', file))
  await w.call('POST', `/api/acp-agents/${KEY}/install`, await w.read('1.0.0'))
  const third = await pids()
  await w.agents.close()
  assert.deepEqual([third.filter(running), w.folders()], [[], []])
  // The next one says so, until another installation is asked for or called off.
  const next = new AcpAgents((w.agents as unknown as { deps: AcpAgentsDeps }).deps)
  t.after(() => next.close())
  const stateOf = () => next.toDto(next.list()[0]!).installState
  assert.deepEqual(stateOf(), { status: 'failed', version: '1.0.0', error: 'The server stopped during this installation.', code: 'agent_install_interrupted' })
  for (const file of ['npm', 'child']) await rm(w.at('marks', file))
  await next.install(KEY, { ...await w.read('1.0.0'), unverified: false, scripts: [] }, 'admin')
  await pids()
  assert.equal(stateOf().status, 'running')
  await next.cancelInstall(KEY)
  assert.deepEqual(stateOf(), { status: 'idle' })
})

test('an edit during an installation is checked with it, and a removal then a restoration start afresh', async (t) => {
  const w = await world(t)
  const args = await w.scripted('one', { env: ['MODEL'], delay: 300 })
  const spec = w.publish({ name: 'scripted', version: '1.0.0', bin: 'cli.js', files: { 'cli.js': LAUNCHER } })
  await w.list({ id: 'scripted', version: '1.0.0', distribution: { npx: { package: spec, args } } }, { id: 'goose', version: '1.0.0', distribution: { npx: { package: spec, args } } }, { id: 'claude-acp', version: '1.0.0', distribution: { npx: { package: spec, args } } })
  const { launch } = await w.add('1.0.0')
  const checks = () => traceIn(w.at('one')).flatMap(({ launch }) => launch ? [launch.env.MODEL] : [])
  await until(() => checks().length === 1, 'checked')
  await w.call('PATCH', `/api/acp-agents/${KEY}`, { launch: { ...launch, env: { MODEL: 'large' } } })
  const { state, handshake } = await w.settled()
  assert.deepEqual([checks(), state, handshake!.revision], [[null, 'large'], 'ready', 3])

  assert.equal((await w.call('DELETE', `/api/acp-agents/${KEY}`)).status, 204)
  // What restores it is still known.
  assert.deepEqual((await w.call<AcpAgentListDto>('GET', '/api/acp-agents')).body.removed.map(({ key, registryId }) => [key, registryId]), [[KEY, 'scripted']])
  const entry = { source: 'registry', registryId: 'scripted', ...await w.read('1.0.0') }
  assert.equal((await w.refusal('POST', '/api/acp-agents', entry)).refused, '409 agent_restorable')
  assert.equal((await w.refusal('POST', `/api/acp-agents/${KEY}/restore`, { ...entry, version: '0.9.0' })).refused, '404 agent_registry_entry_unknown')
  assert.equal((await w.call('POST', `/api/acp-agents/${KEY}/restore`, entry)).status, 202)
  assert.equal((await w.settled()).state, 'ready')

  assert.equal((await w.refusal('POST', '/api/acp-agents', { ...entry, registryId: 'nobody' })).refused, '404 agent_registry_entry_unknown')
  assert.equal((await w.refusal('POST', `/api/acp-agents/${KEY}/install`, { version: '1.0.1', fingerprint: '' })).refused, '404 agent_registry_entry_unknown')
  // One of the six under another name, and an agent somebody typed the command of.
  assert.equal((await w.refusal('POST', '/api/acp-agents', { ...entry, registryId: 'claude-acp' })).refused, '400 validation_failed')
  await w.add('1.0.0', { launch: { env: { TOKEN: '{{secret.T}}' } }, secrets: { T: 'typed' } }, 'goose')
  assert.equal(w.secrets.has('T'), true)
  await w.settled('acp-goose')
  await w.list({ id: 'goose', version: '2.0.0', distribution: { npx: { package: 'absent@2.0.0' } } })
  const { installState: failed } = await w.install('2.0.0', {}, 'acp-goose')
  // As the next start of the server reads it, too.
  const next = new AcpAgents((w.agents as unknown as { deps: AcpAgentsDeps }).deps)
  t.after(() => next.close())
  assert.deepEqual([failed.status, next.toDto(next.list().find(({ key }) => key === 'acp-goose')!).installState], ['failed', failed])
  await w.call('DELETE', '/api/acp-agents/acp-goose')
  const restored = await w.call<{ agent: AcpAgentDto }>('POST', '/api/acp-agents/acp-goose/restore', { source: 'command', name: 'Goose', launch: { command: process.execPath } })
  assert.deepEqual(restored.body.agent.installState, { status: 'idle' }, 'a failure of the former one')
  assert.equal((await w.refusal('POST', '/api/acp-agents/acp-goose/install', { version: '1.0.0', fingerprint: '' })).refused, '400 validation_failed')
})

test('an agent whose files are gone is told as not installed, and installs again', async (t) => {
  const w = await world(t)
  const args = await w.scripted('one')
  w.sites.set('https://example.com/agent', () => new Response(PROGRAM))
  const listed = (version: string) => w.list({ id: 'scripted', version, distribution: program('https://example.com/agent', args, { sha256: sha256(PROGRAM) }) })
  await listed('1.0.0')
  await w.add('1.0.0')
  const { install } = await w.settled()
  await listed('1.1.0')
  const both = await w.install('1.1.0')
  assert.deepEqual([both.install!.current!.version, both.install!.previous], ['1.1.0', install!.current])

  // As after a restoration of the database alone (docs/install.md).
  await listed('1.2.0')
  await rm(join(w.root, KEY), { recursive: true })
  const gone = await w.agent()
  assert.deepEqual([gone.state, gone.install, gone.installState, gone.update], ['not_installed', { registryId: 'scripted', current: null, previous: null }, { status: 'idle' }, null])
  const again = await w.install('1.2.0')
  assert.deepEqual([again.state, again.install!.current!.version], ['ready', '1.2.0'])
})

test('nothing is installed on a disk that is nearly full', async (t) => {
  const w = await world(t)
  const GB = 1024 ** 3
  const signal = new AbortController().signal
  let free = 2 * GB - 1
  const installer = new AcpInstaller(w.root, async () => free)
  t.after(() => installer.close())
  const order = (archive: string) => ({ version: '1.0.0', way: { kind: 'binary' as const, verified: false, archive, cmd: 'agent', args: [], env: {} }, passEnv: [], knownDigest: null, scripts: [] })
  w.sites.set('https://example.com/agent', () => new Response(PROGRAM))
  await assert.rejects(installer.install(KEY, order('https://example.com/agent'), signal, () => {}), { code: 'agent_disk_full' })
  assert.equal(w.asked.length, 0, 'something was downloaded')
  // It fills while the installation goes on, whoever fills it.
  free = 3 * GB
  w.sites.set('https://example.com/endless', () => new Response(new ReadableStream({ pull: async (stream) => { await delay(20); stream.enqueue(new Uint8Array(1024)) } })))
  const filling = installer.install(KEY, order('https://example.com/endless'), signal, () => {})
  await until(() => w.asked.length === 1, 'downloading')
  free = GB
  await assert.rejects(filling, { code: 'agent_disk_full' })
  assert.deepEqual(w.folders(), [])
  free = 2 * GB
  assert.equal((await installer.install(KEY, order('https://example.com/agent'), signal, () => {})).command, 'program/agent')
})

test('an installation that lasts too long ends, whatever it waits for', async (t) => {
  const w = await world(t)
  const installer = new AcpInstaller(w.root, undefined, 300)
  t.after(() => installer.close())
  w.sites.set('https://example.com/endless', () => new Response(new ReadableStream({ pull: async (stream) => { await delay(20); stream.enqueue(new Uint8Array(1024)) } })))
  const way = { kind: 'binary' as const, verified: false, archive: 'https://example.com/endless', cmd: 'agent', args: [], env: {} }
  const failures: string[] = []
  installer.start(KEY, '1.0.0', async (signal, progress) => { await installer.install(KEY, { version: '1.0.0', way, passEnv: [], knownDigest: null, scripts: [] }, signal, progress) }, ({ error }) => failures.push(error))
  await until(() => !installer.busy(KEY), 'it goes on')
  assert.equal(failures.length, 1)
  assert.match(failures[0]!, /timeout/)
  assert.deepEqual(w.folders(), [])
})

test('a start sweeps what the former process left, and no deletion leaves the folder of its agent', async (t) => {
  const w = await world(t)
  const outside = w.at('outside')
  const make = async (...folders: string[]) => { for (const folder of folders) await mkdir(folder, { recursive: true }) }
  const installed = (directory: string): AcpInstalledVersion => ({ version: '1.0.0', distribution: 'binary', directory, command: 'agent', run: 'direct', nodeArgs: [], args: [], env: {}, sha256: null, verified: true, consent: null, scripts: { packages: [], ran: false }, leftOut: [] })
  const row = (key: AcpAgentKey, install: string | null) => ({ key, name: key, source: 'registry' as const, launch: '{"command":""}', install, createdAt: 1, updatedAt: 1 })
  w.db.insert(acpAgents).values([
    row(KEY, JSON.stringify({ registryId: 'scripted', current: installed(`${KEY}/current`), previous: installed(`${KEY}/previous`) })),
    row('acp-newer', '{"written":"by a newer version"}'),
    { ...row('acp-removed', null), launch: '{}', removedAt: 1 },
  ]).run()
  const folders = [`${KEY}/current`, `${KEY}/previous`, `${KEY}/interrupted`, 'acp-newer/any', 'acp-removed/left', 'acp-unknown/left', `.check/${KEY}`, '.check/acp-removed', '.check/9d1c'].map((folder) => join(w.root, folder))
  await make(...folders, outside)
  await symlink(outside, join(w.root, KEY, 'link'))
  await writeFile(join(w.root, 'registry.json'), '{}')

  const agents = new AcpAgents({ ...(w.agents as unknown as { deps: AcpAgentsDeps }).deps })
  t.after(() => agents.close())
  // Whole, but for the last thing an installation writes.
  await writeFile(join(w.root, KEY, 'current/agent'), '', { mode: 0o755 })
  const state = () => agents.state(agents.list().find(({ key }) => key === KEY)!)
  assert.equal(state(), 'not_installed')
  await writeFile(join(w.root, KEY, 'current/.complete'), '')
  assert.equal(state(), 'unchecked')

  agents.start()
  const left = () => folders.filter((folder) => existsSync(folder)).map((folder) => folder.slice(w.root.length + 1))
  await until(() => left().length === 4, 'swept')
  assert.deepEqual(left(), [`${KEY}/current`, `${KEY}/previous`, 'acp-newer/any', `.check/${KEY}`])
  assert.ok(existsSync(outside) && existsSync(join(w.root, 'registry.json')))

  // A row can hold anything, and a link can stand anywhere.
  const installer = new AcpInstaller(w.root)
  await make(join(w.root, 'acp-kimi/one'), join(outside, 'one'))
  await symlink(outside, join(w.root, 'acp-linked'))
  for (const [key, directory] of [
    [KEY, `${KEY}/../acp-kimi/one`], [KEY, 'acp-kimi/one'], [KEY, KEY], [KEY, '.'], [KEY, '..'], [KEY, `../../${outside}`], [KEY, `${KEY}/link`], ['acp-linked', 'acp-linked/one'], [KEY, `${KEY}/missing`],
  ] as const) await installer.delete(key, directory)
  assert.deepEqual([join(w.root, 'acp-kimi/one'), join(outside, 'one'), join(w.root, KEY, 'current')].map((folder) => existsSync(folder)), [true, true, true])
  await installer.delete(KEY, `${KEY}/current`)
  assert.ok(!existsSync(join(w.root, KEY, 'current')))
})

test('the plan says what would be installed, from where, and the Node it wants', async (t) => {
  const w = await world(t)
  const binary = (fields: object = {}) => program('https://example.com/a.tar.gz?token=x', [], fields)
  await writeFile(w.at('path/uv'), UV(w.at('uv.jsonl')), { mode: 0o755 })
  const npm = (name: string, engines?: { node: string }) => ({ npx: { package: w.publish({ name, version: '1.0.0', bin: 'cli.js', ...(engines && { engines }) }) } })
  const entries = Object.entries({
    met: npm('met', { node: '>=20' }), unmet: npm('@scope/unmet', { node: '>=99.15.0' }), silent: npm('silent'), odd: npm('odd', { node: 'the last one' }),
    verified: binary({ sha256: '0'.repeat(64) }), unverified: binary(), python: { uvx: { package: 'python==1.0.0' } }, elsewhere: { binary: { 'plan9-mips': { archive: 'https://example.com/a', cmd: 'a' } } }, gone: { npx: { package: 'gone@1.0.0' } },
  }).map(([id, distribution]) => ({ id, version: '1.0.0', distribution }))
  await w.list(...entries)
  const plan = async (id: string) => {
    const { fingerprint, ...said } = (await w.call<AcpInstallPlanDto>('GET', `/api/acp-registry/${id}/plan`)).body
    assert.equal(fingerprint, (await w.read('1.0.0', id)).fingerprint)
    return said
  }
  const common = { version: '1.0.0', authors: ['Somebody', 'Else'], node: null }
  const present = process.versions.node
  assert.deepEqual(await Promise.all(['met', 'unmet', 'silent', 'odd'].map(plan)), [
    { ...common, kind: 'npx', verified: true, from: `met@1.0.0 (${w.origin})` },
    { ...common, kind: 'npx', verified: true, from: `@scope/unmet@1.0.0 (${w.origin})`, node: { required: '>=99.15.0', present } },
    { ...common, kind: 'npx', verified: true, from: `silent@1.0.0 (${w.origin})` }, { ...common, kind: 'npx', verified: true, from: `odd@1.0.0 (${w.origin})` },
  ])
  assert.deepEqual(await plan('verified'), { ...common, kind: 'binary', verified: true, from: 'https://example.com/a.tar.gz?token=x' })
  assert.deepEqual(await plan('unverified'), { ...common, kind: 'binary', verified: false, from: 'https://example.com/a.tar.gz?token=x' })
  assert.deepEqual(await plan('python'), { ...common, kind: 'uvx', verified: true, from: 'python==1.0.0 (https://pypi.org)' })
  process.env.UV_DEFAULT_INDEX = 'corp=https://mirror.example.com/simple'
  t.after(() => { delete process.env.UV_DEFAULT_INDEX })
  assert.equal((await plan('python')).from, 'python==1.0.0 (https://mirror.example.com)')

  const refused = async (id: string) => (await w.refusal('GET', `/api/acp-registry/${id}/plan`)).refused
  assert.deepEqual([await refused('nobody'), await refused('elsewhere'), await refused('gone')], ['404 agent_registry_entry_unknown', '400 validation_failed', '502 agent_registry_unavailable'])
  assert.deepEqual([readdirSync(w.at('home')), readdirSync(join(w.root, '.check'))], [[], []])
  assert.deepEqual([w.written('uv.jsonl'), w.asked.filter(({ address }) => address !== REGISTRY)], [[], []], 'a plan installed something')
})

test('the registry is read once a day while one of its agents is there, and tells of an update', async (t) => {
  const w = await world(t)
  const args = await w.scripted('one')
  const reads = () => w.asked.filter(({ address }) => address === REGISTRY).length
  w.sites.set('https://example.com/agent', () => new Response(PROGRAM))
  const listed = (version: string) => w.list({ id: 'scripted', version, distribution: program('https://example.com/agent', args, { sha256: sha256(PROGRAM) }) })
  await listed('2026.01.05')

  const DAY = 24 * 60 * 60_000
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.now() })
  t.after(() => t.mock.timers.reset())
  const later = async (ms: number) => { t.mock.timers.tick(ms); await delay(50); return reads() }
  const { deps } = w.agents as unknown as { deps: AcpAgentsDeps }
  const empty = new AcpAgents(deps)
  t.after(() => empty.close())
  empty.start()
  assert.equal(await later(3 * DAY), 1, 'nobody asked for the registry')

  await w.call('GET', '/api/acp-registry?refresh=1')
  await w.add('2026.01.05')
  await w.settled()
  assert.equal((await w.agent()).update, null)
  // An older one, one nobody can compare, and another build of the same, which is one to come.
  for (const [version, update] of [['2025.12.30', null], [`${'9'.repeat(40)}.0.0`, null], ['2026.01.05+2', { version: '2026.01.05+2' }], ['2026.02.05', { version: '2026.02.05' }]] as const) {
    await listed(version)
    assert.deepEqual((await w.agent()).update, update, version)
  }

  const agents = new AcpAgents(deps)
  t.after(() => agents.close())
  const former = reads()
  agents.start()
  assert.deepEqual([await later(0), await later(DAY / 2)], [former, former])
  assert.equal(await later(DAY / 2 + 60 * 60_000), former + 1)
  assert.equal(await later(60 * 60_000), former + 1)
})
