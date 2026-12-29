import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'

/**
 * Launch the packaged desktop app for real: server starts, window opens without
 * sign-in, hosted-server-only screens disappear, requests from outside the window
 * are refused, quitting stops the server. Then once more over a database the server
 * cannot open: the app must offer to try again, and leave with an error.
 *
 * Also opens a terminal that must execute in the platform shell (PowerShell on
 * Windows), and runs a scheduled-task check script through POSIX shell (Git for
 * Windows bash). With SILLAGE_CHECK_INSTALL=<cli> (or comma-separated list), installs
 * CLIs through bundled npm, then checks detection and --version.
 *
 * App profile (database, settings, log) uses a temporary directory through
 * SILLAGE_DESKTOP_USER_DATA. Linux needs a display (xvfb-run) and, where namespaces
 * are restricted (Ubuntu 24.04+), an AppArmor profile for the tested executable.
 *
 * Usage: node scripts/desktop-ui-check.mjs [executable]
 * (defaults to electron-builder output for the current platform)
 */
const root = fileURLToPath(new URL('../', import.meta.url))
const executable = process.argv[2] ?? join(root, 'apps/desktop/release', packagedApp())
const scratch = await mkdtemp(join(tmpdir(), 'sillage-desktop-check-'))
const userData = join(scratch, 'user-data')
const shots = join(scratch, 'shots')
await mkdir(shots)
let app

/**
 * Unpacked app where electron-builder leaves it: directory omits architecture for
 * x64 (`linux-unpacked`, `mac`) but includes it otherwise
 * (`linux-arm64-unpacked`, `mac-arm64`).
 */
function packagedApp() {
  if (process.platform === 'darwin') {
    return `${process.arch === 'x64' ? 'mac' : `mac-${process.arch}`}/Sillage.app/Contents/MacOS/Sillage`
  }
  if (process.platform === 'win32') {
    return `${process.arch === 'x64' ? 'win-unpacked' : `win-${process.arch}-unpacked`}/Sillage.exe`
  }
  return `${process.arch === 'x64' ? 'linux-unpacked' : `linux-${process.arch}-unpacked`}/sillage`
}

/**
 * What a silent CLI returns when run manually without probe timeout: its npm
 * launcher, then output, for reading in CI logs.
 */
function diagnose(path) {
  if (/\.cmd$/i.test(path)) console.log(`lanceur ${path} :\n${readFileSync(path, 'utf8')}`)
  const started = Date.now()
  const result = spawnSync(path, ['--version'], { shell: true, encoding: 'utf8', timeout: 120_000 })
  console.log(
    `${path} --version, ${Date.now() - started} ms : status=${result.status} error=${result.error?.message}\n` +
      `stdout: ${result.stdout}\nstderr: ${result.stderr}`,
  )
}

/** Raw HTTP request forging `Host`/`Origin` like a hostile page. */
function raw(port, path, headers) {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, headers }, (res) => {
      res.resume()
      resolve(res.statusCode)
    })
    req.on('error', reject)
    req.end()
  })
}

async function listening(port) {
  return raw(port, '/api/health', { host: `127.0.0.1:${port}` }).then(
    () => true,
    () => false,
  )
}

/** Records of the diagnostics the app keeps in its profile (`logs/performance.jsonl`). */
async function stages(profile) {
  const lines = await readFile(join(profile, 'logs/performance.jsonl'), 'utf8')
  return lines.split('\n').filter(Boolean).map((line) => JSON.parse(line))
}

