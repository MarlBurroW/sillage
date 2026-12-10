import assert from 'node:assert/strict'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, lstatSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createServer as createSocketServer, type AddressInfo } from 'node:net'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { CdpConnection, CdpTimeout } from '../src/browser/cdp.js'
import { BrowserLaunchError, chromiumCommand, directoriesInUse, launchFailure, preparationFailure, reclaimProfile, sandboxRefused, startChromium, stopChromium, type SandboxHost } from '../src/browser/chromium.js'

/**
 * The processes behind Sillage's browsers (card #253). The outputs judged here are Chromium's own,
 * collected from the launches that failed; the processes are a stand-in's, since CI has no engine.
 * `scripts/browser-orphans-check.mjs` runs the same stories with a real one.
 */

const FAKE = fileURLToPath(new URL('./fixtures/chromium-engine.mjs', import.meta.url))
const posix = { skip: process.platform === 'win32' ? 'the stand-in is a shell script' : false }

async function scratch(t: TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-chromium-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  return dir
}

/** An engine of its own path: what is learnt of one does not reach the next test's. */
async function fakeEngine(dir: string): Promise<string> {
  const path = join(dir, 'chrome')
  await writeFile(path, `#!/bin/sh\nTMPDIR='${dir}' exec '${process.execPath}' '${FAKE}' "$@"\n`)
  await chmod(path, 0o755)
  return path
}

/** Without systemd's scope: the tests' processes stay the tests'. */
function launchEnv(t: TestContext, faults = ''): NodeJS.ProcessEnv {
  const runtime = process.env.XDG_RUNTIME_DIR
  delete process.env.XDG_RUNTIME_DIR
  t.after(() => { if (runtime !== undefined) process.env.XDG_RUNTIME_DIR = runtime })
  return { ...process.env, FAKE_CHROMIUM: faults }
}

