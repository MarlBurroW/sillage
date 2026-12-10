import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { PLAYWRIGHT_MCP_VERSION } from '@sillage/protocol'
import { sandboxRefused } from '../src/browser/chromium.js'
import { BrowserInstall } from '../src/browser/engine.js'

/**
 * Which engine opens which directory (card #253). Linux only, where a test can hide the browsers
 * of the machine it runs on: elsewhere they are looked for at fixed places.
 */

const FAKE = fileURLToPath(new URL('./fixtures/chromium-engine.mjs', import.meta.url))

async function machine(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-engines-'))
  const before = { ...process.env }
  const cache = join(dir, 'cache')
  Object.assign(process.env, { HOME: join(dir, 'home'), PATH: join(dir, 'bin'), PLAYWRIGHT_BROWSERS_PATH: cache })
  // Nor systemd's scope: the test's processes stay the test's.
  for (const name of ['SILLAGE_BROWSER_EXECUTABLE', 'XDG_RUNTIME_DIR']) delete process.env[name]
  t.after(async () => {
    for (const name of ['HOME', 'PATH', 'PLAYWRIGHT_BROWSERS_PATH', 'SILLAGE_BROWSER_EXECUTABLE', 'XDG_RUNTIME_DIR']) {
      if (before[name] === undefined) delete process.env[name]
      else process.env[name] = before[name]
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  })
  const launcher = async (path: string, env: string) => {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, `#!/bin/sh\n${env} TMPDIR='${dir}' exec '${process.execPath}' '${FAKE}' "$@"\n`)
    await chmod(path, 0o755)
    return path
  }
  /** An engine in a Playwright cache: the test's, or Sillage's own folder. */
  const put = async (into: string, revision: number, version: string, fault = '') => {
    await mkdir(join(into, `chromium-${revision}`), { recursive: true })
    await writeFile(join(into, `chromium-${revision}`, 'INSTALLATION_COMPLETE'), '')
    return launcher(join(into, `chromium-${revision}`, 'chrome-linux64', 'chrome'), `FAKE_CHROMIUM_VERSION='${version}' FAKE_CHROMIUM='${fault}'`)
  }
  /** A user data directory last used with a version, or new. */
  const directory = async (last?: string) => {
    const path = await mkdtemp(join(dir, 'directory-'))
    if (last) await writeFile(join(path, 'Last Version'), last)
    return path
  }
  const install = new BrowserInstall(join(dir, 'browser'))
  /** The browser tools, made for a version of Chromium, with what stands in for Playwright's installer. */
  const tools = async (version: string, installer = '') => {
    const modules = join(install.mcpPrefix, 'node_modules')
    for (const [path, text] of [
      ['playwright-core/browsers.json', JSON.stringify({ browsers: [{ name: 'firefox', browserVersion: '200.0' }, { name: 'chromium', browserVersion: version }] })],
      ['@playwright/mcp/package.json', JSON.stringify({ version: PLAYWRIGHT_MCP_VERSION })],
      ['playwright/cli.js', installer],
    ] as const) {
      await mkdir(dirname(join(modules, path)), { recursive: true })
      await writeFile(join(modules, path), text)
    }
  }
  return { dir, cache, launcher, put, directory, install, tools }
}

