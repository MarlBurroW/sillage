import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// Composer `#` and `@` pickers while typing (card #171): with a slow server, the list keeps its
// previous results between keystrokes and floats above the frame, so the field never moves.
// Disposable database/project/servers, no CLI launched.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const require = createRequire(join(serverDir, 'package.json'))
const data = await mkdtemp(join(tmpdir(), 'sillage-composer-picker-ui-'))
const shots = join(root, '.artifacts')
const children = []
let browser

async function port() {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const number = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  return number
}

function run(args, cwd, env) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: 'pipe' })
  children.push(child)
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
  throw new Error(`Service did not start: ${child.diagnostics}`)
}

try {
  const [apiPort, webPort] = await Promise.all([port(), port()])
  const config = join(data, 'config.toml')
  await writeFile(config, '[agents.claude]\nenabled = false\n[agents.codex]\nenabled = false\n')
  const env = { ...process.env, NODE_ENV: 'development', SILLAGE_PORT: String(apiPort), SILLAGE_HOST: '127.0.0.1', SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: join(data, 'data'), SILLAGE_WEB_ROOT: join(data, 'web') }
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  assert.equal((await once(seed, 'exit'))[0], 0, seed.diagnostics)

  // A real folder for `@` completion: the seeded workspace path does not exist on this machine.
  const workspace = join(data, 'nimbus')
  await mkdir(join(workspace, 'src/lib'), { recursive: true })
  await writeFile(join(workspace, 'README.md'), '# Nimbus\n')
  await writeFile(join(workspace, 'src/main.ts'), 'export {}\n')
  await writeFile(join(workspace, 'src/lib/geo.ts'), 'export {}\n')
  const Sqlite = require('better-sqlite3')
  const db = new Sqlite(join(env.SILLAGE_DATA_DIR, 'sillage.db'))
  const project = db.prepare('SELECT * FROM projects WHERE name = ?').get('Nimbus')
  db.prepare('UPDATE projects SET workspace_path = ? WHERE id = ?').run(workspace, project.id)
  const conversation = db.prepare('SELECT * FROM conversations WHERE project_id = ? AND worktree_id IS NULL AND archived_at IS NULL LIMIT 1').get(project.id)
  db.close()

  const server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  const base = `http://127.0.0.1:${webPort}`
  await Promise.all([ready(`http://127.0.0.1:${apiPort}/api/health`, server), ready(base, vite)])

  browser = await chromium.launch()
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const phone = viewport.width < 600
    const context = await browser.newContext({ viewport, locale: 'fr-FR', serviceWorkers: 'block', hasTouch: phone, isMobile: phone })
    await context.route('**/api/agents/*/models*', (route) => route.fulfill({ json: { models: [], modes: [], account: null, fetchedAt: Date.now() } }))
    // A slow server makes every keystroke's request visible: the list used to empty while it ran.
    for (const pattern of ['**/api/projects/*/cards/mentions*', '**/api/projects/*/files*']) {
      await context.route(pattern, async (route) => { await delay(350); await route.fallback() })
    }
    await context.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
    assert.ok((await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))

    for (const [name, url] of [['draft', `/p/${project.id}/c/new`], ['thread', `/p/${project.id}/c/${conversation.id}`]]) {
      await page.goto(base + url)
      const input = page.locator('textarea:visible').last()
      await input.waitFor()
      // The page lays out its late blocks (usage, catalog) after the field appears: measure once settled.
      await page.waitForLoadState('networkidle')
      await delay(500)
      for (const [prefix, word, label] of [['#', 'radar', 'card'], ['@', 'src/ma', 'file']]) {
        await input.fill('voir ')
        await input.press('End')
        // A phone's field opens under the first press, once: it is still from there.
        await page.waitForFunction(() => !document.querySelector('.sg-composer-frame')?.getAnimations({ subtree: true }).some((animation) => animation.playState === 'running'))
        // Sample every frame: the field's position and the number of suggestions shown.
        await page.evaluate(() => {
          const field = document.querySelector('textarea:not([hidden])')
          const samples = (window.__samples = [])
          const tick = () => {
            if (window.__samples !== samples) return
            const box = [...document.querySelectorAll('textarea')].find((node) => node.offsetParent)?.getBoundingClientRect() ?? field.getBoundingClientRect()
            samples.push({ top: Math.round(box.top), options: document.querySelectorAll('[role=listbox] [role=option]').length })
            requestAnimationFrame(tick)
          }
          requestAnimationFrame(tick)
        })
        await input.pressSequentially(prefix + word, { delay: 450 })
        await delay(1200)
        const samples = await page.evaluate(() => { const list = window.__samples; window.__samples = null; return list })
        const tops = new Set(samples.map((sample) => sample.top))
        assert.equal(tops.size, 1, `${name}/${label} ${viewport.width}: the field moved while typing (${[...tops]})`)
        const first = samples.findIndex((sample) => sample.options > 0)
        assert.ok(first >= 0, `${name}/${label} ${viewport.width}: no suggestion appeared`)
        const blank = samples.slice(first).filter((sample) => sample.options === 0).length
        assert.equal(blank, 0, `${name}/${label} ${viewport.width}: the list emptied during ${blank} frames`)
        assert.ok(samples.at(-1).options > 0, `${name}/${label} ${viewport.width}: no match for ${word}`)
        // The floating list stays on screen above the frame.
        const box = await page.getByRole('listbox').boundingBox()
        assert.ok(await input.evaluate(field => {
          const list = document.getElementById(field.getAttribute('aria-controls'))
          const current = document.getElementById(field.getAttribute('aria-activedescendant'))
          return list?.getAttribute('role') === 'listbox' && list.contains(current) && current?.getAttribute('aria-selected') === 'true'
        }), `${name}/${label} ${viewport.width}: the message field should identify its active option`)
        assert.ok(box && box.y >= 0, `${name}/${label} ${viewport.width}: list off screen`)
        await page.screenshot({ path: join(shots, `composer-picker-${name}-${label}-${phone ? 'phone' : 'desktop'}.png`) })
        console.log(`OK ${viewport.width} ${name} ${label}: ${samples.length} frames, field still, list never empty`)
      }
    }
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log('composer picker UI check passed')
} finally {
  await browser?.close()
  for (const child of children) child.kill()
  await rm(data, { recursive: true, force: true })
}
