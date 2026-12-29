import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// The keyboard in the frame: each shortcut acts, none steals a key from a field or a dialog, Tab goes
// from place to place rather than from session to session, and the focus is never left nowhere.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-shortcuts-check-'))
const shots = process.env.SILLAGE_CHECK_SHOTS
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
  for (let i = 0; i < 300; i++) {
    if (child.exitCode !== null) throw new Error(child.diagnostics)
    if (await fetch(url).then((response) => response.ok).catch(() => false)) return
    await delay(100)
  }
  throw new Error(`Server did not start: ${child.diagnostics}`)
}

try {
  const apiPort = await freePort()
  const webPort = await freePort()
  const config = join(data, 'config.toml')
  await writeFile(config, '[agents.claude]\nenabled = false\n[agents.codex]\nenabled = false\n')
  const env = {
    ...process.env,
    SILLAGE_PORT: String(apiPort),
    SILLAGE_HOST: '127.0.0.1',
    SILLAGE_CONFIG: config,
    SILLAGE_DATA_DIR: join(data, 'data'),
    SILLAGE_WEB_ROOT: join(data, 'web'),
  }
  const server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  const base = `http://127.0.0.1:${webPort}`
  await Promise.all([ready(`http://127.0.0.1:${apiPort}/api/health`, server), ready(base, vite)])
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  const [seedCode] = await once(seed, 'exit')
  assert.equal(seedCode, 0, seed.diagnostics)

  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR', serviceWorkers: 'block' })
  await context.addInitScript(() => {
    localStorage.setItem('sillage.locale', 'fr')
    localStorage.setItem('sillage.tour.done', '1')
  })
  const login = await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
  assert.ok(login.ok())
  const projects = await (await context.request.get(`${base}/api/projects`)).json()
  const project = projects.find((entry) => entry.name === 'Nimbus')
  const conversations = await (await context.request.get(`${base}/api/projects/${project.id}/conversations`)).json()
  const hero = conversations.find((entry) => entry.title === 'Add offline caching for forecasts')
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const path = () => new URL(page.url()).pathname
  const column = page.locator('[data-nav-column]')
  const composer = page.locator('[data-composer-input]:visible')
  const help = page.locator('[data-shortcuts-dialog]')

  await page.goto(`${base}/p/${project.id}/c/${hero.id}`)
  await composer.waitFor()
  const order = () => column.locator('[data-sidebar-session] a').evaluateAll((links) => links.map((link) => link.pathname))
  let rows = await order()
  // The field may be there before the topics, which regroup the column as they come.
  for (let still = 0; still < 5; still++) {
    await page.waitForTimeout(150)
    const now = await order()
    if (now.join() !== rows.join()) still = -1
    rows = now
  }
  const at = rows.indexOf(`/p/${project.id}/c/${hero.id}`)
  assert.ok(at >= 0 && at + 1 < rows.length, rows.join(' '))

  // Alt ↓ / ↑ follow the column's order, from the page and from inside the message field.
  await page.keyboard.press('Alt+ArrowDown')
  await page.waitForURL((url) => url.pathname === rows[at + 1])
  await composer.waitFor()
  await composer.click()
  await page.keyboard.press('Alt+ArrowUp')
  await page.waitForURL((url) => url.pathname === rows[at])
  await page.waitForFunction((title) => document.title.includes(title), hero.title)
  // The field goes from one session to the next with the page, then takes the draft of its own:
  // no hand types in between.
  await page.waitForTimeout(200)

  // / reaches the message field, then types itself once there.
  await page.evaluate(() => (document.activeElement instanceof HTMLElement) && document.activeElement.blur())
  await page.keyboard.press('/')
  assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute('data-composer-input')), true, '/ focuses the composer')
  assert.equal(await composer.inputValue(), '', 'the slash that focused the field is not typed')
  await page.keyboard.press('/')
  assert.equal(await composer.inputValue(), '/', 'inside the field, / is a character')
  await page.keyboard.press('Shift+?')
  assert.equal(await help.count(), 0, '? while typing is a character')
  await composer.fill('')

  // Ctrl . opens and closes the panel; Ctrl B folds and unfolds the column.
  const panel = page.locator('[data-panel="workspace"]')
  const panelWas = await panel.isVisible()
  await page.keyboard.press('Control+.')
  await page.waitForFunction((was) => Boolean(document.querySelector('[data-panel="workspace"]')?.checkVisibility()) !== was, panelWas)
  await page.keyboard.press('Control+.')
  await page.waitForFunction((was) => Boolean(document.querySelector('[data-panel="workspace"]')?.checkVisibility()) === was, panelWas)
  await page.keyboard.press('Control+b')
  await column.waitFor({ state: 'detached' })
  await page.keyboard.press('Control+b')
  await column.waitFor()

  // The first Tab of a page leads past the navigation; then one stop for the rail, one for the list.
  const focused = () => page.evaluate(() => {
    const at = document.activeElement
    const place = at?.closest('[data-nav-rail], [data-nav-column], [data-panel="workspace"], main')
    return {
      place: !place ? null : place.matches('main') ? 'page' : place.matches('[data-panel]') ? 'panel' : place.matches('[data-nav-rail]') ? 'rail' : 'column',
      id: at?.id ?? '', skip: at?.classList.contains('skip-link') ?? false, href: at instanceof HTMLAnchorElement ? at.pathname : null, session: at?.closest('[data-sidebar-session]') !== null, ring: at?.matches(':focus-visible') ?? false,
    }
  })
  await page.reload()
  await composer.waitFor()
  // From the top of the document: the development build mounts the rail twice, which leaves Chromium
  // to start from there.
  await page.evaluate(() => {
    const top = document.createElement('button')
    document.body.prepend(top)
    top.focus()
    top.remove()
  })
  await page.keyboard.press('Tab')
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Aller au contenu')
  await page.keyboard.press('Enter')
  assert.equal((await focused()).id, 'main', 'the skip link gives the focus to the page')
  await page.keyboard.press('Shift+Tab')
  const stops = { rail: 0, sessions: 0 }
  for (let index = 0; index < 20; index++) {
    const { place, session, skip } = await focused()
    if (place === 'rail') stops.rail += 1
    if (session) stops.sessions += 1
    if (skip) break
    await page.keyboard.press('Shift+Tab')
  }
  assert.deepEqual(stops, { rail: 1, sessions: 1 }, 'one Tab stop for the rail, one for the sessions')

  // F6 goes round the places of the frame, each on its current line; the arrows then move in the list.
  await composer.click()
  await page.keyboard.press('F6')
  assert.equal((await focused()).place, 'rail', 'F6 goes round')
  await page.keyboard.press('F6')
  assert.deepEqual((({ place, href, ring }) => ({ place, href, ring }))(await focused()), { place: 'column', href: rows[at], ring: true })
  // The heading of a topic is a line of its own between two sessions.
  const arrow = async (key, href) => {
    await page.keyboard.press(key)
    if ((await focused()).href === null) await page.keyboard.press(key)
    assert.equal((await focused()).href, href)
  }
  await arrow('ArrowDown', rows[at + 1])
  await arrow('ArrowUp', rows[at])

  // ⇧F10 opens the menu of the line, and Escape gives the line back; so does the question a menu asks.
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menu').waitFor()
  await page.keyboard.press('Escape')
  await page.waitForFunction((href) => document.activeElement?.pathname === href, rows[at])
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Supprimer' }).press('Enter')
  await page.getByRole('dialog').or(page.getByRole('alertdialog')).waitFor()
  await page.keyboard.press('Escape')
  await page.waitForFunction((href) => document.activeElement?.pathname === href, rows[at])

  // A key that leaves with its column gives the focus to the one that brings it back.
  await column.locator('[data-nav-fold]').press('Enter')
  await column.waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.activeElement?.hasAttribute('data-nav-unfold'))
  await page.keyboard.press('Enter')
  await column.waitFor()
  await page.waitForFunction(() => document.activeElement?.hasAttribute('data-nav-fold'))

  // Ctrl J goes to the session that waits, wherever one is.
  const waits = conversations.find((entry) => entry.title.startsWith('Refactor settings'))
  await page.keyboard.press('Control+j')
  await page.waitForURL((url) => url.pathname === `/p/${project.id}/c/${waits.id}`)
  await composer.waitFor()

  // ? opens the list and closes it; while it is open, other shortcuts stand still.
  await page.evaluate(() => (document.activeElement instanceof HTMLElement) && document.activeElement.blur())
  await page.keyboard.press('Shift+?')
  await help.getByText('Raccourcis clavier', { exact: true }).waitFor()
  // The window holds every line of the list, however many there are.
  const listed = (await readFile(join(webDir, 'src/lib/shortcuts.ts'), 'utf8')).match(/label: 'shortcuts\./g).length
  assert.ok(listed >= 22)
  assert.equal(await help.locator('dt').count(), listed)
  assert.equal(await help.locator('h3').count(), 5, 'listed by place')
  if (shots) await page.screenshot({ path: join(shots, 'shortcuts-help.png') })
  const before = path()
  await page.keyboard.press('Alt+ArrowDown')
  await page.keyboard.press('Control+j')
  await page.keyboard.press('Control+b')
  assert.equal(path(), before, 'a dialog owns the keyboard')
  assert.equal(await column.count(), 1, 'a dialog owns the keyboard')
  await page.keyboard.press('Shift+?')
  await help.waitFor({ state: 'detached' })

  // The palette lists the help with its key, and opens it.
  await page.keyboard.press('Control+k')
  const search = page.getByRole('combobox')
  await search.waitFor()
  await search.fill('raccourcis')
  const option = page.getByRole('option', { name: /Raccourcis clavier/ })
  await option.waitFor()
  assert.match(await option.innerText(), /\?/)
  if (shots) await page.screenshot({ path: join(shots, 'shortcuts-palette.png') })
  await page.keyboard.press('Enter')
  await help.waitFor()
  await page.keyboard.press('Escape')
  await help.waitFor({ state: 'detached' })

  // Ctrl Shift O opens a new conversation in the current project.
  await page.keyboard.press('Control+Shift+O')
  await page.waitForURL((url) => url.pathname === `/p/${project.id}/c/new`)

  // The tabs of a bar are one stop; a key held down goes on from the tab it is on, whatever the page still shows.
  await page.goto(`${base}/design`)
  const tabs = page.getByRole('tablist', { name: 'Design system' }).getByRole('tab')
  await tabs.first().focus()
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight')
  await page.waitForURL((url) => url.searchParams.get('part') === 'forms')
  await tabs.nth(3).and(page.locator('[aria-selected=true]:focus')).waitFor()
  await page.keyboard.press('Tab')
  assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('[role=tablist]'))), false)

  // On a Mac only ⌘ counts: Ctrl K, F, B and J edit text there.
  const mac = await browser.newContext({
    viewport: { width: 1440, height: 900 }, locale: 'fr-FR', serviceWorkers: 'block', storageState: await context.storageState(),
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  })
  const onMac = await mac.newPage()
  await onMac.goto(`${base}/p/${project.id}/c/${hero.id}`)
  await onMac.locator('[data-composer-input]:visible').click()
  await onMac.keyboard.press('Control+k')
  await onMac.keyboard.press('Control+b')
  await onMac.keyboard.press('Control+j')
  await onMac.waitForTimeout(200)
  assert.equal(await onMac.getByRole('combobox').count(), 0, 'Ctrl K cuts the end of a line on a Mac')
  assert.equal(await onMac.locator('[data-nav-column]').count(), 1)
  assert.equal(new URL(onMac.url()).pathname, `/p/${project.id}/c/${hero.id}`)
  await onMac.keyboard.press('Meta+k')
  await onMac.getByRole('combobox').waitFor()
  assert.match(await onMac.getByRole('dialog').locator('footer').innerText(), /⌘\s*K/, 'the search names the keys of a Mac')
  await onMac.keyboard.press('Escape')
  // ⌥ ↓ belongs to the text there, but an empty message has none: it goes from session to session, and on.
  assert.ok(rows.length > 2, rows.join(' '))
  await onMac.goto(`${base}${rows[0]}`)
  await onMac.locator('[data-composer-input]:visible').click()
  for (const step of [1, 2]) {
    await onMac.keyboard.press('Alt+ArrowDown')
    await onMac.waitForURL((url) => url.pathname === rows[step])
    await onMac.waitForFunction(() => document.activeElement?.matches('[data-composer-input]') && document.activeElement.value === '')
  }
  await onMac.keyboard.type('ici')
  await onMac.keyboard.press('Alt+ArrowUp')
  await onMac.waitForTimeout(200)
  assert.equal(new URL(onMac.url()).pathname, rows[2], 'in a text, ⌥ ↑ moves the caret')
  await onMac.locator('[data-composer-input]:visible').fill('')
  // The list is written with the keys of the machine one sits at.
  await onMac.evaluate(() => (document.activeElement instanceof HTMLElement) && document.activeElement.blur())
  await onMac.keyboard.press('Shift+?')
  const caps = (await onMac.locator('[data-shortcuts-dialog] kbd').allInnerTexts()).join(' ')
  assert.ok(/⌘/.test(caps) && /⇧/.test(caps) && /⌥/.test(caps) && !/Ctrl|Maj|Alt/.test(caps), caps)
  if (shots) await onMac.screenshot({ path: join(shots, 'shortcuts-help-mac.png') })

  assert.deepEqual(errors, [])
  console.log('shortcuts UI check: OK')
} finally {
  await browser?.close()
  for (const child of processes) child.kill()
  await rm(data, { recursive: true, force: true })
}