describe('engines', { skip: process.platform === 'linux' ? false : 'the machine\'s own browsers cannot be hidden' }, () => {
  test('the most recent engine that starts here opens a directory, never one older than its last', async (t) => {
    const { dir, cache, put, directory, install } = await machine(t)
    assert.equal((await install.status()).engine, null)
    await assert.rejects(install.choose(await directory()), { code: 'no_engine' })

    const working = await put(cache, 1255, '159.0.8154.6')
    const broken = await put(cache, 1300, '160.0.8200.1', 'no-library')
    const chosen = await install.choose(await directory())
    assert.deepEqual(chosen.engine, { path: working, source: 'playwright-cache' }, 'the next one, when the best cannot run')
    assert.match(chosen.userAgent, / Chrome\/159\.0\.0\.0 /)
    const { engine } = await install.status()
    assert.deepEqual([engine?.path, engine?.version, engine?.problem?.code], [broken, '160.0.8200.1', 'missing_libraries'], 'what an administrator can fix')
    assert.deepEqual((await readdir(join(dir, 'browser'))).filter((name) => name.startsWith('ua-')), [], 'nothing left of the trials')

    assert.equal((await install.choose(await directory('159.0.8154.99'))).engine.path, working, 'the same milestone, whatever the build')
    await assert.rejects(install.choose(await directory('160.0.8200.1')), { code: 'missing_libraries' }, 'the one it needs is here: what stops it is the answer')
    await assert.rejects(install.choose(await directory('161.0.1.1')), { code: 'engine_outdated', message: /last opened with Chromium 161, and the most recent browser of this server is Chromium 160/ })
  })

  test('an engine that could not say its version is judged on the one it runs with', async (t) => {
    const { cache, put, directory, install } = await machine(t)
    await put(cache, 1250, '158.0.0.1', 'no-version')
    await assert.rejects(install.choose(await directory('159.0.8154.6')), { code: 'engine_outdated', message: /last opened with Chromium 159, .* is Chromium 158/ })
    assert.match((await install.choose(await directory('158.0.0.9'))).userAgent, /Chrome\/158\./)
  })

  test('an engine is found whatever Playwright names its folder, which depends on its version and the processor', async (t) => {
    const { cache, put, directory, install } = await machine(t)
    const path = await put(cache, 1255, '159.0.8154.6')
    for (const name of ['chrome-linux', 'chrome-linux-arm64']) {
      await rename(dirname(path), join(cache, 'chromium-1255', name))
      assert.equal((await install.choose(await directory())).engine.path, join(cache, 'chromium-1255', name, 'chrome'))
      await rename(join(cache, 'chromium-1255', name), dirname(path))
    }
  })

  test('an engine updated or reverted behind the same file is judged on what it is now', async (t) => {
    const { dir, launcher, directory, install } = await machine(t)
    // As a distribution's launcher in front of a browser updated on its own.
    process.env.SILLAGE_BROWSER_EXECUTABLE = await launcher(join(dir, 'chromium-browser'), `read -r version < '${join(dir, 'version')}'; FAKE_CHROMIUM_VERSION="$version"`)
    const become = (version: string) => writeFile(join(dir, 'version'), `${version}\n`)
    await become('159.0.0.1')
    assert.match((await install.choose(await directory())).userAgent, /Chrome\/159\./)
    await become('161.0.0.1')
    assert.match((await install.choose(await directory('160.0.0.1'))).userAgent, /Chrome\/161\./, 'it would announce a version its headers contradict')
    await become('160.0.0.1')
    await assert.rejects(install.choose(await directory('161.0.0.1')), { code: 'engine_outdated' })
  })

  test('the engine taken from a Playwright cache is kept there, for as long as Sillage uses it', async (t) => {
    const { dir, cache, put, directory, install } = await machine(t)
    await put(cache, 1255, '159.0.8154.6')
    const links = () => readdir(join(cache, '.links')).catch(() => [] as string[])
    const until = async (count: number) => {
      for (let i = 0; i < 200 && (await links()).length !== count; i++) await delay(10)
      return links()
    }
    await install.choose(await directory())
    const [link] = await until(1)
    assert.ok(link)
    const reference = await readFile(join(cache, '.links', link), 'utf8')
    const { browsers } = JSON.parse(await readFile(join(reference, 'browsers.json'), 'utf8')) as { browsers: unknown[] }
    assert.deepEqual(browsers, [{ name: 'chromium', revision: '1255', installByDefault: true }], 'as Playwright reads it')

    // Another project's, which must stay.
    await writeFile(join(cache, '.links', 'another'), '/srv/app/node_modules/playwright-core')
    const own = await put(install.enginesDir, 1300, '160.0.8200.1')
    assert.deepEqual((await install.choose(await directory())).engine, { path: own, source: 'sillage' })
    assert.deepEqual(await until(1), ['another'])
    assert.equal(existsSync(join(dir, 'browser', 'engine-in-use')), false)
  })

  test('an update is offered over an older engine, and what it replaced goes at the next start', async (t) => {
    const { dir, cache, launcher, put, directory, install, tools } = await machine(t)
    await tools('160.0.8200.1')
    const update = async () => (await install.status()).engine?.update
    await put(cache, 1255, '159.0.8154.6')
    assert.equal(await update(), 160)
    const own = await put(install.enginesDir, 1300, '160.0.8200.1')
    assert.equal(await update(), null)

    // Downloaded by earlier versions of Sillage, or replaced since: an unknown one is left alone.
    await put(install.enginesDir, 1255, '159.0.8154.6')
    await put(install.enginesDir, 1290, '')
    await mkdir(join(install.enginesDir, 'chromium_headless_shell-1255'))
    await install.removeSuperseded()
    assert.deepEqual((await readdir(install.enginesDir)).sort(), ['chromium-1290', 'chromium-1300'])
    await put(install.enginesDir, 1310, '161.0.0.1', 'no-sandbox')
    await install.removeSuperseded()
    assert.equal((await install.choose(await directory())).engine.path, own, 'the one it was to replace, for as long as it does not start')

    // People's own browser updates itself, unless a profile already needs more than it.
    await rm(install.enginesDir, { recursive: true })
    await rm(cache, { recursive: true })
    const system = join(dir, 'bin', 'google-chrome')
    await launcher(system, 'FAKE_CHROMIUM_VERSION=158.0.0.1')
    assert.equal(await update(), null)
    await assert.rejects(install.choose(await directory('159.0.0.1')), { code: 'engine_outdated', message: /can update the browser under Settings/ })
    assert.equal(await update(), 160)
    await assert.rejects(install.choose(await directory('161.0.0.1')), { code: 'engine_outdated', message: /has to install a more recent one/ }, 'which the update would not be')
  })

  test('a browser of this machine that cannot run for Sillage does not keep a good one out', async (t) => {
    const { dir, launcher, put, directory, install, tools } = await machine(t)
    await tools('160.0.8200.1')
    const tried = async (fault: string) => {
      // Ubuntu's, a snap, may not write in hidden folders, whatever its version.
      await launcher(join(dir, 'bin', 'chromium'), `FAKE_CHROMIUM_VERSION=161.0.0.1 FAKE_CHROMIUM=${fault}`)
      await install.choose(await directory()).catch(() => {})
      const { engine } = await install.status()
      return [engine?.problem?.code, engine?.update]
    }
    assert.deepEqual(await tried('no-sandbox'), ['no_sandbox', null], 'another one would meet the same')
    const refusal = sandboxRefused(join(dir, 'bin', 'chromium'))
    assert.deepEqual((await install.status()).engine?.problem, { code: 'no_sandbox', message: refusal.message, allowWith: refusal.allowWith }, 'with what allows it on this very machine')
    assert.deepEqual(await tried('confined'), ['data_unwritable', 160])
    const own = await put(install.enginesDir, 1300, '160.0.8200.1')
    assert.equal((await install.choose(await directory())).engine.path, own)
    const { engine } = await install.status()
    assert.deepEqual([engine?.path, engine?.problem, engine?.update], [own, null, null])
  })

  test('an installation ends with an engine tried here, or with the reason it has none', async (t) => {
    const { dir, launcher, put, install, tools } = await machine(t)
    // As Playwright 1.66 ends when the download is refused: the cause comes first, under two stacks.
    const refused = ["Error: Download failed: server returned code 403 body 'no'", ...Array<string>(9).fill('    at IncomingMessage.emit (node:events:531:35)'),
      'Failed to install browsers', 'Error: Failed to download Chrome for Testing 160.0.8200.1, caused by', 'Error: Download failure, code=1', ...Array<string>(3).fill('    at ChildProcess.emit (node:events:519:28)')]
    await tools('160.0.8200.1', `console.error(${JSON.stringify(refused.join('\n'))}); process.exit(1)`)
    await assert.rejects(install.install(), /server returned code 403/)
    assert.match((await install.status()).error ?? '', /403/)

    const prepared = join(dir, 'prepared')
    await put(prepared, 1300, '160.0.8200.1', 'confined')
    await tools('160.0.8200.1', `require('node:fs').cpSync(${JSON.stringify(prepared)}, process.env.PLAYWRIGHT_BROWSERS_PATH, { recursive: true })`)
    await install.install()
    const { engine, error } = await install.status()
    assert.deepEqual([engine?.source, engine?.problem?.code, error], ['sillage', 'data_unwritable', null], 'known before any agent needs it')
    assert.equal(engine?.update, null, 'with nothing better to offer')

    // Found here rather than downloaded, it is tried as well.
    await rm(install.enginesDir, { recursive: true })
    await launcher(join(dir, 'bin', 'chromium'), 'FAKE_CHROMIUM=confined')
    await install.install()
    assert.equal((await install.status()).engine?.problem?.code, 'data_unwritable')
  })
})
