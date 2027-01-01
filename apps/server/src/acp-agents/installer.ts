import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream, existsSync, readdirSync } from 'node:fs'
import { mkdir, readdir, readFile, realpath, rm, stat, statfs, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { AcpAgentKey, AcpInstalledVersion, AcpInstallPlanDto, CliInstallStateDto, InstallAcpAgentBody } from '@sillage/protocol'
import semver from 'semver'
import { inheritedEnv } from '../agents/acp/generic/launch-env.js'
import { redactor } from '../agents/acp/generic/redact.js'
import { resolveBinary } from '../agents/cli-binary.js'
import { failedInstall, type FailedInstall } from '../agents/cli-install.js'
import { MAX_ERROR_CHARS, runInstaller, runNpm, type OwnedRun } from '../agents/npm-run.js'
import { DomainError } from '../errors.js'
import { subsystemLogger } from '../logging/logger.js'
import { archiveRefused, insidePath, realInside, runnerOf, unpack } from './archive.js'
import { fingerprintOf, type InstallWay, type RegistryEntry } from './registry.js'

/** Written last: a folder without it is an installation that was interrupted. */
const COMPLETE = '.complete'

/** The heaviest program of the registry weighs 575 MB. */
const MAX_DOWNLOAD_BYTES = 600 * 1024 ** 2
const MAX_REDIRECTIONS = 5
/** For the whole of it: a server may send one byte a minute. */
const TIMEOUT_MS = 30 * 60_000

/** Left to the conversations, which stop with the disk. */
const MIN_FREE_BYTES = 2 * 1024 ** 3
const DISK_POLL_MS = 500

const MB = 1024 ** 2

const packageRefused = (reason: string) =>
  new DomainError('agent_package_refused', `Sillage refused this package, and installed nothing. ${reason}`, { params: { reason } })

const buildRequired = (names: readonly string[]) => {
  const packages = names.join(', ')
  return new DomainError('agent_build_required', `Installing this version runs code of ${packages}. Nothing was installed.`, { params: { packages } })
}

/** What an installation takes. */
export interface InstallOrder extends Pick<InstallAcpAgentBody, 'acceptDigest' | 'scripts'> {
  version: string
  /** Chosen before it starts, with whoever asked: it may take their consent. */
  way: InstallWay
  /** Names passed through although they look like secrets. */
  passEnv: readonly string[]
  /** Digest of a former installation of the same version. */
  knownDigest: string | null
}

export type Installed = Omit<AcpInstalledVersion, 'consent'>

/** What the way of installing decides; the rest is the registry's or read from the file. */
type Placed = Pick<AcpInstalledVersion, 'command' | 'sha256' | 'scripts' | 'leftOut'>

/** Says what is being done, in a few characters. */
type Progress = (current: string, stage?: 'scripts') => void
/** The same for its screen, which gets nothing of a check but that it goes on. */
type Shown = (current: string | null, stage?: (CliInstallStateDto & { status: 'running' })['stage']) => void

interface Job {
  stop: AbortController
  /** Its programs have left and its folder is gone, or in use; never rejects. */
  ended: Promise<void>
}

const freeBytesOf = async (folder: string) => {
  const { bavail, bsize } = await statfs(folder)
  return bavail * bsize
}

/**
 * Installs what the registry lists (docs/ACP-AGENTS.md), one agent at a time. Each installation has a
 * folder of its own under the agent's, whose name owes nothing to the registry: a session may still run
 * from the former one.
 */
export class AcpInstaller {
  private readonly states = new Map<AcpAgentKey, CliInstallStateDto>()
  private readonly jobs = new Map<AcpAgentKey, Job>()
  private queue: Promise<void> = Promise.resolve()

  constructor(private readonly root: string, private readonly freeBytes = freeBytesOf, private readonly timeoutMs = TIMEOUT_MS) {}

  state(key: AcpAgentKey): CliInstallStateDto {
    return this.states.get(key) ?? { status: 'idle' }
  }

  /** One waits, runs, or was cancelled and is not over. */
  busy(key: AcpAgentKey): boolean {
    return this.jobs.has(key)
  }

  /** Queues `run`, which installs `version` and puts it in place. `onFailed` is not told of one that was cancelled. */
  start(key: AcpAgentKey, version: string, run: (signal: AbortSignal, show: Shown) => Promise<void>, onFailed: (failure: FailedInstall) => void): CliInstallStateDto {
    const stop = new AbortController()
    this.states.set(key, { status: 'queued', version, reason: 'installation' })
    const ended = this.queue.then(async () => {
      // Cancelled while it waited: another may have taken its place since.
      if (stop.signal.aborted) return
      let fetched = 0
      const startedAt = Date.now()
      const show: Shown = (current, stage) => { this.states.set(key, { status: 'running', version, startedAt, fetched: fetched++, current, stage }) }
      show(null)
      try {
        await run(AbortSignal.any([stop.signal, AbortSignal.timeout(this.timeoutMs)]), show)
      } catch (err) {
        if (!stop.signal.aborted) onFailed(failedInstall(version, err))
      } finally {
        this.states.delete(key)
        this.jobs.delete(key)
      }
    })
    this.queue = ended
    this.jobs.set(key, { stop, ended })
    return this.state(key)
  }

  /** Resolves once nothing of it is left. */
  async cancel(key: AcpAgentKey): Promise<void> {
    const job = this.jobs.get(key)
    if (!job) return
    job.stop.abort()
    if (this.state(key).status !== 'queued') return job.ended
    this.jobs.delete(key)
    this.states.delete(key)
  }

  async close(): Promise<void> {
    for (const { stop } of this.jobs.values()) stop.abort()
    await this.queue
  }

  /** Whether an installation is whole; where its program is, is its row's to say. */
  isComplete({ directory }: AcpInstalledVersion): boolean {
    return existsSync(join(this.root, directory, COMPLETE))
  }

  /** Installs in a new folder, of which nothing is left when it fails. */
  async install(key: AcpAgentKey, order: InstallOrder, signal: AbortSignal, onProgress: Progress): Promise<Installed> {
    const { version, way, passEnv } = order
    const directory = `${key}/${randomUUID()}`
    const folder = join(this.root, directory)
    await mkdir(folder, { recursive: true })
    const full = new AbortController()
    const measure = async () => {
      if (await this.freeBytes(folder) < MIN_FREE_BYTES) full.abort(new DomainError('agent_disk_full', 'Not enough free space on the disk to install this agent.'))
    }
    // Whatever fills it: the download, what it opens to, npm or another program.
    const watch = setInterval(() => { measure().catch(() => {}) }, DISK_POLL_MS)
    const { env, hidden } = inheritedEnv(passEnv)
    // What npm and uv say may repeat an address with its password.
    const redact = redactor(hidden)
    const progress: Progress = (current, stage) => onProgress(redact(current), stage)
    const run: OwnedRun = { cwd: folder, env, signal: AbortSignal.any([signal, full.signal]) }
    try {
      await measure()
      run.signal.throwIfAborted()
      const placed = way.kind === 'binary' ? await placeProgram(way, order, run, progress)
        : way.kind === 'npx' ? await placeNpm(way.package, order, run, progress)
          : await placeUv(way.package, order, run, progress)
      const program = await realInside(folder, join(folder, placed.command))
      if (!program || !(await stat(program)).isFile()) throw packageRefused(`It does not hold its own command: ${placed.command}`)
      const runner = await runnerOf(program)
      // What npm and uv downloaded, and their logs.
      await rm(join(folder, 'cache'), { recursive: true, force: true })
      run.signal.throwIfAborted()
      await writeFile(join(folder, COMPLETE), '')
      return { version, distribution: way.kind, directory, ...placed, ...runner, args: way.args, env: way.env, verified: way.verified }
    } catch (err) {
      await this.delete(key, directory)
      // What was stopped says that it was, not why.
      run.signal.throwIfAborted()
      if (err instanceof DomainError || !(err instanceof Error)) throw err
      throw new Error(redact(err.message))
    } finally {
      clearInterval(watch)
    }
  }

  /** Only a folder strictly inside the agent's: `directory` was read from a row, and a link could stand on its way. */
  async delete(key: AcpAgentKey, directory: string): Promise<void> {
    const [root, folder] = await Promise.all([realpath(this.root), realpath(join(this.root, directory))]).catch(() => [])
    if (!root || !folder) return
    if (folder.startsWith(join(root, key) + sep)) await deleteFolder(folder)
    else subsystemLogger('acp-agents').error({ key, directory }, 'folder outside of an added agent\'s own, not deleted')
  }

  /** Deletes what the previous process left: each folder `isKept` does not know, as `<key>/<name>`. Those made from now on are not concerned. */
  async sweep(isKept: (directory: string) => boolean): Promise<void> {
    const left = foldersIn(this.root).flatMap((owner) => foldersIn(join(this.root, owner)).map((name) => `${owner}/${name}`)).filter((directory) => !isKept(directory))
    for (const directory of left) await deleteFolder(join(this.root, directory))
  }
}

/** Not the links, which are nothing Sillage made. */
const foldersIn = (folder: string) => existsSync(folder) ? readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map(({ name }) => name) : []

/** Windows keeps a folder something has open: what it was for is over all the same, and the next start sweeps it. */
export async function deleteFolder(folder: string): Promise<void> {
  await rm(folder, { recursive: true, force: true }).catch((err: unknown) => {
    subsystemLogger('acp-agents').warn({ err, folder }, 'folder of an added agent not deleted')
  })
}

const gitRefused = () => packageRefused('It depends on a git repository, whose code npm would run while installing.')

/** npx's own rule: the only file its commands lead to, otherwise the command named like the package without its scope. */
export function packageCommand(name: string, bin: unknown): string {
  const own = name.slice(name.lastIndexOf('/') + 1)
  const commands = typeof bin === 'string' ? { [own]: bin } : bin !== null && typeof bin === 'object' ? bin : {}
  return onlyCommand(own, Object.entries(commands).flatMap(([command, path]) => typeof path === 'string' ? [[command, insidePath(path)] as const] : []))
}

function onlyCommand(own: string, commands: (readonly [name: string, path: string])[]): string {
  const paths = new Set(commands.map(([, path]) => path))
  const path = paths.size === 1 ? [...paths][0] : commands.find(([name]) => name === own)?.[1]
  if (path === undefined) {
    throw packageRefused(paths.size === 0 ? 'It has no command.' : `It has several commands, and none is named like it: ${commands.map(([name]) => name).join(', ')}`)
  }
  return path
}

/** What npm keeps of a package it installed, by its path. */
type NpmTree = Record<string, { name?: string; version: string; resolved?: string; hasInstallScript?: true; optionalDependencies?: Record<string, string> }>

/**
 * An exact version, whose install scripts do not run: a second try runs them once the tree is there, if they are
 * those of the packages somebody read the name of. npm 12 reads the names from the file, npm 10 runs them all.
 */
async function placeNpm(spec: string, { scripts }: InstallOrder, run: OwnedRun, progress: Progress): Promise<Placed> {
  const folder = run.cwd
  const name = spec.slice(0, spec.lastIndexOf('@'))
  await writeFile(join(folder, 'package.json'), JSON.stringify({ private: true, ...(scripts.length > 0 && { allowScripts: Object.fromEntries(scripts.map((listed) => [listed, true])) }) }))
  const own = ['--prefix', folder, '--cache', join(folder, 'cache'), '--no-progress', '--loglevel=http']
  await runNpm([
    'install', ...own,
    // npm 11.19 can fetch a GitHub tarball without git. Reject git dependencies at resolution
    // so optional ones are left out. npm 10 ignores that flag and needs both the prepare shell
    // and git pointed at a directory, even with --ignore-scripts.
    '--ignore-scripts', '--allow-git=none', `--script-shell=${folder}`, `--git=${folder}`,
    '--no-fund', '--no-audit', spec,
  ], (url) => progress(url.slice(url.lastIndexOf('/') + 1)), run).catch((err: Error) => {
    throw err.message.includes(`spawn ${folder}`) || err.message.includes('EALLOWGIT') ? gitRefused() : err
  })

  const read = async (...path: string[]) => JSON.parse(await readFile(join(folder, 'node_modules', ...path), 'utf8')) as unknown
  const { packages: tree } = await read('.package-lock.json') as { packages: NpmTree }
  if (Object.values(tree).some(({ resolved }) => /^git[+:]/.test(resolved ?? ''))) throw gitRefused()
  const listed = Object.entries(tree).flatMap(([path, { name = path.split('node_modules/').at(-1), version, hasInstallScript }]) => hasInstallScript ? [`${name}@${version}`] : [])
  const packages = [...new Set(listed)].sort()
  const ran = scripts.length > 0 && packages.length > 0
  if (ran) {
    // A dependency published since brings a script nobody read the name of.
    if (packages.some((name) => !scripts.includes(name))) throw buildRequired(packages)
    progress(packages.join(', '), 'scripts')
    // The `.npmrc` of the server may say that no script ever runs.
    await runNpm(['rebuild', ...own, '--no-ignore-scripts'], () => {}, run)
  }
  const { bin } = await read(name, 'package.json') as { bin?: unknown }
  return { command: `node_modules/${name}/${packageCommand(name, bin)}`, sha256: null, scripts: { packages, ran }, leftOut: leftOutOf(tree) }
}

/**
 * The optional dependencies npm left out without a word because they are not packages of its registry, git
 * repositories above all. One of the registry that is missing is, as a rule, for another system.
 */
function leftOutOf(tree: NpmTree): string[] {
  const paths = Object.keys(tree)
  const wanted = Object.values(tree).flatMap(({ optionalDependencies = {} }) => Object.entries(optionalDependencies))
  return [...new Set(wanted.flatMap(([name, from]) => /^npm:|^[^/:]*$/.test(from) || paths.some((path) => path.endsWith(`node_modules/${name}`)) ? [] : [name]))].sort()
}

/** uv keeps its tools, their commands, its cache and the Python it may download in the installation's folder. */
async function placeUv(spec: string, { scripts }: InstallOrder, run: OwnedRun, progress: Progress): Promise<Placed> {
  const [, name, version] = /^(.*?)(?:==|@)(.*)$/.exec(spec)!
  const inside = (path: string) => join(run.cwd, path)
  const lines: string[] = []
  const { code } = await runInstaller(
    { command: resolveBinary('uv') ?? 'uv', args: ['tool', 'install', ...(scripts.length > 0 ? [] : ['--no-build']), `${name}==${version}`] },
    (line) => {
      lines.push(line)
      progress(line.trim())
    },
    { ...run, env: { ...run.env, UV_TOOL_DIR: inside('tools'), UV_TOOL_BIN_DIR: inside('bin'), UV_PYTHON_INSTALL_DIR: inside('python'), UV_CACHE_DIR: inside('cache') } },
  )
  const said = lines.join('\n')
  if (code !== 0) {
    const unbuilt = [...said.matchAll(/^hint: Wheels are required for `([^`]+)`/gm)].map((match) => match[1]!)
    if (unbuilt.length === 0) throw new Error(said.slice(-MAX_ERROR_CHARS))
    throw buildRequired(unbuilt)
  }
  const files = await readdir(inside('bin'))
  return {
    command: onlyCommand(name!, files.map((file) => [file.replace(/\.exe$/i, ''), `bin/${file}`])), sha256: null,
    scripts: { packages: [...said.matchAll(/^ *Built (\S+?)==(\S+)/gm)].map((match) => `${match[1]}@${match[2]}`), ran: scripts.length > 0 },
    leftOut: [],
  }
}

/** The digest of the registry, or the one somebody accepted, is that of the whole download: nothing is opened before. */
async function placeProgram({ archive, cmd, sha256: published }: InstallWay & { kind: 'binary' }, { knownDigest, acceptDigest }: InstallOrder, { cwd, signal }: OwnedRun, progress: Progress): Promise<Placed> {
  const file = join(cwd, 'download')
  const sha256 = await download(archive, file, signal, progress)
  if (published && published !== sha256) {
    throw new DomainError('agent_digest_mismatch', 'The download does not match the checksum the registry gives. Nothing was installed.', { params: { current: sha256, previous: published } })
  }
  if (!published && knownDigest && knownDigest !== sha256 && acceptDigest !== sha256) {
    throw new DomainError('agent_digest_changed', `This version now downloads as another file than last time (checksum ${sha256}, formerly ${knownDigest}). Nothing was installed.`, { params: { current: sha256, previous: knownDigest } })
  }
  const folder = join(cwd, 'program')
  await mkdir(folder)
  const command = await unpack(file, folder, cmd, signal)
  await rm(file, { force: true })
  return { command: `program/${command}`, sha256, scripts: { packages: [], ran: false }, leftOut: [] }
}

/** Every redirection stays in HTTPS. The requests say nothing of this server. */
async function download(address: string, file: string, signal: AbortSignal, progress: Progress): Promise<string> {
  let url = new URL(address)
  for (let redirections = 0; redirections <= MAX_REDIRECTIONS; redirections++) {
    if (url.protocol !== 'https:') throw archiveRefused(`Its address leads out of HTTPS, to ${url.host}.`)
    const response = await fetch(url, { headers: { 'user-agent': 'acp-client', 'accept-encoding': 'identity' }, redirect: 'manual', signal }).catch((err: Error) => {
      throw new Error(`${url.host} cannot be reached: ${(err.cause as Error | undefined)?.message ?? err.message}`)
    })
    const location = response.headers.get('location')
    if (location && response.status >= 300 && response.status < 400) {
      await response.body?.cancel()
      url = new URL(location, url)
      continue
    }
    if (!response.ok || !response.body) throw new Error(`${address} answered HTTP ${response.status}.`)
    // `fetch` would open it, and the digest would be that of another file.
    const encoding = response.headers.get('content-encoding') ?? 'identity'
    if (encoding !== 'identity') {
      await response.body.cancel()
      throw archiveRefused(`${url.host} sends it compressed (${encoding}), which was not asked for: its checksum cannot be read.`)
    }
    const hash = createHash('sha256')
    let bytes = 0
    await pipeline(response.body, async function* (chunks: AsyncIterable<Uint8Array>) {
      for await (const chunk of chunks) {
        const before = bytes
        bytes += chunk.byteLength
        // Counted, since the size a server announces is only what it says.
        if (bytes > MAX_DOWNLOAD_BYTES) throw archiveRefused(`It weighs more than ${MAX_DOWNLOAD_BYTES / MB} MB.`)
        if (Math.floor(bytes / MB) > Math.floor(before / MB)) progress(`${Math.floor(bytes / MB)} MB`)
        hash.update(chunk)
        yield chunk
      }
    }, createWriteStream(file, { flags: 'wx' }), { signal })
    return hash.digest('hex')
  }
  throw archiveRefused(`Its address is redirected more than ${MAX_REDIRECTIONS} times.`)
}

/** What the confirmation shows. A package's own manifest says which Node it takes, and the index npm would ask. */
export async function installPlan(entry: RegistryEntry, way: InstallWay, run: OwnedRun): Promise<AcpInstallPlanDto> {
  const { version, authors } = entry
  const plan = { version, fingerprint: fingerprintOf(entry, way), kind: way.kind, verified: way.verified, authors, node: null }
  if (way.kind === 'binary') return { ...plan, from: way.archive }
  // As uv reads them; `uvx` in a settings file of its own can name another index.
  if (way.kind === 'uvx') return { ...plan, from: `${way.package} (${origin(run.env.UV_DEFAULT_INDEX ?? run.env.UV_INDEX_URL ?? 'https://pypi.org')})` }
  // A field a package leaves out changes the shape of the answer, unless two others are there; npm 12 gives a list.
  const answer: unknown = JSON.parse(await runNpm(['view', way.package, 'name', 'engines', 'dist.tarball', '--json', '--cache', run.cwd], () => {}, run))
  const manifest = [answer].flat()[0] as { engines?: { node?: string }; 'dist.tarball': string }
  const required = semver.validRange(manifest.engines?.node)
  const present = process.versions.node
  return {
    ...plan, from: `${way.package} (${origin(manifest['dist.tarball'])})`,
    node: required && !semver.satisfies(present, required) ? { required: manifest.engines!.node!, present } : null,
  }
}

/** Without a path nor a password. uv takes `name=https://…`, and a folder. */
function origin(address: string): string {
  const url = address.replace(/^[\w-]+=/, '')
  return URL.canParse(url) ? new URL(url).origin : url
}
