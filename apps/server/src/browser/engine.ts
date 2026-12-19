import { execFile, execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { PLAYWRIGHT_MCP_PACKAGE, PLAYWRIGHT_MCP_VERSION, type BrowserEngineSource, type BrowserStatusDto } from '@sillage/protocol'
import { resolveBinary } from '../agents/cli-binary.js'
import { operationalEnv } from '../config.js'
import { launchOf } from '../agents/launch.js'
import { CdpConnection } from './cdp.js'
import { BrowserLaunchError, startChromium, stopChromium } from './chromium.js'

/**
 * Finds the pieces the browser family needs, and installs the missing ones on an admin's request.
 * Nothing ships in Sillage's releases: the MCP server is a 100 KB npm package, and the engine is
 * preferably one already on the machine (Chrome on a desktop, Playwright's cache on a dev server).
 */

const run = promisify(execFile)

/** Playwright's own cache layout, shared by every project on the machine. */
function playwrightCacheDirs(): string[] {
  const dirs = [process.env.PLAYWRIGHT_BROWSERS_PATH].filter((dir): dir is string => Boolean(dir) && dir !== '0')
  if (process.platform === 'darwin') dirs.push(join(homedir(), 'Library/Caches/ms-playwright'))
  else if (process.platform === 'win32') dirs.push(join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData/Local'), 'ms-playwright'))
  else dirs.push(join(homedir(), '.cache/ms-playwright'))
  return dirs
}

/** What a directory holds: nothing once it is gone, as any project's `playwright install` may make it. */
function listing(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

/**
 * Full Chromiums of a Playwright cache, newest Chromium first. The full build rather than
 * `chromium_headless_shell`: it is the one marldev's AppArmor profile and most setups cover, and
 * renders like the Chrome people use. Ordered by the engine's own version: neither the revision
 * number (Playwright once numbered snapshots, `chromium-815036` is Chromium 88) nor the install
 * date (an old project can install an old revision today) says which is newest.
 */
function chromiumsInCache(dir: string): string[] {
  return listing(dir)
    .filter((name) => /^chromium-\d+$/.test(name) && existsSync(join(dir, name, 'INSTALLATION_COMPLETE')))
    .map((name) => executableIn(join(dir, name)))
    .filter((path): path is string => path !== undefined)
    .map((path) => ({ path, version: engineVersion(path) }))
    .sort((a, b) => compareVersions(b.version, a.version))
    .map((entry) => entry.path)
}

/**
 * An engine's executable, in the one `chrome-…` folder of its revision. Not looked for by the
 * folder's name, which Playwright changes with its versions: an engine downloaded on an ARM server
 * was never found, 1.63 having made `chrome-linux-arm64` of its `chrome-linux` (card #253).
 */
function executableIn(revision: string): string | undefined {
  const tails = process.platform === 'win32'
    ? ['chrome.exe']
    : process.platform === 'darwin'
      ? ['Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'Chromium.app/Contents/MacOS/Chromium']
      : ['chrome']
  return listing(revision).filter((name) => name.startsWith('chrome-'))
    .flatMap((name) => tails.map((tail) => join(revision, name, tail)))
    .find((path) => existsSync(path))
}

/** Where an engine of a Playwright cache is: the cache, its folder there and the revision that names it. */
function revisionOf(path: string): { cache: string; dir: string; revision: string } | null {
  const [, dir, cache, revision] = /^((.+)[\\/]chromium-(\d+))[\\/]/.exec(path) ?? []
  return dir && cache && revision ? { cache, dir, revision } : null
}

/** Per binary and file date: a Chrome installed for people updates in place. */
const versions = new Map<string, number[]>()

function binaryKey(path: string): string {
  try {
    const { mtimeMs, size } = statSync(path)
    return `${path}:${mtimeMs}:${size}`
  } catch {
    return path
  }
}

/** `Chromium 151.0.7922.34` → [151, 0, 7922, 34]; empty when there is no version in the text. */
export function parseVersion(text: string): number[] {
  return (/(\d+)\.(\d+)\.(\d+)\.(\d+)/.exec(text) ?? []).slice(1).map(Number)
}

/** A Windows engine does not answer `--version`: a folder or a manifest beside it bears its version. */
function versionBeside(path: string): number[] {
  return listing(dirname(path))
    .filter((name) => /^\d+\.\d+\.\d+\.\d+(\.manifest)?$/.test(name))
    .map(parseVersion)
    .sort((a, b) => compareVersions(b, a))[0] ?? []
}

/** The version of an engine in a cache, whose binary answers in a few milliseconds. */
function engineVersion(path: string): number[] {
  const key = binaryKey(path)
  const cached = versions.get(key)
  if (cached) return cached
  let parsed: number[] = []
  if (process.platform === 'win32') {
    parsed = versionBeside(path)
  } else {
    try {
      parsed = parseVersion(execFileSync(path, ['--version'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }))
    } catch {
      parsed = []
    }
  }
  versions.set(key, parsed)
  return parsed
}

/**
 * The same for any engine, without holding the event loop: a system browser may be behind a
 * launcher that takes a second. `fresh` asks again: such a launcher stays the same file when the
 * browser behind it is updated, or reverted.
 */
async function readVersion(path: string, fresh = false): Promise<number[]> {
  const key = binaryKey(path)
  const known = versions.get(key)
  if (known && !fresh) return known
  const read = process.platform === 'win32'
    ? versionBeside(path)
    : parseVersion(await run(path, ['--version'], { timeout: 5000 }).then(({ stdout }) => stdout, () => ''))
  // No answer, on a busy machine, is no news.
  const version = read.length > 0 ? read : known ?? []
  versions.set(key, version)
  return version
}

/** Whether a version is of an earlier milestone (the first number) than another; unknown ones are not. */
function isOlder(version: number[], than: number[]): boolean {
  return version.length > 0 && than.length > 0 && version[0]! < than[0]!
}

function compareVersions(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? -1) - (b[i] ?? -1)
    if (diff !== 0) return diff
  }
  return 0
}

/** Chrome, Chromium or Edge installed for people: what a Desktop user almost always has. */
function systemBrowser(): string | null {
  if (process.platform === 'darwin') {
    return ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'].find((path) => existsSync(path)) ?? null
  }
  if (process.platform === 'win32') {
    const roots = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter((root): root is string => Boolean(root))
    for (const root of roots) {
      for (const tail of ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe', 'Chromium/Application/chrome.exe']) {
        const path = join(root, tail)
        if (existsSync(path)) return path
      }
    }
    return null
  }
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']) {
    const path = resolveBinary(name)
    // Ubuntu's can be a snap, which may not write everywhere: tried like any other, and replaced if
    // it fails (`updateOver`).
    if (path) return path
  }
  return null
}

export interface BrowserEngine {
  path: string
  source: BrowserEngineSource
}

/** Directories of the throwaway launches that try an engine, beside the profiles'. */
export const TRIAL_PREFIX = 'ua-'

/**
 * What an installation covers besides the MCP server: no engine, one if the machine has none, or
 * one more recent than the machine's.
 */
export type EngineInstall = 'none' | 'missing' | 'update'
const ENGINE_INSTALLS: EngineInstall[] = ['none', 'missing', 'update']

export class BrowserInstall {
  private installing: Promise<void> | null = null
  private installingEngine: EngineInstall = 'none'
  private progress: string | null = null
  private error: string | null = null
  /** Why an engine could not start here, by path, until it does. */
  private readonly problems = new Map<string, BrowserLaunchError>()
  /** The most recent Chromium a profile was last opened with that no engine here could follow. */
  private refused: number[] = []
  /** Desktop user agent per engine, learnt once from the engine itself. */
  private readonly userAgents = new Map<string, Promise<string>>()

  /** `onInstalled` runs after each installation that leaves the MCP server in place. */
  constructor(private readonly root: string, private readonly onInstalled: () => void = () => {}) {}

  get busy(): boolean {
    return this.installing !== null
  }

  get lastError(): string | null {
    return this.error
  }

  /** npm prefix holding `@playwright/mcp` and its Playwright copy. */
  get mcpPrefix(): string {
    return join(this.root, 'mcp')
  }

  /** Engines Sillage downloaded itself, in Playwright's cache layout. */
  get enginesDir(): string {
    return join(this.root, 'engines')
  }

  /** Path to the MCP entry point, run with the daemon's Node rather than through npx. */
  mcpEntry(): string | null {
    const entry = join(this.mcpPrefix, 'node_modules', PLAYWRIGHT_MCP_PACKAGE, 'cli.js')
    return existsSync(entry) ? entry : null
  }

  mcpVersion(): string | null {
    try {
      const manifest = JSON.parse(readFileSync(join(this.mcpPrefix, 'node_modules', PLAYWRIGHT_MCP_PACKAGE, 'package.json'), 'utf8')) as { version?: string }
      return manifest.version ?? null
    } catch {
      return null
    }
  }

  /**
   * The engines of this machine, best first: the configured one alone, else Sillage's own, then
   * those of Playwright's caches, then the system's browser. Re-resolved on each call: one
   * installed or removed meanwhile is picked up without restart.
   */
  private *engines(): Generator<BrowserEngine, undefined> {
    const configured = operationalEnv().browserExecutable
    if (configured && existsSync(configured)) {
      yield { path: configured, source: 'config' }
      return
    }
    for (const path of chromiumsInCache(this.enginesDir)) yield { path, source: 'sillage' }
    for (const dir of playwrightCacheDirs()) for (const path of chromiumsInCache(dir)) yield { path, source: 'playwright-cache' }
    const system = systemBrowser()
    if (system) yield { path: system, source: 'system' }
  }

  engine(): BrowserEngine | null {
    return this.engines().next().value ?? null
  }

  /**
   * The engine to open a user data directory with, and its desktop user agent: the first that
   * starts here and is not older than the one the directory was last used with. An older Chromium
   * starts without a word on a directory whose cookies are in a format it does not know, and
   * erases them: every sign-in of the profile would go (card #253 probe).
   */
  async choose(profile: string, signal?: AbortSignal): Promise<{ engine: BrowserEngine; userAgent: string }> {
    const last = parseVersion(await readFile(join(profile, 'Last Version'), 'utf8').catch(() => ''))
    let failure: unknown = null
    let outdated: number[] = []
    const tooOld = (version: number[]) => {
      if (!isOlder(version, last)) return false
      if (compareVersions(version, outdated) > 0) outdated = version
      return true
    }
    for (const engine of this.engines()) {
      const version = await readVersion(engine.path, true)
      if (tooOld(version)) continue
      try {
        const userAgent = await this.userAgent(engine, version, signal)
        // As it says itself, once it runs: on a busy machine, its version may have had no answer.
        if (tooOld(parseVersion(userAgent))) continue
        this.keep(engine).catch(() => {})
        return { engine, userAgent }
      } catch (err) {
        failure ??= err
        // A host too slow for one engine is for the next; one it cannot run says nothing of them.
        if (err instanceof BrowserLaunchError && (err.code === 'start_timeout' || err.code === 'shutting_down')) break
      }
    }
    if (failure) throw failure
    if (outdated.length > 0) {
      if (compareVersions(last, this.refused) > 0) this.refused = last
      const engine = this.engine()
      const cure = engine?.source === 'config' ? `has to update ${engine.path}, which SILLAGE_BROWSER_EXECUTABLE chooses`
        : isOlder(this.expectedVersion(), last) ? 'has to install a more recent one on the server' : 'can update the browser under Settings › Agent tools'
      throw new BrowserLaunchError('engine_outdated', `This browser profile was last opened with Chromium ${last[0]}, and the most recent browser of this server is Chromium ${outdated[0]}: opening it with an older one could erase its sign-ins, so Sillage did not. An administrator ${cure}.`)
    }
    throw new BrowserLaunchError('no_engine', 'No browser engine is installed. An administrator can install one under Settings › Agent tools.')
  }

  /**
   * The engine's own user agent without `HeadlessChrome`, read once from a throwaway headless
   * launch rather than composed: the platform part differs per OS and Windows engines do not
   * report their version on the command line. This launch is also the engine's trial, before any
   * profile is opened with it. Cached per version, so an engine update is picked up.
   */
  private userAgent(engine: BrowserEngine, version: number[], signal?: AbortSignal): Promise<string> {
    const key = `${binaryKey(engine.path)}:${version.join('.')}`
    const cached = this.userAgents.get(key)
    if (cached) return cached
    const learn = this.tryEngine(engine, signal)
    this.userAgents.set(key, learn)
    learn.then(() => this.problems.delete(engine.path), (err: unknown) => {
      this.userAgents.delete(key)
      if (err instanceof BrowserLaunchError && err.code !== 'shutting_down') this.problems.set(engine.path, err)
    })
    return learn
  }

  private async tryEngine(engine: BrowserEngine, signal?: AbortSignal): Promise<string> {
    await mkdir(this.root, { recursive: true })
    const dir = await mkdtemp(join(this.root, TRIAL_PREFIX))
    try {
      const { child, endpoint } = await startChromium({ engine: engine.path, profile: dir, env: process.env, unit: 'sillage-browser-trial', signal })
      try {
        const cdp = await CdpConnection.open(endpoint)
        const version = await cdp.send<{ userAgent: string }>('Browser.getVersion')
        await cdp.send('Browser.close', {}, null, 3000).catch(() => {})
        cdp.close()
        return version.userAgent.replace('HeadlessChrome/', 'Chrome/')
      } finally {
        await stopChromium(child)
      }
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
    }
  }

  /**
   * Keeps an engine Sillage uses in a Playwright cache there. Any project's `playwright install`
   * deletes the browsers that no installation it knows of refers to, and the one profiles were
   * opened with was gone from marldev's on 9 Dec 2026. Each installation leaves its reference in
   * the cache's `.links`, the path of a folder whose `browsers.json` names its browsers: this is
   * Sillage's, for one browser at a time. Probed with Playwright 1.62 and 1.66.
   */
  private async keep(engine: BrowserEngine): Promise<void> {
    const reference = join(this.root, 'engine-in-use')
    const descriptor = join(reference, 'browsers.json')
    const linkIn = (cache: string) => join(cache, '.links', createHash('sha1').update(reference).digest('hex'))
    const used = engine.source === 'playwright-cache' ? revisionOf(engine.path) : null
    const wanted = used ? JSON.stringify({ cache: used.cache, browsers: [{ name: 'chromium', revision: used.revision, installByDefault: true }] }) : null
    const current = await readFile(descriptor, 'utf8').catch(() => null)
    if (wanted === current && (!used || existsSync(linkIn(used.cache)))) return
    if (current) {
      await rm(linkIn((JSON.parse(current) as { cache: string }).cache), { force: true })
      await rm(reference, { recursive: true, force: true })
    }
    if (!used || !wanted) return
    await mkdir(reference, { recursive: true })
    await writeFile(descriptor, wanted)
    await mkdir(dirname(linkIn(used.cache)), { recursive: true })
    await writeFile(linkIn(used.cache), reference)
  }

  /**
   * Removes the engines an update replaced, once the new one has started here: until then they are
   * what opens browsers (`choose`). Also the headless builds earlier versions of Sillage downloaded
   * with them. At startup, before any browser runs on one.
   */
  async removeSuperseded(signal?: AbortSignal): Promise<void> {
    const [current, ...others] = chromiumsInCache(this.enginesDir)
    if (!current) return
    const version = engineVersion(current)
    const replaced = others.filter((path) => isOlder(engineVersion(path), version)).map((path) => revisionOf(path)?.dir)
    const works = replaced.length > 0 && await this.userAgent({ path: current, source: 'sillage' }, version, signal).then(() => true, () => false)
    const headless = listing(this.enginesDir).filter((name) => name.startsWith('chromium_headless_shell-')).map((name) => join(this.enginesDir, name))
    for (const dir of [...(works ? replaced : []), ...headless]) if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  }

  /** The Chromium the installed MCP server's Playwright was made for: the one an installation downloads. */
  private expectedVersion(): number[] {
    try {
      const { browsers } = JSON.parse(readFileSync(join(this.mcpPrefix, 'node_modules', 'playwright-core', 'browsers.json'), 'utf8')) as { browsers: Array<{ name: string; browserVersion?: string }> }
      return parseVersion(browsers.find((entry) => entry.name === 'chromium')?.browserVersion ?? '')
    } catch {
      return []
    }
  }

  /**
   * The milestone an installation would bring over this engine, null when it would bring nothing.
   * The system's browser is left to update itself, unless a profile already needs a more recent
   * one. An engine that does not start is replaced whatever its version, when it alone is at fault:
   * Ubuntu's Chromium, a snap, may not write in hidden folders such as Sillage's.
   */
  private async updateOver(engine: BrowserEngine): Promise<number | null> {
    if (engine.source === 'config') return null
    const version = await readVersion(engine.path)
    const expected = this.expectedVersion()
    const outdated = isOlder(version, expected) && (engine.source !== 'system' || isOlder(version, this.refused))
    const problem = this.problems.get(engine.path)?.code
    const faulty = engine.source !== 'sillage' && (problem === 'engine_exited' || problem === 'data_unwritable')
    return outdated || faulty ? expected[0] ?? null : null
  }

  async status(): Promise<BrowserStatusDto> {
    const version = this.mcpVersion()
    const engine = this.engine()
    const problem = engine && this.problems.get(engine.path)
    const mcp = { installed: version === PLAYWRIGHT_MCP_VERSION && this.mcpEntry() !== null, version }
    return {
      mcp,
      engine: engine && {
        ...engine,
        version: (await readVersion(engine.path)).join('.') || null,
        update: await this.updateOver(engine),
        problem: problem ? { code: problem.code, message: problem.message, allowWith: problem.allowWith } : null,
      },
      ready: mcp.installed && engine !== null,
      installing: this.installing !== null,
      progress: this.installing ? this.progress : null,
      error: this.error,
    }
  }

  /**
   * Installs the pinned MCP server, and a Chromium as asked. Runs in the background: the status
   * reports progress, and a second request joins the first. Sillage installs the MCP server by
   * itself (a small package the family cannot work without); the engine download, about 170 MB,
   * waits for an administrator.
   */
  install(engine: EngineInstall = 'missing'): Promise<void> {
    if (this.installing) {
      // Joining a run that covers less would leave the engine an administrator asked for missing.
      const covered = ENGINE_INSTALLS.indexOf(engine) <= ENGINE_INSTALLS.indexOf(this.installingEngine)
      return covered ? this.installing : this.installing.catch(() => {}).then(() => this.install(engine))
    }
    this.error = null
    this.installingEngine = engine
    this.installing = (async () => {
      try {
        await mkdir(this.mcpPrefix, { recursive: true })
        if (this.mcpVersion() !== PLAYWRIGHT_MCP_VERSION) {
          this.progress = `npm install ${PLAYWRIGHT_MCP_PACKAGE}@${PLAYWRIGHT_MCP_VERSION}`
          await this.run(resolveBinary('npm'), ['install', '--prefix', this.mcpPrefix, '--no-fund', '--no-audit', '--no-progress', '--omit=dev', `${PLAYWRIGHT_MCP_PACKAGE}@${PLAYWRIGHT_MCP_VERSION}`], {})
        }
        const found = this.engine()
        if (found ? engine === 'update' && await this.updateOver(found) !== null : engine !== 'none') {
          // Playwright's CLI from the MCP's own dependency fetches the Chromium revision it expects.
          // Without its separate headless build, which Sillage does not use, and without removing
          // the engine it replaces, which browsers may be running on (`removeSuperseded`).
          const cli = join(this.mcpPrefix, 'node_modules', 'playwright', 'cli.js')
          this.progress = 'playwright install chromium'
          await this.run(process.execPath, [cli, 'install', 'chromium', '--no-shell', '--no-remove'], { PLAYWRIGHT_BROWSERS_PATH: this.enginesDir })
        }
        // Tried now, when an administrator asked: a problem shows in the status, to who can act on
        // it, rather than to the first agent that needs a browser.
        const installed = engine === 'none' ? null : this.engine()
        if (installed) await this.userAgent(installed, await readVersion(installed.path, true)).catch(() => {})
      } catch (err) {
        this.error = err instanceof Error ? err.message : String(err)
        throw err
      } finally {
        this.installing = null
        this.progress = null
      }
      if (this.mcpEntry()) this.onInstalled()
    })()
    // Callers that do not await (the route answers at once) must not leave an unhandled rejection.
    this.installing.catch(() => {})
    return this.installing
  }

  private run(binary: string | null, args: string[], env: Record<string, string>): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!binary) {
        reject(new Error('npm is not available on the server: the browser tools cannot be installed.'))
        return
      }
      const launch = launchOf(binary)
      const child = spawn(launch.command, [...launch.args, ...args], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
      let tail = ''
      const keep = (chunk: Buffer) => { tail = (tail + chunk.toString()).slice(-4000) }
      // First, and no streams without file descriptors left: see `startChromium`.
      child.on('error', reject)
      child.stdout?.on('data', keep)
      child.stderr?.on('data', keep)
      child.on('close', (code) => {
        // Playwright ends on the stack of its last error, after the line that says why.
        const said = tail.trim().split('\n').filter((line) => !/^\s+at /.test(line))
        if (code === 0) resolve()
        else reject(new Error(`${args.slice(0, 2).join(' ')} failed (code ${code ?? '?'}): ${said.slice(-9).join('\n')}`))
      })
    })
  }
}
