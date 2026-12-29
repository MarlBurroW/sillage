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

// Session row presets (Settings › Appearance › Session list): the setting, its preview, the rows
// in the project column and in Activity, and the server data they read. Server and Desktop,
// desktop and phone.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-ui-check-'))
const shots = process.env.SILLAGE_SHOTS ?? '/var/tmp/sillage-session-rows-ui'
await mkdir(shots, { recursive: true })
const processes = []
let browser

const PRESETS = ['minimal', 'standard', 'status', 'model', 'git', 'usage', 'organisation', 'message', 'complete']
const LINES = { minimal: 1, standard: 1, status: 2, model: 2, git: 2, usage: 2, organisation: 2, message: 3, complete: 3 }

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
  // SILLAGE_ROWS_ONLY=server:desktop narrows a run while iterating; the full check covers all four.
  const only = process.env.SILLAGE_ROWS_ONLY?.split(':')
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
      const tag = `${profile}-${size}`

      // What the rows read, straight from the lists.
      const project = (await api('GET', '/api/projects')).find(p => p.name === 'Nimbus')
      const sessions = (await api('GET', `/api/projects/${project.id}/conversations`)).filter(s => !s.archivedAt && !s.scheduleId)
      assert.ok(sessions.length >= 4, 'demo seed has several followed sessions')
      assert.ok(sessions.every(s => typeof s.ownerName === 'string'), 'list rows name their owner')
      assert.ok(sessions.every(s => typeof s.metrics.statusChangedAt === 'number'), 'list rows say when their status changed')
      assert.ok(sessions.some(s => s.metrics.lastMessage?.text), 'list rows quote their last message')
      assert.ok(sessions.some(s => typeof s.metrics.costUsd === 'number' && s.metrics.tokens > 0), 'list rows carry their priced usage')
      const open = sessions[0]

      const page = await context.newPage()
      page.setDefaultTimeout(12000)
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      const choose = async (preset) => {
        await page.goto(`${base}/settings/apparence`)
        const option = page.locator(`[data-session-rows-option="${preset}"]`)
        await option.click()
        assert.equal(await option.getAttribute(phone ? 'aria-pressed' : 'aria-checked'), 'true')
        await page.locator(`[data-session-rows-preview] [data-session-rows="${preset}"]`).first().waitFor()
        await expectSettled(async () => (await api('GET', '/api/me/settings')).appearance?.sessionRows === preset)
      }
      const column = async () => {
        await page.goto(`${base}/p/${project.id}/c/${open.id}`)
        const nav = page.locator('.nav-column:visible')
        await nav.locator(`[data-sidebar-session="${open.id}"]`).waitFor()
        return nav
      }

      // A phone's list has rows of its own: whatever the column of a computer shows, they say the same.
      for (const preset of phone ? ['minimal', 'complete'] : []) {
        await choose(preset)
        await page.goto(`${base}/p/${project.id}/sessions`)
        await page.locator(`[data-phone-session="${open.id}"]`).waitFor()
        const rows = await page.locator('[data-phone-session] > a').evaluateAll((links) => links.map((row) => ({
          height: Math.round(row.getBoundingClientRect().height), cut: row.scrollWidth > row.clientWidth + 1,
          cli: row.querySelectorAll('svg, img').length > 0, detail: row.querySelector('.list-line-detail').textContent.trim() !== '',
        })))
        assert.ok(rows.length >= 4, `${preset}: rows on the phone`)
        for (const row of rows) assert.ok(row.height >= 56 && !row.cut && row.cli && row.detail, `${preset}: ${JSON.stringify(row)}`)
        await page.screenshot({ path: join(shots, `${preset}-${tag}.png`) })
      }
      for (const preset of phone ? [] : PRESETS) {
        await choose(preset)
        if (preset === 'complete') await page.screenshot({ path: join(shots, `settings-${tag}.png`), fullPage: true })
        const nav = await column()
        const facts = await nav.evaluate((node, expected) => {
          const rows = [...node.querySelectorAll('[data-sidebar-session]')]
          return {
            rows: rows.length,
            preset: rows.every(row => row.dataset.sessionRows === expected),
            multiline: rows.filter(row => row.hasAttribute('data-lines')).length,
            overflow: rows.filter(row => row.scrollWidth > row.clientWidth + 1).map(row => row.dataset.sidebarSession),
            ages: node.querySelectorAll('.desk-side-age').length,
            heights: rows.map(row => Math.round(row.getBoundingClientRect().height)),
            meta: node.querySelectorAll('.sidebar-session-meta').length,
            excerpts: node.querySelectorAll('.sidebar-session-excerpt').length,
            trees: node.querySelectorAll('.sidebar-session-meta code').length,
            dots: node.querySelectorAll('.desk-side-dot').length,
          }
        }, preset)
        assert.ok(facts.rows >= 4, `${preset}: rows in the column`)
        assert.ok(facts.preset, `${preset}: every row follows the chosen preset`)
        assert.deepEqual(facts.overflow, [], `${preset}: no row runs past the column`)
        if (LINES[preset] === 1) {
          assert.equal(facts.multiline, 0, `${preset}: one line`)
          assert.equal(facts.ages > 0, preset !== 'minimal', `${preset}: the age shows unless minimal`)
        } else {
          assert.equal(facts.multiline, facts.rows, `${preset}: every row has lines under its title`)
          // Air inside the row: two lines take 52 pixels, as every line of the navigation with a second one.
          assert.ok(Math.min(...facts.heights) >= 52, `${preset}: rows keep their air (${facts.heights})`)
        }
        if (preset === 'message') assert.ok(facts.excerpts > 0, 'the last message shows')
        if (preset === 'git') assert.ok(facts.trees > 0, 'a worktree session shows its branch')
        if (preset === 'status' || preset === 'complete') assert.equal(facts.dots, 0, `${preset}: words replace the state dots`)
        await page.screenshot({ path: join(shots, `${preset}-${tag}.png`) })
      }

      // Across projects, the project's mark beside the title.
      if (!phone) {
        await page.goto(`${base}/wall`)
        const activity = page.locator('.nav-column:visible')
        await activity.locator('[data-session-rows="complete"]').first().waitFor()
        // Rows can draw before the project list arrives: wait for a mark rather than counting at once.
        await activity.locator('[data-session-project]').first().waitFor().catch(() => {})
        assert.ok(await activity.locator('[data-session-project]').count() > 0, 'Activity rows name their project')
        await page.screenshot({ path: join(shots, `activity-complete-${tag}.png`) })
      }

      // Back to the default for the next pass, which shares this account.
      await choose('standard')
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow')
      assert.deepEqual(errors, [])
      await context.close()
    }
    for (const child of processes.splice(0)) child.kill()
  }
  console.log(`Session rows UI check passed; screenshots in ${shots}`)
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
