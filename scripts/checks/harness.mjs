import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { json } from 'node:stream/consumers'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import ts from 'typescript'

/**
 * Shared harness for UI checks, so a new check stops copying freePort(), run() and ready(), the
 * demo seed, the server start and the sign-in, and stops pinning French labels by hand.
 *
 *   import { mountComponent, startStack, t } from './checks/harness.mjs'
 *
 *   const stack = await startStack({ config: disabledAgents('claude', 'codex') })
 *   try {
 *     await stack.page.goto('/settings/api')
 *     await stack.page.getByRole('button', { name: t('apiTokens.new'), exact: true }).click()
 *     assert.deepEqual(stack.errors, [])
 *   } finally {
 *     await stack.stop()
 *   }
 *
 * startStack() runs a disposable Sillage: the server from source on a free port, with its own
 * config (`config`, TOML text or a function of the folder) and data in a temporary folder
 * (`stack.data`; the server's own lives in data/data), the demo database (`seed`: alex /
 * sillage-demo, three projects), the Vite dev server in front of it (`web: 'dist'` serves
 * apps/web/dist from the server instead: build it first; `'build'` builds the current sources in
 * the folder and serves those), and a Chromium context signed in, whose
 * `baseURL` lets checks write `page.goto('/settings')`. `server: false` keeps Vite alone, for a
 * component whose API the check mocks with page.route(). The stack also gives `base`, `api`,
 * `env`, `browser`, `errors` (the page's uncaught errors), `newContext()` for more contexts with
 * the same defaults, `signIn(context, credentials)` and `run(label, args)` for another Node
 * process. `profile: 'desktop'` is the edition of Sillage Desktop without Electron: one account,
 * which the server signs in for its launcher, the bridge the app's window gives the page, and a
 * web build, since that server answers at its own address only and not behind Vite.
 * stop() closes the browser, stops every process and removes the folder; when startStack itself
 * fails it has already done so, and a check that dies without calling it still loses its processes
 * and folder with it.
 *
 * mountComponent(page, 'src/components/chat/UsagePanel.tsx', props) renders one component through
 * the dev-only apps/web/check.html, inside the app's providers, instead of Vite internals.
 *
 * t(key, vars) reads the web's catalog in French, the language checks run in; translator('en')
 * gives the English one. A label renamed in the catalog then no longer breaks the checks.
 *
 * Nothing here needs systemd-run or a user D-Bus, which CI has none of. On a Sillage host, it is
 * the whole check that runs outside the daemon's cgroup: `systemd-run --user … pnpm test:<name>`.
 */

const root = join(import.meta.dirname, '../..')
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const viteBin = join(webDir, 'node_modules/vite/bin/vite.js')

export const DEMO_LOGIN = { username: 'alex', password: 'sillage-demo' }

/** A config.toml turning the named CLIs off, so the server probes none of them. */
export const disabledAgents = (...agents) => agents.map((agent) => `[agents.${agent}]\nenabled = false\n`).join('')

export async function freePort() {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  return port
}

/** Waits until `url` answers 2xx; fails at once with the process's output if it exits first. */
export async function waitReady(url, child, { timeoutMs = 60_000 } = {}) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`${child.label} exited (${child.exitCode}):\n${child.diagnostics}`)
    if (await fetch(url).then((response) => response.ok).catch(() => false)) return
    await delay(100)
  }
  throw new Error(`${child.label} did not answer ${url}:\n${child.diagnostics}`)
}

/** Stacks not stopped yet: the exit hook below kills what a check that died early left running. */
const live = new Set()
process.once('exit', () => {
  for (const stack of live) {
    for (const child of stack.processes) if (child.exitCode === null) child.kill('SIGKILL')
    rmSync(stack.data, { recursive: true, force: true })
  }
})
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await Promise.allSettled([...live].map((stack) => stack.stop()))
    process.exit(signal === 'SIGINT' ? 130 : 143)
  })
}

