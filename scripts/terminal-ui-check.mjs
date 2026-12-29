import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { fingerOn } from './checks/touch.mjs'

// The panel terminal end to end, against a real server, shells and MCP server: typing, renaming,
// the directory a `cd` reaches, search, text size, theme colours, reconnecting without stray
// characters, a bell in a hidden tab (tab marker and notification), sending a selection to the
// composer, a localhost link opening Preview, the touch key bar on a phone, a finger that scrolls,
// flings and selects there, the size shared between
// devices, and a server restart followed by a relaunch in the same tab. Text is read from the DOM
// renderer (WebGL disabled); a last pass renders with WebGL (llvmpipe) for the screenshots.
// Screenshots go to TERMINAL_SHOTS or a temporary directory.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-terminal-check-'))
const shots = process.env.TERMINAL_SHOTS ?? (await mkdtemp(join(tmpdir(), 'sillage-terminal-shots-')))
const processes = []
let browser

async function freePort() {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  return port
}

function run(args, cwd, env) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: 'pipe' })
  processes.push(child)
  child.diagnostics = ''
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => { child.diagnostics = (child.diagnostics + chunk).slice(-6000) })
  }
  return child
}

async function ready(url, child) {
  for (let i = 0; i < 200; i++) {
    if (child.exitCode !== null) throw new Error(child.diagnostics)
    if (await fetch(url).then((response) => response.ok).catch(() => false)) return
    await delay(100)
  }
  throw new Error(`Server did not start: ${child.diagnostics}`)
}

async function mcp(env, conversationId, projectId, name, args) {
  const child = spawn(process.execPath, [join(serverDir, 'src/mcp/sillage-mcp.mjs')], {
    env: { ...process.env, SILLAGE_MCP_DB: join(env.SILLAGE_DATA_DIR, 'sillage.db'), SILLAGE_MCP_PROJECT: projectId, SILLAGE_MCP_CONVERSATION: conversationId },
  })
  let stdout = ''
  child.stdout.on('data', (chunk) => { stdout += chunk })
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) + '\n')
  for (let i = 0; i < 300 && !stdout.includes('\n'); i++) await delay(100)
  child.kill()
  return JSON.parse(stdout).result
}

/** Text of the visible terminal, from the DOM renderer. */
const screen = async (page) => (await page.locator('.xterm-rows').filter({ visible: true }).first().innerText())
  // The DOM renderer draws spaces as no-break spaces.
  .replace(/\u00a0/g, ' ').replace(/ +$/gm, '')

async function waitForScreen(page, pattern, label, timeout = 10_000) {
  const deadline = Date.now() + timeout
  let text = ''
  while (Date.now() < deadline) {
    text = await screen(page).catch(() => '')
    if (pattern.test(text)) return text
    await delay(100)
  }
  throw new Error(`${label}: ${pattern} not on screen:\n${text}`)
}

async function typeLine(page, line) {
  await page.locator('.xterm-helper-textarea').filter({ visible: true }).first().focus()
  await page.keyboard.type(line)
  await page.keyboard.press('Enter')
}

