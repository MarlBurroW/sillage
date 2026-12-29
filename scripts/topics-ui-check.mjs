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

// Topics in the session list, the draft page and the board: Server and Desktop, desktop and phone.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-ui-check-'))
const shots = process.env.SILLAGE_SHOTS ?? '/var/tmp/sillage-topics-ui'
await mkdir(shots, { recursive: true })
const processes = []
let browser

async function freePort() {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  return port
}

function run(args, cwd, env, stdio = 'pipe', executable = process.execPath) {
  const child = spawn(executable, args, { cwd, env, stdio })
  processes.push(child)
  child.diagnostics = ''
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => { child.diagnostics = (child.diagnostics + chunk).slice(-6000) })
  }
  return child
}

async function ready(url, child) {
  for (let i = 0; i < 150; i++) {
    if (child.exitCode !== null) throw new Error(child.diagnostics)
    if (await fetch(url).then((response) => response.ok).catch(() => false)) return
    await delay(100)
  }
  throw new Error(`Server did not start: ${child.diagnostics}`)
}

try {
  const webDist = join(data, 'web-dist')
  // Desktop serves the build on its own port: origin checks reject Vite. Built into this check's
  // folder rather than apps/web/dist, which other checks serve: a server started while it is
  // being rewritten finds no index.html and serves no web for the rest of its life.
  const build = run([join(webDir, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', webDist], webDir, { ...process.env, NODE_ENV: 'production' })
  const [buildCode] = await once(build, 'exit')
  assert.equal(buildCode, 0, build.diagnostics)
  browser = await chromium.launch()
  // SILLAGE_TOPICS_ONLY=server:desktop narrows a run while iterating; the full check covers all four.
  const only = process.env.SILLAGE_TOPICS_ONLY?.split(':')
  for (const profile of ['server', 'desktop'].filter((entry) => !only || entry === only[0])) {
    const apiPort = await freePort()
    const webPort = await freePort()
    const config = join(data, `${profile}.toml`)
    await writeFile(config, '[agents.claude]\nenabled = false\n[agents.codex]\nenabled = false\n[agents.opencode]\nenabled = false\n[agents.grok]\nenabled = false\n')
    const env = { ...process.env, NODE_ENV: 'development', SILLAGE_CONFIG: config,
      SILLAGE_PORT: String(apiPort), SILLAGE_HOST: '127.0.0.1',
      SILLAGE_DATA_DIR: join(data, profile), SILLAGE_WEB_ROOT: profile === 'desktop' ? webDist : join(data, 'web') }
    delete env.SILLAGE_PROFILE
    delete env.SILLAGE_HANDSHAKE_FD
    const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
    const [seedCode] = await once(seed, 'exit')
    assert.equal(seedCode, 0, seed.diagnostics)
    const serverEnv = profile === 'desktop' ? { ...env, SILLAGE_PROFILE: 'desktop', SILLAGE_HANDSHAKE_FD: '3' } : env
    const server = run(['--import', 'tsx', 'src/main.ts'], serverDir, serverEnv, ['pipe', 'pipe', 'pipe', 'pipe'])
    const handshake = profile === 'desktop' ? new Promise(resolve => {
      let output = ''
      server.stdio[3].on('data', chunk => { output += chunk; if (output.includes('\n')) resolve(JSON.parse(output)) })
    }) : null
    const base = `http://127.0.0.1:${profile === 'desktop' ? apiPort : webPort}`
    await ready(`http://127.0.0.1:${apiPort}/api/health`, server)
    if (profile === 'server') {
      const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
      await ready(base, vite)
    }
    for (const [size, viewport] of [['desktop', { width: 1440, height: 1000 }], ['phone', { width: 390, height: 844 }]].filter(([entry]) => !only?.[1] || entry === only[1])) {
      const phone = size === 'phone'
      const context = await browser.newContext({ viewport, locale: 'fr-FR', serviceWorkers: 'block', hasTouch: phone, isMobile: phone })
      await context.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
      if (handshake) {
        const { session } = await handshake
        await context.addCookies([{ name: 'sillage_session', value: session, url: base, httpOnly: true, sameSite: 'Lax' }])
      } else assert.ok((await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())
      const api = async (method, url, body) => {
        const response = await context.request.fetch(`${base}${url}`, { method, ...(body ? { data: body } : {}) })
        assert.ok(response.ok(), `${method} ${url}: ${response.status()} ${await response.text()}`)
        return response.status() === 204 ? null : response.json()
      }
      const projects = await api('GET', '/api/projects')
      const project = projects.find(p => p.name === 'Nimbus')
      const listSessions = async () => (await api('GET', `/api/projects/${project.id}/conversations`)).filter(s => !s.archivedAt && !s.scheduleId)
      // Each pass starts from no topics: earlier passes on the same server created some.
      for (const topic of await api('GET', `/api/projects/${project.id}/topics`)) await api('DELETE', `/api/topics/${topic.id}`)
      await api('PATCH', '/api/me/settings', { collapsedTopics: [] })
      const sessions = await listSessions()
      assert.ok(sessions.length >= 4, 'demo seed has several followed sessions')
      const migration = await api('POST', `/api/projects/${project.id}/topics`, { name: 'Migration' })
      const oncall = await api('POST', `/api/projects/${project.id}/topics`, { name: 'Astreinte' })
      const [open, sibling, other] = sessions
      await api('PUT', `/api/conversations/${open.id}/topic`, { topicId: migration.id })
      await api('PUT', `/api/conversations/${sibling.id}/topic`, { topicId: migration.id })
      const cards = await api('GET', `/api/projects/${project.id}/cards`)
      const card = cards[0]
      await api('PATCH', `/api/cards/${card.id}`, { topicId: oncall.id })

      const page = await context.newPage()
      page.setDefaultTimeout(12000)
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      const tag = `${profile}-${size}`
      // On a phone the list is a page: the one above the session, where it stays marked.
      await page.goto(`${base}/p/${project.id}/c/${open.id}`)
      if (phone) await page.locator('[data-back]').first().tap()
      const column = page.locator(phone ? '[data-project-sessions]' : '.nav-column:visible')
      const rowOf = (within, id) => within.locator(phone ? `[data-phone-session="${id}"]` : `[data-sidebar-session="${id}"]`)
      const section = column.getByRole('region', { name: 'Migration', exact: true })
      await rowOf(section, sibling.id).waitFor()
      // Headings in small capitals: never the bold ink of an unread session.
      const heading = section.locator(phone ? '.phone-topic' : '.nav-topic-toggle')
      if (!phone) assert.equal(await heading.evaluate(node => getComputedStyle(node).textTransform), 'uppercase')
      await page.screenshot({ path: join(shots, `list-${tag}.png`) })

      // Folding keeps the open session in sight, which on a phone is a page of its own, and is
      // remembered for this account only.
      await heading.click()
      await rowOf(section, sibling.id).waitFor({ state: 'detached' })
      if (!phone) await rowOf(section, open.id).waitFor()
      await expectSettled(async () => (await api('GET', '/api/me/settings')).collapsedTopics.includes(migration.id))
      await heading.click()
      await rowOf(section, sibling.id).waitFor()

      // A row's menu files it under another topic.
      const row = rowOf(column, other.id)
      if (phone) await (await fingerOn(page)).hold(row)
      else {
        await row.hover()
        await row.locator('[data-session-menu]').click()
      }
      // A submenu on wide screens; on a phone the choices follow in the menu itself.
      if (!phone) await page.getByRole('menuitem', { name: /Déplacer vers/ }).click()
      // Into the submenu first, as a hand would: a jump straight to the item leaves the trigger's grace area.
      const choice = page.getByRole('menuitem', { name: 'Astreinte' })
      await choice.waitFor()
      if (!phone) await choice.hover()
      await page.screenshot({ path: join(shots, `move-menu-${tag}.png`) })
      await choice.click()
      await rowOf(column.getByRole('region', { name: 'Astreinte', exact: true }), other.id).waitFor()
      // The list moves the row at once, ahead of the server.
      await expectSettled(async () => (await listSessions()).find(s => s.id === other.id).topicId === oncall.id)

      // Dragging a row onto a heading files it there (desktop: touch long-presses the same way).
      if (!phone) {
        const dragged = column.getByRole('region', { name: 'Astreinte', exact: true }).locator(`[data-sidebar-session="${other.id}"]`)
        const box = await dragged.boundingBox()
        const target = await heading.boundingBox()
        await page.mouse.move(box.x + 40, box.y + box.height / 2)
        await page.mouse.down()
        await page.mouse.move(box.x + 40, box.y + box.height / 2 + 12, { steps: 4 })
        await page.mouse.move(target.x + 60, target.y + target.height / 2, { steps: 12 })
        await page.mouse.up()
        await section.locator(`[data-sidebar-session="${other.id}"]`).waitFor()
        await expectSettled(async () => (await listSessions()).find(s => s.id === other.id).topicId === migration.id)
      }

      // A right click on a heading has what its « … » has: its place among the topics, then its name, typed there.
      if (!phone) {
        const order = () => column.locator('[data-topic-heading], .nav-topic-toggle').evaluateAll((nodes) => nodes.map((node) => node.textContent))
        const choose = async (name) => {
          await heading.click({ button: 'right' })
          await page.getByRole('menuitem', { name, exact: true }).click()
        }
        const first = await order()
        await choose('Monter')
        await expectSettled(async () => (await order())[0] !== first[0])
        await choose('Descendre')
        await expectSettled(async () => (await order())[0] === first[0])
        await choose('Renommer')
        await column.locator('.nav-topic-input:focus').waitFor()
        await page.keyboard.press('Escape')
        await column.locator('.nav-topic-input').waitFor({ state: 'detached' })
      }

      // A new topic is named in place.
      if (phone) {
        await column.getByRole('button', { name: 'Actions du projet Nimbus', exact: true }).tap()
        await page.getByRole('menuitem', { name: 'Nouveau topic', exact: true }).tap()
      } else {
        // With the keys, Escape goes back to what asked for one.
        const asks = column.getByRole('button', { name: 'Nouveau topic', exact: true })
        await asks.press('Enter')
        await column.locator('.nav-topic-input:focus').waitFor()
        await page.keyboard.press('Escape')
        await column.locator('.nav-topic-input').waitFor({ state: 'detached' })
        await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Nouveau topic')
        await page.keyboard.press('Enter')
      }
      await column.locator('.nav-topic-input').fill(`Neuf ${tag}`)
      await column.locator('.nav-topic-input').press('Enter')
      await column.getByRole('region', { name: `Neuf ${tag}`, exact: true }).waitFor()
      // The topic just named has the focus, not the one that happened to be under the field.
      if (!phone) await page.waitForFunction((name) => document.activeElement?.matches('.nav-topic-toggle') && document.activeElement.closest('[data-topic]').getAttribute('aria-label') === name, `Neuf ${tag}`)
      await page.screenshot({ path: join(shots, `created-${tag}.png`) })

      // The topic's "new session" opens a draft already filed under it.
      // No CLI is on here, and one that is off leaves no choice under the field: this page is told of one that is.
      await page.route('**/api/agents', async (route) => {
        const response = await route.fetch()
        const answer = await response.json()
        await route.fulfill({ response, json: { ...answer, agents: answer.agents.map((entry) => entry.agent === 'claude' ? { ...entry, enabled: true, installed: true, reason: null } : entry) } })
      })
      await page.goto(`${base}/p/${project.id}/c/new?topic=${oncall.id}`)
      await (phone ? page.locator('[data-draft-chip="topic"]') : page.locator('main').getByRole('button', { name: /^Topic, / })).getByText('Astreinte').waitFor()
      await page.screenshot({ path: join(shots, `draft-${tag}.png`) })

      // The board filters on one topic, and a card names its own beside its column.
      await page.goto(`${base}/p/${project.id}/board`)
      if (!phone) await page.locator(`[data-card-tile="${card.number}"] .topic-label`).getByText('Astreinte').waitFor()
      if (phone) {
        await page.getByRole('button', { name: 'Options du board' }).tap()
        await page.getByRole('dialog').getByRole('button', { name: /^Topic/ }).tap()
        await page.getByRole('dialog').getByRole('button', { name: /^Astreinte/ }).tap()
        await page.keyboard.press('Escape')
        await page.locator('[data-board-filters]').getByRole('button', { name: 'Retirer le filtre : Astreinte' }).waitFor()
      } else {
        await page.getByRole('button', { name: 'Filtrer par topic' }).click()
        await page.getByRole('menuitem', { name: /^Astreinte/ }).click()
      }
      await expectSettled(async () => new URL(page.url()).searchParams.get('topic') === oncall.id)
      // The phone shows one column, To do, where the only Astreinte card sits too.
      await page.waitForFunction(() => document.querySelectorAll('[data-card-tile]').length === 1, null, { timeout: 5000 })
        .catch(async (error) => { console.error('URL', page.url(), 'tiles', await page.locator('[data-card-tile]').count()); await page.screenshot({ path: join(shots, `board-fail-${tag}.png`) }); throw error })
      await page.screenshot({ path: join(shots, `board-${tag}.png`) })
      // Closing the phone's filter sheet takes its history entry back. That step can cancel
      // the navigation to the card if the browser is still taking it when the deep link opens.
      if (phone) await page.waitForFunction(() => !history.state?.sg?.depth)
      await page.goto(`${base}/p/${project.id}/board?carte=${card.number}`)
      await page.getByRole('button', { name: phone ? /^Topic Astreinte, changer/ : /^Topic, Astreinte$/ }).click()
      await page.getByRole('menuitem', { name: 'Migration' }).click()
      await expectSettled(async () => (await api('GET', `/api/projects/${project.id}/cards`)).find(c => c.id === card.id).topicId === migration.id)
      await page.screenshot({ path: join(shots, `card-${tag}.png`) })

      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow')
      assert.deepEqual(errors, [])
      await context.close()
    }
    for (const child of processes.splice(0)) child.kill()
  }
  console.log(`Topics UI check passed; screenshots in ${shots}`)
} finally {
  await browser?.close()
  for (const child of processes) child.kill()
  await rm(data, { recursive: true, force: true })
}

async function expectSettled(check) {
  for (let i = 0; i < 50; i++) {
    if (await check()) return
    await delay(100)
  }
  assert.fail('state did not settle')
}