try {
  app = await electron.launch({
    executablePath: executable,
    chromiumSandbox: true,
    env: { ...process.env, SILLAGE_DESKTOP_USER_DATA: userData },
    timeout: 120_000,
  })
  const page = await app.firstWindow({ timeout: 120_000 })
  await page.waitForLoadState('domcontentloaded')
  // First launch: launcher-created local account has its first run armed, and the window
  // opens there without account/password steps. Its last step leads into the welcome
  // conversation, or to first-project creation without a CLI, inside the application shell.
  await page.waitForURL(/\/bienvenue$/, { timeout: 60_000 })
  await page.getByRole('heading', { level: 1 }).first().waitFor()
  // The startup mark of index.html lets clicks through: left behind, it would cover the
  // interface without failing anything else here.
  await page.locator('#boot').waitFor({ state: 'detached', timeout: 10_000 })
  assert.equal(await page.evaluate(() => window.sillageDesktop?.window?.platform), process.platform)
  const titlebar = page.locator('.desktop-titlebar')
  assert.equal((await titlebar.boundingBox()).height, 36)
  assert.equal(await titlebar.evaluate((element) => getComputedStyle(element).getPropertyValue('-webkit-app-region')), 'drag')
  if (process.platform !== 'darwin') {
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMenuBarVisible()), false)
    await titlebar.getByRole('button', { name: /Menu de l’application|Application menu/ }).click()
    await page.keyboard.press('Escape')
  }

  assert.equal(await page.getByText(/Créer ton compte|Create your account/).count(), 0, 'pas de compte à créer en bureau')
  await page.screenshot({ path: join(shots, 'onboarding.png') })
  await page.getByRole('button', { name: /^(Commencer|Start)$/ }).click()
  await page.getByRole('button', { name: /^(Continuer avec |Continue with |Terminer$|Finish$)/ }).click()
  await page.waitForURL(/\/(discussions\/[^/]+|projects\/new)$/)
  if (!page.url().endsWith('/projects/new')) await page.goto(new URL('/projects/new', page.url()).href)
  // Application shell indicates the session is open: the rail's settings entry is a button that
  // names its update state after the label.
  await page.locator('[data-nav-rail]').getByRole('button', { name: /^(Réglages|Settings)/ }).first().waitFor({ timeout: 60_000 })
  // Desktop has one account: project creation does not ask whether it is shared.
  await page.getByLabel(/^(Nom du projet|Project name)$/).waitFor()
  assert.equal(await page.locator('[data-start-visibility]').count(), 0, 'pas de choix privé/partagé en bureau')

  const url = new URL(page.url())
  assert.equal(url.hostname, '127.0.0.1', `fenêtre sur ${page.url()}`)
  assert.notEqual(url.pathname, '/login', 'la fenêtre ne doit jamais montrer la connexion')
  const port = Number(url.port)

  const instance = await page.evaluate(() => fetch('/api/system/instance').then((response) => response.json()))
  assert.equal(instance.profile, 'desktop')
  assert.deepEqual(instance.capabilities, { passwordAuth: false, webPush: false, pwa: false, sharedProjects: false, publicConversationSharing: false, previewProxy: false, remoteAccess: true, automaticRestartResume: false })
  const version = await page.evaluate(() => fetch('/api/system/version').then((response) => response.json()))
  assert.equal(version.channel, 'desktop')

  assert.equal(await page.getByText(/Se déconnecter|Log out/).count(), 0, 'pas de déconnexion sans mot de passe')
  assert.equal(
    await page.evaluate(() => navigator.serviceWorker.getRegistrations().then((list) => list.length)),
    0,
    'aucun service worker en bureau',
  )
  await page.screenshot({ path: join(shots, 'home.png') })

  await page.goto(new URL('/settings', url).href)
  await page.getByRole('link', { name: /Apparence|Appearance/ }).first().waitFor()
  for (const hidden of [/^(Compte|Account)$/, /^(Comptes|Accounts)$/]) {
    assert.equal(await page.getByRole('link', { name: hidden }).count(), 0, `catégorie ${hidden} masquée`)
  }
  // The single Desktop account is admin: it decides whether files outside projects open.
  assert.equal(await page.getByRole('link', { name: /^(Fichiers|Files)/ }).count(), 1, 'catégorie Fichiers visible')
  await page.screenshot({ path: join(shots, 'settings.png') })
  // Without push, Notifications keeps the toast switches only: no Devices tab, nothing to subscribe.
  await page.locator('a[href="/settings/notifications"]').getByText('Notifications', { exact: true }).first().click()
  // The description lives in the page hint. Check what the user can actually turn on.
  const alerts = page.locator('[data-notification-alerts]')
  await alerts.locator('[data-alert-cell="app"]').getByRole('switch').first().waitFor()
  assert.equal(await alerts.locator('[data-alert-cell="devices"]').count(), 0, 'No push switches on Desktop')
  assert.equal(await page.getByRole('tab', { name: /^(Appareils|Devices)$/ }).count(), 0, 'pas d’onglet Appareils sans push')

  // Only the window talks to the server: another origin, another `Host` (DNS
  // rebinding), or a WebSocket from another local page are all rejected.
  const host = `127.0.0.1:${port}`
  assert.equal(await raw(port, '/api/health', { host }), 200)
  assert.equal(await raw(port, '/api/health', { host: `attacker.example:${port}` }), 403)
  assert.equal(await raw(port, '/api/auth/me', { host, origin: 'http://127.0.0.1:5173' }), 403)
  assert.equal(
    await raw(port, '/api/ws', {
      host,
      origin: 'http://localhost:3000',
      connection: 'Upgrade',
      upgrade: 'websocket',
      'sec-websocket-version': '13',
      'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
    }),
    403,
  )

  // Terminal runs the interactive platform shell through server pty. The expression
  // is evaluated only in output, never echoed input.
  const workspace = join(scratch, 'workspace')
  await mkdir(workspace)
  const project = await page.evaluate(async (workspacePath) => {
    const response = await fetch('/api/projects', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Essai', workspacePath }),
    })
    return response.json()
  }, workspace)
  assert.ok(project.id, `projet non créé : ${JSON.stringify(project)}`)
  // Exercise the real sandboxed preload, scoped server lookup and main-process policy.
  // Stop at the OS boundary: never launch an installer on a CI worker.
  const plugin = 'Essai & Démo.streamDeckPlugin'
  await writeFile(join(workspace, plugin), Buffer.from([80, 75, 0]))
  await writeFile(join(workspace, 'run.exe'), 'test')
  if (process.platform !== 'win32') {
    await symlink(plugin, join(workspace, 'archive.zip'))
    await writeFile(join(workspace, 'executable.zip'), 'test', { mode: 0o755 })
  }
  await app.evaluate(({ shell, dialog }, dir) => {
    const calls = []
    const { openPath, showItemInFolder } = shell
    const { showOpenDialog, showMessageBox } = dialog
    shell.openPath = async path => { calls.push(['open', path]); return '' }
    shell.showItemInFolder = path => { calls.push(['show', path]) }
    dialog.showOpenDialog = async (_window, options) => {
      calls.push(['pick', options.defaultPath])
      return { canceled: false, filePaths: [dir] }
    }
    dialog.showMessageBox = async () => { calls.push(['error']) }
    globalThis.finishFileCheck = () => {
      Object.assign(shell, { openPath, showItemInFolder })
      Object.assign(dialog, { showOpenDialog, showMessageBox })
      return calls
    }
  }, workspace)
  const vanished = 'removed.zip'
  await writeFile(join(workspace, vanished), 'test')
  const known = await page.evaluate(async ({ id, vanished }) => {
    const response = await fetch(`/api/projects/${id}/files/exist`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ desktop: true, paths: [vanished] }),
    })
    return response.json()
  }, { id: project.id, vanished })
  assert.deepEqual(known.files, [vanished])
  await rm(join(workspace, vanished))
  const results = await page.evaluate(async ({ id, plugin, workspace, vanished }) => {
    const files = window.sillageDesktop.files
    const base = `/api/projects/${id}`
    return [
      await files.chooseDirectory(workspace),
      await files.perform({ action: 'open', base, path: plugin }),
      await files.perform({ action: 'reveal', base, path: plugin }),
      await files.perform({ action: 'open', base, path: 'run.exe' }),
      await files.perform({ action: 'open', base, path: vanished }),
      await files.perform({ action: 'open', base, path: 'archive.zip' }),
      await files.perform({ action: 'open', base, path: 'executable.zip' }),
      await files.perform({ action: 'open', base: '/api/invalid', path: plugin }),
      await files.perform({ action: 'folder', path: workspace }),
      await files.perform({ action: 'folder', path: workspace + '/run.exe' }),
    ]
  }, { id: project.id, plugin, workspace, vanished })
  const fileCalls = await app.evaluate(() => globalThis.finishFileCheck())
  const real = await realpath(workspace)
  assert.deepEqual(results, [workspace, true, true, false, false, false, false, false, true, false])
  assert.deepEqual(fileCalls, [
    ['pick', workspace], ['open', join(real, plugin)],
    process.platform === 'linux' ? ['open', real] : ['show', join(real, plugin)],
    ['open', real], ['error'],
  ])

  const input = process.platform === 'win32' ? 'Write-Output ("sillage-" + (40 + 2))\r' : 'echo sillage-$((40 + 2))\r'
  const terminal = await page.evaluate(
    async ({ projectId, input }) => {
      const opened = await fetch(`/api/projects/${projectId}/terminals`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }).then((response) => response.json())
      return await new Promise((resolve) => {
        const socket = new WebSocket(`ws://${location.host}/api/projects/${projectId}/terminal?terminalId=${opened.id}`)
        let output = ''
        const done = (ok) => {
          clearTimeout(timer)
          socket.close()
          resolve({ ok, output: output.slice(-800) })
        }
        const timer = setTimeout(() => done(false), 30_000)
        socket.onmessage = (event) => {
          const message = JSON.parse(event.data)
          if (message.t === 'ready') socket.send(JSON.stringify({ t: 'input', data: input }))
          if (message.t === 'output') output += message.data
          if (output.includes('sillage-42')) done(true)
        }
        socket.onerror = () => done(false)
      })
    },
    { projectId: project.id, input },
  )
  assert.ok(terminal.ok, `le terminal n'a pas exécuté la commande : ${JSON.stringify(terminal.output)}`)

  // Check scripts use POSIX shell, Git for Windows bash on Windows: the arithmetic
  // expression yields 42 only in a POSIX shell.
  const check = await page.evaluate(
    (projectId) =>
      fetch(`/api/projects/${projectId}/schedules/check-test`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ script: 'echo "sillage-$((40 + 2)) $(uname -s)"', timeoutSeconds: 30 }),
      }).then((response) => response.json()),
    project.id,
  )
  assert.match(check.stdout ?? '', /sillage-42/, `script de vérification : ${JSON.stringify(check)}`)
  console.log(`script de vérification : ${check.stdout.trim()}`)

  // CLI installs through bundled npm then runs through its npm launcher: on Windows,
  // a `.cmd` the server must read. Sequentially: two installs in one npm prefix
  // would interfere.
  for (const cli of (process.env.SILLAGE_CHECK_INSTALL ?? '').split(',').map((name) => name.trim()).filter(Boolean)) {
    const started = await page.evaluate((name) => fetch(`/api/agents/${name}/install`, { method: 'POST' }).then((r) => r.status), cli)
    assert.equal(started, 202)
    let agent
    for (let i = 0; i < 120; i++) {
      await delay(5000)
      const list = await page.evaluate(() => fetch('/api/agents?refresh=1').then((r) => r.json()))
      agent = list.agents.find((entry) => entry.agent === cli)
      if (agent.install.status !== 'running') break
    }
    assert.equal(agent.install.status, 'idle', `installation de ${cli} : ${JSON.stringify(agent.install)}`)
    assert.ok(agent.installed && agent.managed, `${cli} non détecté : ${JSON.stringify(agent)}`)
    if (!agent.version) diagnose(agent.path)
    assert.ok(agent.version, `${cli} ne répond pas à --version : ${JSON.stringify(agent)}`)
    console.log(`${cli} ${agent.version} installé : ${agent.path}`)
  }

  // Session traveled through launcher pipe, never logs.
  const log = await readFile(join(userData, 'logs/server.log'), 'utf8')
  const cookie = (await page.context().cookies()).find((entry) => entry.name === 'sillage_session')
  assert.ok(cookie, 'cookie de session posé par le lanceur')
  assert.ok(!log.includes(cookie.value), 'la session ne doit pas apparaître dans le journal')

  await app.close()
  app = undefined
  for (let i = 0; i < 50 && (await listening(port)); i++) await delay(200)
  assert.equal(await listening(port), false, 'quitter l’app arrête son serveur')

  // What the exported diagnostics say of this launch. Printed: on a CI runner, these are
  // the startup times of a real Windows or macOS.
  const timeline = await stages(userData)
  const took = (stage) => timeline.find((record) => record.stage === stage)?.metrics.ms
  for (const stage of ['server-ready', 'interface-ready', 'server-stop']) {
    assert.equal(typeof took(stage), 'number', `étape ${stage} absente du journal de diagnostic`)
  }
  console.log(`démarrage : serveur prêt en ${took('server-ready')} ms, interface en ${took('interface-ready')} ms ; arrêt du serveur en ${took('server-stop')} ms`)
  // With the terminal of this check still open and a WebSocket upgrade refused above: a
  // server that waits for that connection, or that exits while the terminal's console is
  // closing (Windows), lasts until the app's bound, and a relaunch or an installer then
  // finds Sillage still running.
  assert.ok(took('server-stop') < 3000, `le serveur a mis ${took('server-stop')} ms à s'arrêter`)

  // A database the server cannot open: it exits while starting, every time. The app tries
  // again by itself once, then asks; here "Try again" once, then "Quit".
  const broken = join(scratch, 'broken')
  await mkdir(join(broken, 'data'), { recursive: true })
  await writeFile(join(broken, 'data/sillage.db'), 'not a database\n'.repeat(400))
  const asked = join(scratch, 'asked.jsonl')
  await writeFile(asked, '')
  const refused = await electron.launch({
    executablePath: executable,
    chromiumSandbox: true,
    env: { ...process.env, SILLAGE_DESKTOP_USER_DATA: broken },
    timeout: 120_000,
  })
  const failing = refused.process()
  const exited = new Promise((resolve) => failing.once('exit', (code, signal) => resolve(signal ?? code)))
  try {
    // A native dialog, out of Playwright's reach: answered from the main process, which
    // has the pause before its own retry to receive this.
    await refused.evaluate(({ dialog }, file) => {
      const { appendFileSync } = process.mainModule.require('node:fs')
      let calls = 0
      dialog.showMessageBoxSync = (...args) => {
        const options = args.at(-1)
        appendFileSync(file, `${JSON.stringify({ buttons: options.buttons, detail: options.detail, attached: args.length > 1 })}\n`)
        return ++calls === 1 ? 0 : options.buttons.length - 1
      }
    }, asked)
    const code = await Promise.race([exited, delay(90_000, 'timeout', { ref: false })])
    const dialogs = (await readFile(asked, 'utf8')).split('\n').filter(Boolean).map((line) => JSON.parse(line))
    assert.equal(dialogs.length, 2, `une question après le nouvel essai silencieux, une après « Réessayer » : ${JSON.stringify(dialogs)}`)
    assert.equal(dialogs[0].buttons.length, 3, 'réessayer, télécharger, quitter')
    assert.ok(dialogs[0].attached, 'la question doit tenir à la fenêtre de démarrage')
    assert.match(dialogs[0].detail, /server\.log/, 'la question dit où lire le journal')
    assert.equal(code, 1, 'un démarrage abandonné se termine en erreur')
    assert.deepEqual((await stages(broken)).filter((record) => record.stage === 'server-start-failed').map((record) => record.metrics.items), [1, 2, 3])
    console.log(`démarrage impossible : ${dialogs[0].detail.split('\n')[0]}`)
  } finally {
    // Stuck behind a dialog nobody answers, the app would not hear a request to close.
    if (failing.exitCode === null && failing.signalCode === null) failing.kill('SIGKILL')
  }

  console.log(`desktop-ui-check : ok (captures dans ${shots})`)
} finally {
  await app?.close().catch(() => {})
  if (process.env.KEEP_DESKTOP_CHECK !== '1') await rm(scratch, { recursive: true, force: true })
}