export async function startStack({
  config = '',
  server = true,
  profile = 'server',
  seed = server && profile === 'server',
  login = seed ? DEMO_LOGIN : null,
  web = profile === 'desktop' ? 'build' : 'dev',
  browser: withBrowser = true,
  locale = 'fr',
  viewport = { width: 1440, height: 900 },
  // Full Chromium with its sandbox, as most checks launched it: the server's AppArmor profile
  // covers that build.
  launch = { channel: 'chromium', chromiumSandbox: true },
  env: extraEnv = {},
} = {}) {
  const data = await mkdtemp(join(tmpdir(), 'sillage-check-'))
  const processes = []
  let browser
  let stopping
  const stack = { data, profile, processes }
  const desktop = profile === 'desktop'

  /**
   * A Node process the stack stops with the rest; its output's tail explains a failure. `stdio`
   * can open more pipes: the desktop profile announces itself on fd 3.
   */
  stack.run = (label, args, { cwd = serverDir, env = stack.env, stdio = 'pipe' } = {}) => {
    const child = spawn(process.execPath, args, { cwd, env, stdio })
    child.label = label
    child.diagnostics = ''
    for (const stream of [child.stdout, child.stderr]) {
      stream?.on('data', (chunk) => { child.diagnostics = (child.diagnostics + chunk).slice(-6000) })
    }
    processes.push(child)
    return child
  }

  stack.stop = () => {
    stopping ??= (async () => {
      await browser?.close().catch(() => {})
      // SIGTERM lets the server close its database and children; SIGKILL if it hangs.
      await Promise.all(processes.filter((child) => child.exitCode === null && child.signalCode === null).map(async (child) => {
        const exited = once(child, 'exit')
        child.kill('SIGTERM')
        const timer = setTimeout(() => child.kill('SIGKILL'), 10_000)
        await exited
        clearTimeout(timer)
      }))
      await rm(data, { recursive: true, force: true })
      live.delete(stack)
    })()
    return stopping
  }
  live.add(stack)

  try {
    const apiPort = await freePort()
    // Without a server, Vite's /api proxy still points at this free port rather than its default
    // 7317, where a developer's own Sillage may answer a request the check forgot to mock.
    stack.api = `http://127.0.0.1:${apiPort}`
    const configPath = join(data, 'config.toml')
    await writeFile(configPath, typeof config === 'function' ? config(data) : config)
    if (web === 'dist' && !existsSync(join(webDir, 'dist/index.html'))) {
      throw new Error('apps/web/dist is missing: run NODE_ENV=production pnpm --filter @sillage/web build first')
    }
    const webRoot = web === 'dist' ? join(webDir, 'dist') : join(data, 'web')
    if (web === 'build') {
      // Before the server, which looks for index.html once, at its start. The service worker's build
      // leaves a folder in the temporary one, here gone with the stack.
      const build = stack.run('web build', [viteBin, 'build', '--outDir', webRoot], { cwd: webDir, env: { ...process.env, NODE_ENV: 'production', TMPDIR: data } })
      const [code] = await once(build, 'exit')
      if (code !== 0) throw new Error(`The web build failed (${code}):\n${build.diagnostics}`)
    }
    stack.env = {
      ...process.env,
      NODE_ENV: 'development',
      SILLAGE_PORT: String(apiPort),
      SILLAGE_HOST: '127.0.0.1',
      SILLAGE_CONFIG: configPath,
      SILLAGE_DATA_DIR: join(data, 'data'),
      // Behind Vite, a folder without index.html: the server then serves no web of its own.
      SILLAGE_WEB_ROOT: webRoot,
      ...extraEnv,
    }
    // Inherited from the daemon in an agent's shell, they would let this server update the
    // production install (scratch-server-prod-guard.test.ts).
    delete stack.env.SILLAGE_INSTALL_DIR
    delete stack.env.SILLAGE_UPDATE_CHANNEL

    const waits = []
    let session
    if (server) {
      const child = stack.run('server', ['--import', 'tsx', 'src/main.ts'], desktop
        ? { env: { ...stack.env, SILLAGE_PROFILE: 'desktop', SILLAGE_HANDSHAKE_FD: '3' }, stdio: ['pipe', 'pipe', 'pipe', 'pipe'] } : {})
      waits.push(waitReady(`${stack.api}/api/health`, child))
      if (desktop) waits.push(json(child.stdio[3]).then((announced) => { session = announced.session }))
    }
    if (web === 'dev') {
      const webPort = await freePort()
      const vite = stack.run('vite', [viteBin, '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], { cwd: webDir })
      stack.base = `http://127.0.0.1:${webPort}`
      waits.push(waitReady(stack.base, vite))
    } else {
      stack.base = stack.api
    }
    await Promise.all(waits)
    if (seed) {
      // After the start, as the scripts always did: the seed's running sessions stay running.
      const seeding = stack.run('demo seed', ['--import', 'tsx', 'src/cli/demo-seed.ts'])
      const [code] = await once(seeding, 'exit')
      if (code !== 0) throw new Error(`The demo seed failed (${code}):\n${seeding.diagnostics}`)
    }

    if (withBrowser) {
      browser = await chromium.launch(launch)
      stack.browser = browser
      stack.signIn = async (context, credentials = login) => {
        if (desktop) return context.addCookies([{ name: 'sillage_session', value: session, url: stack.base }])
        const response = await context.request.post('/api/auth/login', { data: credentials })
        if (!response.ok()) throw new Error(`Sign-in as ${credentials.username} failed: ${response.status()} ${await response.text()}`)
      }
      /** A context with the harness's defaults; `signIn: false` leaves it signed out. */
      stack.newContext = async ({ locale: language = locale, signIn = desktop || Boolean(login), ...options } = {}) => {
        const context = await browser.newContext({ baseURL: stack.base, viewport, locale: language === 'fr' ? 'fr-FR' : 'en-US', serviceWorkers: 'block', ...options })
        // Top frame of the app only: the PDF viewer's frame has no storage and would throw.
        await context.addInitScript(([origin, language]) => {
          if (window === window.top && location.origin === origin) localStorage.setItem('sillage.locale', language)
        }, [new URL(stack.base).origin, language])
        if (desktop) {
          await context.addInitScript(() => {
            const nothing = async () => {}
            window.sillageDesktop = {
              window: { platform: 'linux', menu: nothing, colors: nothing, layout: nothing },
              updates: { state: async () => ({ status: 'idle', checkedAt: null }), subscribe: () => () => {}, check: nothing, install: nothing },
            }
          })
        }
        if (signIn) await stack.signIn(context)
        return context
      }
      stack.context = await stack.newContext()
      stack.page = await stack.context.newPage()
      stack.errors = []
      stack.page.on('pageerror', (error) => stack.errors.push(error.message))
    }
    return stack
  } catch (error) {
    await stack.stop()
    throw error
  }
}

/**
 * Renders the component exported by `modulePath` (relative to apps/web) on check.html, inside the
 * app's query client, router and tooltip providers (apps/web/src/check.tsx). Props cross as JSON;
 * name function props in `options.callbacks` to receive recorders instead. The page needs the
 * stack's `baseURL`, or to be on check.html already, e.g. to seed storage before the mount.
 * Options: `export`, `locale` ('fr'), `theme` ('dark'), `route` ('/'), `callbacks`.
 */
export async function mountComponent(page, modulePath, props = {}, options = {}) {
  if (!page.url().includes('/check.html')) await page.goto('/check.html')
  await page.waitForFunction(() => typeof window.__mount === 'function')
  await page.evaluate(([path, props, options]) => window.__mount(path, props, options), [modulePath, props, options])
  return {
    rerender: (next) => page.evaluate((next) => window.__check.render(next), next),
    calls: () => page.evaluate(() => window.__check.calls),
  }
}

/** Pastes `text` into a field, which Playwright only types or fills. */
export const paste = (field, text) => field.evaluate((node, text) => {
  const clipboardData = new DataTransfer()
  clipboardData.setData('text/plain', text)
  node.focus()
  node.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
}, text)

/** What the page still holds of what its forms sent, passwords included, and of what it read: only React leads to its query client. */
export const sentAndKept = (page) => page.evaluate(() => {
  const root = document.querySelector('#root')
  let fiber = root[Object.keys(root).find((key) => key.startsWith('__reactContainer$'))].stateNode.current
  while (!fiber.memoizedProps?.client) fiber = fiber.child
  const { client } = fiber.memoizedProps
  return JSON.stringify([client.getMutationCache().getAll().map(({ state }) => state.variables), client.getQueryCache().getAll().map(({ state }) => state.data)])
})

/**
 * Loads a catalog module and the relative modules it imports (catalog-en.ts spreads export-en.ts).
 * Transpiled with the TypeScript compiler rather than Node's type stripping, which cannot resolve
 * the catalogs' extensionless imports.
 */
function loadModule(file, cache = new Map()) {
  if (cache.has(file)) return cache.get(file).exports
  const module = { exports: {} }
  cache.set(file, module)
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const require = (specifier) => {
    if (!specifier.startsWith('.')) throw new Error(`${file} imports ${specifier}: the harness reads catalogs built from relative modules only`)
    return loadModule(`${join(dirname(file), specifier.replace(/\.[cm]?[jt]s$/, ''))}.ts`, cache)
  }
  new Function('exports', 'require', 'module', outputText)(module.exports, require, module)
  return module.exports
}

const catalogs = new Map()
function catalog(locale) {
  if (!catalogs.has(locale)) {
    const messages = loadModule(join(webDir, `src/lib/i18n/catalog-${locale}.ts`))[locale]
    if (!messages) throw new Error(`apps/web/src/lib/i18n/catalog-${locale}.ts exports no \`${locale}\` catalog`)
    catalogs.set(locale, messages)
  }
  return catalogs.get(locale)
}

/**
 * `t` for one language, written the way the app writes it (lib/i18n `interpolate`): `{name}`
 * markers replaced, unknown ones left visible, English for a key the language lacks. A key that
 * exists in no catalog throws, rather than letting a check look for "undefined".
 */
export function translator(locale = 'fr') {
  return (key, vars) => {
    const template = catalog(locale)[key] ?? catalog('en')[key]
    if (template === undefined) throw new Error(`No message "${key}" in apps/web/src/lib/i18n/catalog-en.ts`)
    if (!vars) return template
    return template.replace(/\{(\w+)\}/g, (whole, name) => (name in vars ? String(vars[name]) : whole))
  }
}

export const t = translator('fr')