/** A browser an earlier daemon left: started without the pipe that would have ended it, and nobody's child to close. */
async function orphan(t: TestContext, engine: string, profile: string, env: NodeJS.ProcessEnv, extra: string[] = ['--remote-debugging-port=0']): Promise<ChildProcess> {
  await rm(join(profile, 'DevToolsActivePort'), { force: true })
  const child = spawn(engine, ['--headless=new', ...extra, `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { env, stdio: 'ignore' })
  t.after(() => { child.kill('SIGKILL') })
  for (let i = 0; i < 200 && !existsSync(join(profile, 'DevToolsActivePort')); i++) await delay(25)
  return child
}

const exited = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null
const codeOf = async (launch: Promise<unknown>) => launch.then(() => 'started', (err: unknown) => (err instanceof BrowserLaunchError ? err.code : `unexpected: ${String(err)}`))

test('a failed launch is told by what Chromium said, for whoever can act on it', () => {
  const engine = '/srv/engines/chromium-1255/chrome-linux64/chrome'
  const fail = (code: number | null, output: string, signal: NodeJS.Signals | null = null) => launchFailure(engine, { code, signal }, output)

  const orphaned = fail(21, "[1:1:1209/194108.1:ERROR:chrome/browser/process_singleton_posix.cc:345] Failed to create /p/SingletonLock: File exists (17)\n[1:1:1209/194108.1:ERROR:chrome/app/chrome_main_delegate.cc:530] Failed to create a ProcessSingleton for your profile directory. This means that running multiple instances would start multiple browser processes rather than opening a new window in the existing process. Aborting now to avoid profile corruption.\n")
  assert.equal(orphaned.code, 'profile_busy')
  assert.match(orphaned.message, /data directory/)
  assert.equal(fail(21, '').code, 'profile_busy')
  assert.equal(fail(0, '[1:1:1:ERROR:process_singleton_posix.cc] The profile appears to be in use by another Chromium process (12) on another computer (old-name).').code, 'profile_busy')

  // Same exit code, same second line, and words in the system's language: only the number differs.
  const unwritable = fail(21, "[1:1:1210/175124.5:ERROR:chrome/browser/process_singleton_posix.cc:349] Failed to create /p/SingletonLock: Permission non accordée (13)\n[1:1:1210/175124.5:ERROR:chrome/app/chrome_main_delegate.cc:634] Failed to create a ProcessSingleton for your profile directory.\n[1:1:0100/000000.5:ERROR:content/zygote/zygote_main_linux.cc:197] Failed sending zygote boot message: Broken pipe (32)\n")
  assert.equal(unwritable.code, 'data_unwritable')
  assert.match(unwritable.message, /: Failed to create \/p\/SingletonLock: Permission non accordée \(13\) \(\/srv/)
  assert.equal(fail(21, '[1:1:1:ERROR:chrome/browser/process_singleton_posix.cc:349] Failed to create /p/SingletonLock: Le fichier existe (17)').code, 'profile_busy')
  // The temporary folder, where it answers a second one: full, then missing or protected.
  for (const line of [
    'chrome/browser/process_singleton_posix.cc:349] Failed to create /tmp/org.chromium.Chromium.64Bjve/SingletonCookie: No space left on device (28)',
    'chrome/browser/process_singleton_posix.cc:1083] Failed to bind() /tmp/org.chromium.Chromium.z0WTbM/SingletonSocket: No space left on device (28)',
    'chrome/browser/process_singleton_posix.cc:1046] Failed to create socket directory.',
  ]) {
    const temporary = fail(21, `[1:1:1210/192503.4:ERROR:${line}\n[1:1:1210/192503.4:ERROR:chrome/app/chrome_main_delegate.cc:634] Failed to create a ProcessSingleton for your profile directory.\n`)
    assert.equal(temporary.code, 'data_unwritable', line)
    assert.ok(temporary.message.includes(line.includes('/tmp/') ? '/tmp/org.chromium' : tmpdir()), 'the folder to look at')
  }
  // Met by the daemon before Chromium, as it made the launch's directory.
  const full = preparationFailure(Object.assign(new Error("ENOSPC: no space left on device, mkdtemp '/srv/browser/ua-XXXXXX'"), { code: 'ENOSPC' }))
  assert.ok(full instanceof BrowserLaunchError && full.code === 'data_unwritable' && /no space left/.test(full.message))
  assert.equal(preparationFailure(unwritable), unwritable, 'anything else is left as it is')

  const sandbox = fail(null, '[1:1:1210/120000.0:FATAL:content/browser/zygote_host/zygote_host_impl_linux.cc:129] No usable sandbox! If you are running on Ubuntu 23.10+…', 'SIGABRT')
  assert.equal(sandbox.code, 'no_sandbox')
  assert.ok(sandbox.message.includes(engine))
  const root = fail(1, '[1:1:1:ERROR:zygote_host_impl_linux.cc(101)] Running as root without --no-sandbox is not supported.')
  assert.deepEqual([root.code, root.allowWith], ['no_sandbox', null], 'nothing on the server to allow')
  assert.match(root.message, /does not run as root/)

  const library = fail(127, `${engine}: error while loading shared libraries: libnss3.so: cannot open shared object file: No such file or directory\n`)
  assert.equal(library.code, 'missing_libraries')
  assert.match(library.message, /libnss3\.so/)

  const other = fail(1, '[1:1:1:ERROR:dbus/bus.cc:408] Failed to connect to the bus\n[1:1:1:ERROR:chrome/x.cc:1] Could not write to the profile: No space left on device\n[1:1:1:ERROR:dbus/bus.cc:408] Failed to connect to the bus\n')
  assert.equal(other.code, 'engine_exited')
  assert.match(other.message, /exit code 1 .*It said: Could not write to the profile: No space left on device$/, 'the line that explains, without its log prefix or the D-Bus noise')
  assert.match(fail(1, '[1:1:1:ERROR:chrome/x.cc:1] The reason\n[1:1:0100/000000.5:ERROR:content/zygote/zygote_linux.cc:662] write: Broken pipe (32)\n').message, /It said: The reason$/, 'nor the helpers it leaves')

  assert.equal(launchFailure(engine, null, '').code, 'start_timeout')
})

test('a refused sandbox says what to change on this very server', () => {
  const engine = '/data/browser/engines/chromium-1255/chrome-linux64/chrome'
  const on = (host: Partial<SandboxHost>) => {
    const refusal = sandboxRefused(engine, { off: false, unconfined: false, container: null, filtered: false, ...host })
    assert.equal(refusal.code, 'no_sandbox')
    assert.ok(refusal.message.includes(engine))
    assert.doesNotMatch(refusal.message, /no-sandbox/, 'never offered')
    return refusal
  }
  assert.equal(on({ container: 'docker', filtered: true }).allowWith, 'docker')
  assert.equal(on({ container: 'helm', filtered: true }).allowWith, 'helm')
  assert.equal(on({ unconfined: true }).allowWith, 'apparmor')
  // What Sillage has lines for would not help there, or is in place already.
  for (const [host, message] of [
    [{ container: 'docker', unconfined: true }, /--privileged/],
    [{ container: 'docker', unconfined: true, filtered: true }, /--privileged/],
    [{ container: 'docker', off: true, filtered: true }, /user\.max_user_namespaces/],
    [{ off: true, unconfined: true }, /user\.max_user_namespaces/],
    [{ container: 'helm' }, /in this container, where something forbids/],
    [{}, /on this server, where something forbids/],
  ] as const) {
    const refusal = on(host)
    assert.equal(refusal.allowWith, null, refusal.message)
    assert.match(refusal.message, message)
  }
})

test('a browser is recognised by its command line, on every system, and nothing else is', () => {
  const dir = '/home/a/.local/share/sillage/browser/persistent/p1'
  const line = (...args: string[]) => ['/srv/chrome', ...args, ''].join('\0')
  assert.deepEqual(chromiumCommand(line('--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, 'about:blank')), { dir, driven: true })
  // As /proc shows a real one, a moment after its start: rewritten by itself as one line.
  assert.deepEqual(chromiumCommand(`/srv/engines/chromium-1248/chrome-linux64/chrome --headless=new --remote-debugging-port=0 --user-data-dir=${dir} --password-store=basic --noerrdialogs --ozone-platform=headless --use-angle=swiftshader-webgl about:blank\0`), { dir, driven: true })
  assert.deepEqual(chromiumCommand(line(`--user-data-dir=${dir}`)), { dir, driven: false }, 'opened by hand')
  assert.equal(chromiumCommand(line('--type=renderer', '--remote-debugging-port=0', `--user-data-dir=${dir}`)), null, 'a helper process')
  assert.equal(chromiumCommand(['bash', '-c', `pgrep -f -- "--remote-debugging-port=0 --user-data-dir=${dir}"`, ''].join('\0')), null, 'a shell looking for it')
  // `ps` on macOS, and Windows: one line, a path with spaces, quoted or not.
  const mac = '/Users/a b/Library/Application Support/Sillage/browser/persistent/p1'
  assert.deepEqual(chromiumCommand(`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --headless=new --remote-debugging-port=0 --user-data-dir=${mac} --no-first-run about:blank`), { dir: mac, driven: true })
  const windows = 'C:\\Users\\a b\\AppData\\Local\\Sillage\\browser\\persistent\\p1'
  assert.deepEqual(chromiumCommand(`"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --headless=new --remote-debugging-port=0 "--user-data-dir=${windows}" --no-first-run`), { dir: windows, driven: true })
})

describe('with a stand-in for Chromium', posix, () => {
  test('a browser quits by itself, cleanly, when its daemon is gone', async (t) => {
    const dir = await scratch(t)
    const engine = await fakeEngine(dir)
    const profile = join(dir, 'profile')
    await mkdir(profile)
    const { child, endpoint } = await startChromium({ engine, profile, env: launchEnv(t), unit: 'test' })
    const cdp = await CdpConnection.open(endpoint)
    await cdp.send('Storage.setCookies', { cookies: [{ name: 'session', domain: 'example.com', value: 'v' }] })
    // A daemon killed outright runs nothing: the system closes its end of the pipe, and no more.
    const left = once(child, 'exit')
    for (const stream of child.stdio.slice(3)) stream?.destroy()
    await left
    assert.equal(lstatSync(join(profile, 'SingletonLock'), { throwIfNoEntry: false }), undefined, 'its lock is gone')
    assert.match(await readFile(join(profile, 'fake-cookies.json'), 'utf8'), /session/, 'and its cookies are written')
  })

  test('a launcher that closes inherited descriptors still gives a browser, without the pipe from then on', async (t) => {
    const dir = await scratch(t)
    const engine = await fakeEngine(dir)
    const env = launchEnv(t, 'no-pipe')
    for (const name of ['first', 'second']) {
      const profile = join(dir, name)
      await mkdir(profile)
      const { child, output } = await startChromium({ engine, profile, env, unit: 'test' })
      assert.equal(child.stdio.length, 3)
      assert.doesNotMatch(output(), /pipe file descriptors/, 'the attempt that failed for it is over')
      await stopChromium(child, 0)
      assert.ok(exited(child))
    }
  })

  test('a launch that fails says why, and leaves nothing running', async (t) => {
    const dir = await scratch(t)
    const engine = await fakeEngine(dir)
    const profile = join(dir, 'profile')
    await mkdir(profile)
    assert.equal(await codeOf(startChromium({ engine, profile, env: launchEnv(t, 'no-sandbox'), unit: 'test' })), 'no_sandbox')
    assert.equal(await codeOf(startChromium({ engine, profile, env: launchEnv(t, 'no-library'), unit: 'test' })), 'missing_libraries')
    assert.equal(await codeOf(startChromium({ engine, profile, env: launchEnv(t, 'confined'), unit: 'test' })), 'data_unwritable')
    // It runs on, without the address everyone waits for: forty seconds, then nothing said of the disk.
    const started = Date.now()
    assert.equal(await codeOf(startChromium({ engine, profile, env: launchEnv(t, 'full-disk'), unit: 'test' })), 'data_unwritable')
    assert.ok(Date.now() - started < 15_000)
    assert.equal(await codeOf(startChromium({ engine: join(dir, 'nowhere'), profile, env: launchEnv(t), unit: 'test' })), 'engine_exited')
    const stopping = new AbortController()
    const launch = startChromium({ engine, profile, env: launchEnv(t), unit: 'test', signal: stopping.signal })
    stopping.abort()
    assert.equal(await codeOf(launch), 'shutting_down')
    assert.deepEqual(await directoriesInUse(dir), [])
  })

  test('a launch or an installation short of file descriptors fails like another, and its daemon goes on', async (t) => {
    const dir = await scratch(t)
    const engine = await fakeEngine(dir)
    await writeFile(join(dir, 'npm'), '#!/bin/sh\n')
    await chmod(join(dir, 'npm'), 0o755)
    const source = (name: string) => JSON.stringify(new URL(`../src/browser/${name}.ts`, import.meta.url).href)
    // In a process of its own, which opens all it may but a few. Without tsx's cache: its files,
    // written in the background, would give descriptors back, and the launch succeed.
    const script = `
      const { closeSync, openSync } = await import('node:fs')
      const { startChromium } = await import(${source('chromium')})
      const { BrowserInstall } = await import(${source('engine')})
      const open = []
      try { for (;;) open.push(openSync('/dev/null')) } catch {}
      for (const fd of open.splice(-4)) closeSync(fd)
      const said = [
        await startChromium({ engine: ${JSON.stringify(engine)}, profile: ${JSON.stringify(dir)}, env: process.env, unit: 'test' }).then(({ child }) => { child.kill(); return 'started' }, (err) => err.code + ': ' + err.message),
        await new BrowserInstall(${JSON.stringify(dir)}).install('none').then(() => 'installed', (err) => err.message),
      ]
      for (const fd of open) closeSync(fd)
      console.log(said.join('\\n'))`
    const { stdout } = await promisify(execFile)('/bin/sh', ['-c', 'ulimit -n 256 && exec "$0" --import tsx --input-type=module -e "$1"', process.execPath, script], { env: { ...launchEnv(t), TSX_DISABLE_CACHE: '1', PATH: `${dir}:${process.env.PATH}` }, timeout: 60_000 })
    const [launch, installation] = stdout.split('\n')
    assert.match(launch ?? '', /^engine_exited: .* EMFILE/)
    assert.match(installation ?? '', /EMFILE/)
  })

  test('a user manager that refuses a scope is asked again later, not at each launch', { skip: process.platform === 'linux' ? false : 'systemd is Linux\'s' }, async (t) => {
    const dir = await scratch(t)
    const engine = await fakeEngine(dir)
    const env = launchEnv(t)
    // As systemd-run where nobody answers it, then where someone does.
    await writeFile(join(dir, 'systemd-run'), `#!/bin/sh\necho >> '${dir}/asked'\n[ -e '${dir}/ready' ] || { echo 'Failed to connect to bus: Connection refused' >&2; exit 1; }\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n`)
    await chmod(join(dir, 'systemd-run'), 0o755)
    const { PATH } = process.env
    t.after(() => { process.env.PATH = PATH })
    Object.assign(process.env, { PATH: `${dir}:${PATH}`, XDG_RUNTIME_DIR: dir })
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
    const timesAsked = async () => {
      const { child } = await startChromium({ engine, profile: await mkdtemp(join(dir, 'profile-')), env, unit: 'test' })
      await stopChromium(child, 0)
      return (await readFile(join(dir, 'asked'), 'utf8')).length
    }
    assert.equal(await timesAsked(), 1, 'a browser all the same')
    assert.equal(await timesAsked(), 1)
    await writeFile(join(dir, 'ready'), '')
    t.mock.timers.tick(11 * 60_000)
    assert.equal(await timesAsked(), 2)
  })

  test('a browser an earlier daemon left on a directory is closed before the next launch there', async (t) => {
    const dir = await scratch(t)
    const engine = await fakeEngine(dir)
    const profile = join(dir, 'profile')
    const other = join(dir, 'profile-2')
    for (const path of [profile, other]) await mkdir(path)
    const env = launchEnv(t)
    const left = await orphan(t, engine, profile, env)
    const neighbour = await orphan(t, engine, other, env)

    // What happened on 9 Dec 2026, until that process was closed by hand. The failed launch also
    // removes the address of the browser left there, which is then found by its process alone.
    assert.equal(await codeOf(startChromium({ engine, profile, env, unit: 'test' })), 'profile_busy')
    assert.equal(await reclaimProfile(profile), true)
    assert.ok(exited(left))
    assert.equal(exited(neighbour), false, 'a directory whose name only starts the same')
    assert.equal(await reclaimProfile(profile), false, 'nothing left to close')
    const { child } = await startChromium({ engine, profile, env, unit: 'test' })
    await stopChromium(child, 0)

    // With its address still there, it is asked to quit, which keeps its last cookies.
    const asked = await orphan(t, engine, profile, env)
    const cdp = await CdpConnection.open(`ws://127.0.0.1:${(await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).replace('\n', '')}`)
    await cdp.send('Storage.setCookies', { cookies: [{ name: 'recent', domain: 'example.com', value: 'v' }] })
    assert.equal(await reclaimProfile(profile), true)
    assert.equal(asked.signalCode, null, 'no signal was needed')
    assert.match(await readFile(join(profile, 'fake-cookies.json'), 'utf8'), /recent/)

    assert.deepEqual(await directoriesInUse(dir), [other])
    await rm(other, { recursive: true })
    assert.deepEqual(await directoriesInUse(dir), [other], 'found even once its directory is removed')
    assert.equal(await reclaimProfile(other), true)
  })

  test('a lock left by another host is removed; one a live browser holds is respected, recognised or not', async (t) => {
    const dir = await scratch(t)
    const engine = await fakeEngine(dir)
    const profile = join(dir, 'profile')
    await mkdir(profile)
    const env = launchEnv(t)
    // A container recreated under another name, or a Mac whose name follows its network.
    await symlink('a-former-name-12345', join(profile, 'SingletonLock'))
    assert.equal(await codeOf(startChromium({ engine, profile, env, unit: 'test' })), 'profile_busy', 'Chromium trusts it for ever')
    assert.equal(await reclaimProfile(profile), false)
    const { child } = await startChromium({ engine, profile, env, unit: 'test' })
    await stopChromium(child, 0)

    const byHand = await orphan(t, engine, profile, env, [])
    assert.equal(await codeOf(reclaimProfile(profile)), 'profile_busy')
    assert.equal(exited(byHand), false)
    // Out of reach, its socket is no proof of its end: the process its lock names is.
    await rm(join(profile, 'SingletonSocket'))
    assert.equal(await codeOf(reclaimProfile(profile)), 'profile_busy')
    byHand.kill('SIGKILL')
    await once(byHand, 'exit')
    assert.equal(await reclaimProfile(profile), false)

    // A command line this does not read, as Chromium's rewritten one was not: never two on a directory.
    const unrecognised = await orphan(t, engine, profile, { ...env, FAKE_CHROMIUM: 'unrecognised' })
    assert.deepEqual(await directoriesInUse(dir), [])
    assert.equal(await codeOf(reclaimProfile(profile)), 'profile_busy')
    assert.equal(exited(unrecognised), false)
    assert.ok(lstatSync(join(profile, 'SingletonLock'), { throwIfNoEntry: false }), 'its lock stays')
  })

  test('a browser just killed, whose socket still answers while the system takes it apart, does not refuse the launch', async (t) => {
    const dir = await scratch(t)
    const profile = join(dir, 'profile')
    await mkdir(profile)
    const socket = join(dir, 'SingletonSocket')
    const dying = createSocketServer((connection) => connection.destroy()).listen(socket)
    await once(dying, 'listening')
    t.after(() => { dying.close() })
    await symlink(socket, join(profile, 'SingletonSocket'))
    // No process has this number any more.
    await symlink(`${hostname()}-999999999`, join(profile, 'SingletonLock'))
    // Measured on Chromium 151 to 159: 50 to 100 ms, longer on a busy machine.
    const gone = delay(400).then(() => { dying.close() })
    assert.equal(await codeOf(reclaimProfile(profile)), 'started')
    await gone
    assert.equal(lstatSync(join(profile, 'SingletonLock'), { throwIfNoEntry: false }), undefined, 'its lock goes with it')
  })

  test('on Windows, a lock file a power cut left is removed, and one in use refuses the launch', { skip: process.getuid?.() === 0 ? 'root may remove any file' : false }, async (t) => {
    const dir = await scratch(t)
    const profile = join(dir, 'profile')
    const lock = join(profile, 'lockfile')
    await mkdir(profile)
    await writeFile(lock, '')
    // Windows' list of processes, from a PowerShell that fails.
    await writeFile(join(dir, 'powershell'), '#!/bin/sh\nexit 1\n')
    await chmod(join(dir, 'powershell'), 0o755)
    const { platform, env: { PATH } } = process
    Object.defineProperty(process, 'platform', { value: 'win32' })
    process.env.PATH = dir
    try {
      assert.equal(await reclaimProfile(profile), false)
      assert.equal(existsSync(lock), false, 'every later launch was refused')

      await writeFile(lock, '')
      // What keeps a file from being removed here, where being open does there.
      await chmod(profile, 0o500)
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
      const clock = setInterval(() => t.mock.timers.tick(1000), 10)
      assert.equal(await codeOf(reclaimProfile(profile)).finally(() => clearInterval(clock)), 'profile_busy')
    } finally {
      Object.defineProperty(process, 'platform', { value: platform })
      process.env.PATH = PATH
      await chmod(profile, 0o700)
    }
  })

  test('a browser that does not answer is not waited for for ever', async (t) => {
    const dir = await scratch(t)
    const profile = join(dir, 'profile')
    await mkdir(profile)
    const { child, endpoint } = await startChromium({ engine: await fakeEngine(dir), profile, env: launchEnv(t), unit: 'test' })
    t.after(() => stopChromium(child, 0))
    const cdp = await CdpConnection.open(endpoint)
    await cdp.send('Fake.hang')
    await assert.rejects(cdp.send('Browser.getVersion', {}, null, 50), CdpTimeout)
    // Unbounded on demand: only the end of the connection settles it.
    const navigation = cdp.send('Page.navigate', { url: 'http://slow.test' }, null, 0)
    cdp.close()
    await assert.rejects(navigation, /connection closed/)
  })
})

test('a port that accepts and says nothing more is given up on', async (t) => {
  const silent = createServer()
  silent.on('upgrade', () => {})
  await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve))
  t.after(() => { silent.closeAllConnections(); silent.close() })
  await assert.rejects(CdpConnection.open(`ws://127.0.0.1:${(silent.address() as AddressInfo).port}`, 50), CdpTimeout)
})