try {
  const apiPort = await freePort()
  const webPort = await freePort()
  const home = join(data, 'home')
  await mkdir(home, { recursive: true })
  const config = join(data, 'config.toml')
  await writeFile(config, '[agents.codex]\nenabled = false\n[agents.opencode]\nenabled = false\n')
  const env = {
    ...process.env,
    SILLAGE_PORT: String(apiPort),
    SILLAGE_HOST: '127.0.0.1',
    SILLAGE_CONFIG: config,
    SILLAGE_DATA_DIR: join(data, 'data'),
    SILLAGE_WEB_ROOT: join(data, 'web'),
    // A predictable shell and prompt, and nothing of the real home (rc files, CLI sign-ins).
    SHELL: '/bin/bash',
    HOME: home,
    PS1: '$ ',
  }
  // A scratch server must never pass for the production install (updates act on it).
  delete env.SILLAGE_INSTALL_DIR
  delete env.SILLAGE_UPDATE_CHANNEL
  let server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  const base = `http://127.0.0.1:${webPort}`
  await Promise.all([ready(`http://127.0.0.1:${apiPort}/api/health`, server), ready(base, vite)])
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  const [seedCode] = await once(seed, 'exit')
  assert.equal(seedCode, 0, seed.diagnostics)

  // WebGL off: the DOM renderer keeps text readable for assertions.
  browser = await chromium.launch({ args: ['--disable-webgl', '--disable-webgl2'] })
  const newContext = async (options) => {
    const context = await browser.newContext({ locale: 'fr-FR', serviceWorkers: 'block', ...options })
    await context.addInitScript((origin) => {
      if (window !== window.top || location.origin !== origin) return
      localStorage.setItem('sillage.locale', 'fr')
      localStorage.setItem('sillage.panelOpen', '1')
      // Keep the terminal sockets reachable, to cut them as a network would.
      const Native = window.WebSocket
      window.__terminalSockets = []
      window.WebSocket = class extends Native {
        constructor(url, protocols) {
          super(url, protocols)
          if (String(url).includes('/terminal?')) window.__terminalSockets.push(this)
        }
      }
    }, new URL(base).origin)
    const login = await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
    assert.ok(login.ok())
    return context
  }

  const desktopContext = await newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] })
  const api = async (path) => (await desktopContext.request.get(`${base}${path}`)).json()
  const project = (await api('/api/projects')).find((entry) => entry.name === 'Nimbus')
  const conversation = (await api(`/api/projects/${project.id}/conversations`))[0]
  assert.ok(conversation, 'Nimbus has a demo conversation')
  const terminals = () => api(`/api/projects/${project.id}/terminals`)

  // Previews configured: a localhost link must open the Preview tab.
  // GET lists them; POST signs in to the page the Preview tab opens, which records the asked page.
  const previewOpens = []
  await desktopContext.route('**/api/previews', (route) => {
    if (route.request().method() !== 'POST') {
      return route.fulfill({ json: { mode: 'proxy', domain: 'preview.test', listenerPort: null, targets: [] } })
    }
    previewOpens.push(route.request().postDataJSON())
    return route.fulfill({ json: { url: 'about:blank', address: 'https://p5173.preview.test/' } })
  })

  const page = await desktopContext.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`${base}/p/${project.id}/c/${conversation.id}`)
  await page.getByRole('button', { name: 'Terminaux', exact: true }).click()
  await page.getByRole('button', { name: 'Nouveau terminal' }).first().click()
  await waitForScreen(page, /\$$/m, 'prompt')

  // Typing, and an agent reading the same screen.
  await typeLine(page, 'echo hello-term')
  await waitForScreen(page, /^hello-term$/m, 'echo output')
  const read = await mcp(env, conversation.id, project.id, 'read_terminal', { terminal: 'shell 1' })
  assert.equal(read.isError, undefined, read.content[0]?.text)
  assert.match(read.content[0].text, /\nhello-term\n/)

  // Renaming in place.
  await page.getByRole('button', { name: /^shell 1/ }).dblclick()
  await page.getByRole('textbox', { name: 'Renommer shell 1' }).fill('build')
  await page.keyboard.press('Enter')
  for (let i = 0; i < 50 && (await terminals())[0].title !== 'build'; i++) await delay(100)
  assert.equal((await terminals())[0].title, 'build')

  // The tab follows a `cd`.
  await typeLine(page, 'cd /tmp')
  await page.getByRole('button', { name: /^build\s*tmp/ }).waitFor({ timeout: 5000 })

  // Search in the history.
  await page.locator('.xterm-helper-textarea').filter({ visible: true }).first().focus()
  await page.keyboard.press('Control+Shift+F')
  await page.getByRole('searchbox', { name: 'Rechercher dans le terminal' }).fill('hello-term')
  await page.getByText(/^\d+\/\d+$/).waitFor({ timeout: 5000 })
  await page.screenshot({ path: join(shots, 'desktop-search.png') })
  await page.keyboard.press('Escape')
  assert.equal(await page.getByRole('searchbox', { name: 'Rechercher dans le terminal' }).count(), 0)

  // Text size, per device.
  await page.keyboard.press('Control+Equal')
  assert.equal(await page.evaluate(() => localStorage.getItem('sillage.terminal.fontSize')), '14')
  await page.keyboard.press('Control+Digit0')
  assert.equal(await page.evaluate(() => localStorage.getItem('sillage.terminal.fontSize')), null)
  // On AZERTY « + » takes Shift, and the key of 0 writes « à ».
  const keys = await page.context().newCDPSession(page)
  const typed = async (key, code, modifiers) => {
    for (const type of ['rawKeyDown', 'keyUp']) await keys.send('Input.dispatchKeyEvent', { type, key, code, modifiers })
    return page.evaluate(() => localStorage.getItem('sillage.terminal.fontSize'))
  }
  assert.equal(await typed('+', 'Equal', 2 | 8), '14')
  assert.equal(await typed('à', 'Digit0', 2), null)
  assert.equal(await typed('-', 'Digit6', 2), '12')
  assert.equal(await typed('0', 'Digit0', 2 | 8), null)

  // Tab and F6 are the shell's: the field says which key leaves it.
  const field = page.getByRole('textbox', { name: 'Terminal, Maj F6 pour en sortir' }).filter({ visible: true }).first()
  await field.focus()
  await page.keyboard.press('Shift+F6')
  assert.ok(await page.evaluate(() => !document.activeElement?.closest('.xterm')))
  await field.focus()

  // Theme: the terminal follows a switch, with a light background on the light theme.
  // The terminal's background: the first painted colour in its tree (then cursor, scrollbar).
  const background = () => page.locator('.xterm').filter({ visible: true }).first().evaluate((terminal) => {
    const painted = [terminal, ...terminal.querySelectorAll('*')].map((node) => getComputedStyle(node).backgroundColor)
    return painted.find((color) => color !== 'rgba(0, 0, 0, 0)' && color !== 'rgb(0, 0, 0)') ?? ''
  })
  const lightness = (color) => color.match(/\d+/g).slice(0, 3).map(Number).reduce((sum, value) => sum + value, 0) / 3
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  await delay(300)
  const darkBackground = await background()
  await page.screenshot({ path: join(shots, 'desktop-dark.png') })
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light' })
  await delay(300)
  const lightBackground = await background()
  assert.ok(lightness(darkBackground) < 60, `dark background expected, got ${darkBackground}`)
  assert.ok(lightness(lightBackground) > 180, `light background expected, got ${lightBackground}`)
  await typeLine(page, "printf '\\e[31mred \\e[33myellow \\e[37mwhite \\e[90mgrey\\e[0m\\n'")
  await page.screenshot({ path: join(shots, 'desktop-light.png') })
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })

  // A dropped connection reconnects and redraws, and leaves nothing typed in the shell: queries
  // earlier programs sent (background colour, device attributes) are not answered again.
  await typeLine(page, "printf '\\e]11;?\\a\\e[c'")
  await delay(300)
  await page.keyboard.press('Control+C')
  await page.evaluate(() => window.__terminalSockets.forEach((socket) => socket.close()))
  await page.getByText('Connexion perdue, reconnexion…').waitFor({ timeout: 5000 })
  await page.getByText('Connexion perdue, reconnexion…').waitFor({ state: 'detached', timeout: 10000 })
  await waitForScreen(page, /^hello-term$/m, 'screen redrawn after reconnecting')
  await typeLine(page, 'echo marker-$((40+2))')
  await waitForScreen(page, /^marker-42$/m, 'command after reconnecting')
  const afterReconnect = (await mcp(env, conversation.id, project.id, 'read_terminal', { terminal: 'build', lines: 5 })).content[0].text
  assert.match(afterReconnect, /\$ echo marker-\$\(\(40\+2\)\)\nmarker-42/, afterReconnect)

  // A bell in a hidden tab: a marker on its tab, and a notification since nobody watches it.
  // The first free name: the first terminal is called build now.
  await page.getByRole('button', { name: 'Nouveau terminal' }).first().click()
  await page.getByRole('button', { name: /^shell 1/ }).waitFor()
  await waitForScreen(page, /^(?![\s\S]*hello-term)[\s\S]*\$$/m, 'second terminal shown with its prompt')
  await typeLine(page, "sleep 1.5; printf '\\a'")
  await page.getByRole('button', { name: /^build/ }).click()
  await page.getByLabel('A sonné en ton absence').waitFor({ timeout: 8000 })
  await page.getByText('Un terminal sonne').first().waitFor({ timeout: 8000 })
  await page.screenshot({ path: join(shots, 'desktop-bell.png') })
  await page.getByRole('status').filter({ hasText: 'Un terminal sonne' }).getByRole('button', { name: 'Plus tard' }).click()

  // Dragging a tab reorders the project's tabs, for every viewer, and the order stays on reload.
  const tabBox = async (name) => (await page.getByRole('button', { name }).boundingBox())
  const from = await tabBox(/^shell 1/)
  const to = await tabBox(/^build/)
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + from.width / 2 - 12, from.y + from.height / 2, { steps: 4 })
  await page.mouse.move(to.x + 4, to.y + to.height / 2, { steps: 12 })
  await page.mouse.up()
  for (let i = 0; i < 50 && (await terminals())[0]?.title !== 'shell 1'; i++) await delay(100)
  assert.deepEqual((await terminals()).map((entry) => entry.title), ['shell 1', 'build'])
  await page.reload()
  await page.getByRole('button', { name: 'Terminaux', exact: true }).click()
  const tabOrder = await page.locator('[data-terminal-tab]').evaluateAll((tabs) => tabs.map((tab) => tab.textContent))
  assert.match(tabOrder[0] ?? '', /^shell 1/, String(tabOrder))
  await page.getByRole('button', { name: /^build/ }).click()

  // A selection goes to the composer as a fenced block.
  await waitForScreen(page, /^marker-42$/m, 'first terminal shown again')
  const box = await page.locator('.xterm-rows').filter({ visible: true }).first().evaluate((rows) => {
    const row = [...rows.children].find((child) => child.textContent.trim() === 'marker-42')
    const rect = row.getBoundingClientRect()
    return { x: rect.left, y: rect.top + rect.height / 2, width: rect.width }
  })
  await page.mouse.move(box.x + 2, box.y)
  await page.mouse.down()
  await page.mouse.move(box.x + 80, box.y, { steps: 5 })
  await page.mouse.up()
  await page.getByRole('button', { name: 'Envoyer la sélection à l’agent' }).click()
  // The composer takes the focus on the next frame: wait for it before typing in the terminal again.
  await page.waitForFunction(() => document.activeElement instanceof HTMLTextAreaElement && !document.activeElement.classList.contains('xterm-helper-textarea'))
  const composerText = await page.evaluate(() => [...document.querySelectorAll('textarea')].map((node) => node.value).find((value) => value.includes('```text')) ?? '')
  assert.match(composerText, /```text\nmarker-42/)

  // A localhost link opens the Preview tab on its port.
  await typeLine(page, 'echo http://localhost:5173/admin')
  await waitForScreen(page, /^http:\/\/localhost:5173\/admin$/m, 'link printed')
  const link = await page.locator('.xterm-rows').filter({ visible: true }).first().evaluate((rows) => {
    const row = [...rows.children].find((child) => child.textContent.trim() === 'http://localhost:5173/admin')
    const rect = row.getBoundingClientRect()
    return { x: rect.left + 60, y: rect.top + rect.height / 2 }
  })
  await page.mouse.move(link.x - 5, link.y)
  await page.mouse.move(link.x, link.y, { steps: 3 })
  await page.getByText('Ouvrir dans l’Aperçu (port 5173)').waitFor({ timeout: 5000 })
  await page.mouse.click(link.x, link.y)
  await page.locator('button[aria-label="Aperçu"][aria-pressed="true"]').waitFor({ timeout: 5000 })
  for (let i = 0; i < 50 && previewOpens.length === 0; i++) await delay(100)
  assert.deepEqual(previewOpens.at(-1), { port: 5173, path: '/admin' })
  await page.getByRole('button', { name: 'Terminaux', exact: true }).click()

  // A phone: the touch key bar, sticky Ctrl, and the size it claims shown on the desktop.
  const phoneContext = await newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
  const phone = await phoneContext.newPage()
  await phone.goto(`${base}/p/${project.id}/c/${conversation.id}`)
  // Over the conversation, the panel waits to be asked for.
  await phone.getByRole('button', { name: 'Ouvrir le panneau' }).tap()
  await phone.getByRole('button', { name: 'Terminaux', exact: true }).click()
  await phone.getByRole('button', { name: /^build/ }).click()
  await waitForScreen(phone, /marker-42/, 'phone shows the same terminal')
  await phone.getByRole('button', { name: 'Ctrl pour la touche suivante' }).waitFor()
  await typeLine(phone, 'sleep 30')
  await phone.getByRole('button', { name: 'Ctrl pour la touche suivante' }).tap()
  await phone.keyboard.type('c')
  await typeLine(phone, 'echo after-ctrl-c')
  await waitForScreen(phone, /^after-ctrl-c$/m, 'sticky Ctrl interrupted sleep')
  await typeLine(phone, 'sleep 30')
  await phone.getByRole('button', { name: 'Interrompre (Ctrl+C)' }).tap()
  await typeLine(phone, 'echo after-interrupt-key')
  await waitForScreen(phone, /^after-interrupt-key$/m, 'interrupt key')
  await phone.screenshot({ path: join(shots, 'phone-keys.png') })

  // A finger: the history follows it and glides on once it lifts, without opening the keyboard.
  await typeLine(phone, 'seq 1 400')
  await waitForScreen(phone, /^400$/m, 'a long output')
  await phone.evaluate(() => document.activeElement.blur())
  const finger = await fingerOn(phone)
  const surface = await phone.locator('.sg-terminal').filter({ visible: true }).boundingBox()
  const middle = surface.x + surface.width / 2
  const lastNumber = async () => Number((await screen(phone)).match(/^\d+$/gm)?.at(-1))
  await finger.down([middle, surface.y + 60])
  await finger.move([middle, surface.y + 300])
  await delay(100)
  const dragged = await lastNumber()
  assert.ok(dragged < 400 && dragged > 370, `the text follows the finger: ${dragged}`)
  await finger.up()
  await finger.fling([middle, surface.y + 60], [middle, surface.y + 300], { ms: 130 })
  await delay(2000)
  const flung = await lastNumber()
  assert.ok(flung < dragged - (400 - dragged) - 5, `a flung one glides past the finger's own way: ${dragged} -> ${flung}`)
  assert.equal(await phone.evaluate(() => document.activeElement.matches('.xterm-helper-textarea')), false, 'scrolling opens no keyboard')
  await phone.getByRole('button', { name: 'Revenir à la fin' }).tap()
  await waitForScreen(phone, /^400$/m, 'back to the end')
  await phone.touchscreen.tap(middle, surface.y + 200)
  assert.equal(await phone.evaluate(() => document.activeElement.matches('.xterm-helper-textarea')), true, 'a tap types')

  // Held on a word: it is selected, with what to do with it, and nothing is pasted.
  await phoneContext.grantPermissions(['clipboard-read', 'clipboard-write'])
  await phone.evaluate(() => navigator.clipboard.writeText('echo pasted-blindly'))
  await typeLine(phone, 'clear; echo held /tmp/some/path.txt word')
  await waitForScreen(phone, /^held \/tmp/m, 'a path on screen')
  await finger.hold(phone.locator('.xterm-rows > div').filter({ visible: true, hasText: /^held/ }).locator('span').first())
  const bar = phone.getByRole('toolbar', { name: 'Sélection' })
  await bar.getByRole('button', { name: 'Copier' }).tap()
  await delay(200)
  assert.match(await phone.evaluate(() => navigator.clipboard.readText()), /^(held|\/tmp\/some\/path\.txt|word)$/)
  await bar.waitFor({ state: 'detached' })
  assert.doesNotMatch(await screen(phone), /pasted-blindly/)

  // A full-screen program scrolls itself, by the wheel it understands.
  await typeLine(phone, 'seq 1 500 | less')
  await waitForScreen(phone, /^1$/m, 'less')
  await finger.down([middle, surface.y + 300])
  await finger.move([middle, surface.y + 100])
  await delay(100)
  await finger.up()
  await delay(500)
  const firstOf = Number((await screen(phone)).match(/^\d+$/m)?.[0])
  assert.ok(firstOf > 4, `less scrolled to ${firstOf}`)
  await phone.keyboard.press('q')
  // What the restart below must find again.
  await typeLine(phone, 'clear; echo hello-term; echo marker-$((40+2))')
  await waitForScreen(phone, /^marker-42$/m, 'the screen as it was')
  await page.getByRole('button', { name: /^Adapter à cette fenêtre/ }).waitFor({ timeout: 5000 })
  await page.screenshot({ path: join(shots, 'desktop-after-phone.png') })
  await page.getByRole('button', { name: /^Adapter à cette fenêtre/ }).click()
  await page.getByRole('button', { name: /^Adapter à cette fenêtre/ }).waitFor({ state: 'detached', timeout: 5000 })

  // Two devices watch: a program asking for the device attributes and the background gets one
  // answer to each (the server's), not one per viewer, and nothing stray reaches the shell.
  await typeLine(page, `bash -c 'stty -icanon -echo min 0 time 5; printf "\\033[c\\033]11;?\\007"; got=$(dd bs=1 count=200 2>/dev/null | od -An -c | tr -s " \\n" " "); stty sane; echo "got:$got"'`)
  await waitForScreen(page, /^got:/m, 'query program finished')
  const answered = (await mcp(env, conversation.id, project.id, 'read_terminal', { terminal: 'build', lines: 4 })).content[0].text
  const got = answered.match(/^got:(.*)$/m)?.[1] ?? ''
  assert.equal(got.match(/\? 1 ; 2 c/g)?.length, 1, answered)
  assert.equal(got.match(/1 1 ; r g b :/g)?.length, 1, answered)
  await typeLine(page, 'echo clean-$((1+1))')
  await waitForScreen(page, /^clean-2$/m, 'prompt clean after the queries')
  await phoneContext.close()

  // A server restart: the terminal comes back interrupted with its screen, and relaunches in place.
  const before = (await terminals()).find((entry) => entry.title === 'build')
  server.kill('SIGTERM')
  await once(server, 'exit')
  server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  await ready(`http://127.0.0.1:${apiPort}/api/health`, server)
  await page.getByRole('button', { name: /^build/ }).click()
  await page.getByRole('button', { name: 'Relancer ici' }).waitFor({ timeout: 20000 })
  await waitForScreen(page, /marker-42/, 'interrupted screen kept')
  await page.getByRole('button', { name: 'Relancer ici' }).click()
  await page.getByRole('button', { name: 'Relancer ici' }).waitFor({ state: 'detached', timeout: 10000 })
  await waitForScreen(page, /── ↻ ──/, 'relaunch separator')
  await typeLine(page, 'echo reborn')
  await waitForScreen(page, /^reborn$/m, 'relaunched shell answers')
  // The previous screen shows once, above one separator: not drawn again over the snapshot.
  const relaunched = await screen(page)
  assert.equal(relaunched.match(/── ↻ ──/g)?.length, 1, relaunched)
  assert.equal(relaunched.match(/^hello-term$/gm)?.length, 1, relaunched)
  const after = (await terminals()).find((entry) => entry.title === 'build')
  assert.equal(after.id, before.id)
  assert.equal(after.alive, true)
  await page.screenshot({ path: join(shots, 'desktop-relaunched.png') })
  assert.deepEqual(errors, [])
  await desktopContext.close()
  await browser.close()

  // WebGL renderer (llvmpipe, as on a machine without a GPU), for the screenshots.
  browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist'] })
  const glContext = await newContext({ viewport: { width: 1440, height: 900 } })
  const gl = await glContext.newPage()
  const glErrors = []
  gl.on('pageerror', (error) => glErrors.push(error.message))
  await gl.goto(`${base}/p/${project.id}/c/${conversation.id}`)
  await gl.getByRole('button', { name: 'Terminaux', exact: true }).click()
  await gl.getByRole('button', { name: /^build/ }).click()
  await gl.locator('.xterm-helper-textarea').filter({ visible: true }).first().focus()
  await gl.keyboard.type("printf '\\e[1;32m✔ ok\\e[0m  \\e[31m✖ fail\\e[0m  emoji 😀  漢字\\n'; ls --color=always /")
  await gl.keyboard.press('Enter')
  await delay(800)
  const renderer = await gl.evaluate(() => document.querySelector('.xterm canvas') ? 'webgl' : 'dom')
  await gl.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  await delay(400)
  await gl.screenshot({ path: join(shots, 'desktop-webgl-dark.png') })
  await gl.evaluate(() => { document.documentElement.dataset.theme = 'light' })
  await delay(400)
  await gl.screenshot({ path: join(shots, 'desktop-webgl-light.png') })
  assert.deepEqual(glErrors, [])
  console.log(`terminal UI check passed (WebGL pass rendered with ${renderer}); screenshots in ${shots}`)
} finally {
  await browser?.close().catch(() => undefined)
  for (const child of processes) child.kill('SIGTERM')
  await delay(500)
  await rm(data, { recursive: true, force: true }).catch(() => undefined)
}
