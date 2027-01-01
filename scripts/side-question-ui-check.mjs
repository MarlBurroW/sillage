import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// Side questions on both editions, against the Grok fixture (`_x.ai/btw`): the header button,
// an answer that never reaches the thread, a follow-up that carries the earlier exchange, a stop
// that gives the question back, the quote into the composer, and the phone layout.
// Serves apps/web/dist: build it first (`NODE_ENV=production pnpm --filter @sillage/web build`).
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-ui-check-'))
const shots = process.env.SIDE_QUESTION_SHOTS ?? '/var/tmp'
const processes = []
let browser

async function freePort() {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  return port
}

function run(args, cwd, env, stdio = 'pipe') {
  const child = spawn(process.execPath, args, { cwd, env, stdio })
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

const reply = (text) => ({ update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } })

try {
  const grok = join(data, 'grok.mjs')
  await copyFile(join(serverDir, 'test/fixtures/grok-agent.mjs'), grok)
  await chmod(grok, 0o700)
  const config = join(data, 'config.toml')
  await writeFile(config, ['claude', 'codex', 'opencode', 'antigravity', 'copilot'].map((agent) => `[agents.${agent}]\nenabled = false\n`).join('') + `[agents.grok]\nbinary = "${grok}"\n`)
  // The fixture's own home: the real ~/.grok stays out of reach.
  const grokHome = join(data, 'grok-home')
  await mkdir(join(grokHome, 'sessions'), { recursive: true })
  await writeFile(join(grokHome, 'config.toml'), '[cli]\n')
  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })
  const errors = []

  for (const profile of ['server', 'desktop']) {
    const port = await freePort()
    const env = {
      ...process.env, NODE_ENV: 'development', SILLAGE_PORT: String(port), SILLAGE_HOST: '127.0.0.1', SILLAGE_PROFILE: profile,
      SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: join(data, profile), SILLAGE_WEB_ROOT: join(webDir, 'dist'), GROK_HOME: grokHome,
      ...(profile === 'desktop' ? { SILLAGE_HANDSHAKE_FD: '3' } : {}),
    }
    delete env.SILLAGE_INSTALL_DIR
    const server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env, profile === 'desktop' ? ['pipe', 'pipe', 'pipe', 'pipe'] : 'pipe')
    const handshake = profile === 'desktop' ? new Promise((resolve, reject) => {
      let buffer = ''
      server.stdio[3].on('data', (chunk) => { buffer += chunk; if (buffer.includes('\n')) resolve(JSON.parse(buffer.split('\n')[0])) })
      server.once('exit', () => reject(new Error(server.diagnostics)))
    }) : null
    const base = `http://127.0.0.1:${port}`
    await ready(base + '/api/health', server)

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR', serviceWorkers: 'block' })
    await context.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
    if (handshake) {
      const result = await handshake
      await context.addCookies([{ name: 'sillage_session', value: result.session, url: base }])
    } else {
      const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
      const [code] = await once(seed, 'exit')
      assert.equal(code, 0, seed.diagnostics)
      assert.ok((await context.request.post(base + '/api/auth/login', { data: { username: 'alex', password: 'sillage-demo' } })).ok())
    }
    await context.request.patch(base + '/api/me/settings', { data: { onboarding: { completedAt: Date.now(), pending: false } } })
    const json = async (response) => { assert.ok(response.ok(), await response.text()); return response.json() }
    const page = await context.newPage()
    page.setDefaultTimeout(20_000)
    page.on('pageerror', (error) => errors.push(`${profile}: ${error.message}`))
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)

    const workspacePath = join(data, `${profile}-workspace`)
    await mkdir(workspacePath, { recursive: true })
    const project = await json(await context.request.post(base + '/api/projects', { data: { name: 'Aparté', workspacePath, visibility: 'private' } }))
    const settings = await json(await context.request.get(base + '/api/me/settings'))
    const conversation = await json(await context.request.post(base + `/api/projects/${project.id}/conversations`, { data: {
      agent: 'grok', config: settings.agentDefaults.grok, title: 'Side question check',
      firstMessage: { clientMessageId: randomUUID(), text: 'fixture:' + JSON.stringify({ steps: [reply('Le refactor avance.')] }) },
    } }))
    await page.goto(base + `/p/${project.id}/c/${conversation.id}`)
    await page.getByText('Le refactor avance.', { exact: true }).first().waitFor().catch(async (error) => {
      await page.screenshot({ path: join(shots, `side-question-${profile}-failure.png`) })
      const state = await (await context.request.get(base + `/api/conversations/${conversation.id}`)).text()
      throw new Error(`${error.message}\n${state.slice(0, 1500)}\n${server.diagnostics}`)
    })
    // Let the turn settle so the journal below is the thread's whole content.
    await delay(1000)
    const before = await json(await context.request.get(base + `/api/conversations/${conversation.id}`))

    // 1. The header button opens the panel; Enter asks; the answer stays in the panel.
    const toggle = page.getByRole('button', { name: 'Poser une question en aparté', exact: true })
    await toggle.click()
    const panel = page.locator('[data-side-question]')
    const field = panel.getByRole('textbox', { name: 'Demander sans interrompre…' })
    await field.fill('Tu en es où ?')
    await field.press('Enter')
    await panel.getByText('answer to Tu en es où ?', { exact: true }).waitFor()
    assert.equal(await page.getByText('answer to Tu en es où ?').count(), 1, 'The answer shows only in the panel')
    assert.equal(await page.getByRole('button', { name: "Fermer l'aparté", exact: true }).first().getAttribute('aria-pressed'), 'true')

    // 2. A follow-up carries the earlier exchange to the CLI.
    await field.fill('Et pourquoi ce choix ?')
    await panel.getByRole('button', { name: 'Demander', exact: true }).click()
    await panel.getByText(/Q: Tu en es où \?/).waitFor()
    await panel.getByText(/Question: Et pourquoi ce choix \?/).waitFor()
    const rpc = (await readFile(join(data, 'rpc.jsonl'), 'utf8')).split('\n').filter(Boolean).map((line) => JSON.parse(line))
    const asked = rpc.filter((entry) => entry.method === '_x.ai/btw')
    assert.ok(asked.length >= 2, 'Each question is one _x.ai/btw call')
    assert.equal(rpc.filter((entry) => entry.method === 'session/prompt').length, profile === 'server' ? 1 : 2, 'No side question became a prompt')
    await page.screenshot({ path: join(shots, `side-question-${profile}-desktop.png`) })

    // 3. Nothing reached the thread or its journal.
    const after = await json(await context.request.get(base + `/api/conversations/${conversation.id}`))
    assert.equal(after.lastSeq, before.lastSeq, 'The journal did not move')

    // 4. Stop gives the question back to the field.
    let asks = 0
    page.on('request', (request) => { if (request.url().endsWith('/side-question')) asks++ })
    await page.route('**/side-question', async (route) => { await delay(3000); await route.fallback().catch(() => {}) })
    await field.fill('Question lente')
    await field.press('Enter')
    await panel.getByText('Réponse en cours…', { exact: true }).waitFor()
    await panel.getByRole('button', { name: 'Arrêter', exact: true }).click()
    await panel.getByRole('button', { name: 'Demander', exact: true }).waitFor()
    assert.equal(await field.inputValue(), 'Question lente')
    assert.equal(await panel.locator('p', { hasText: 'Question lente' }).count(), 0, 'A stopped question leaves the list')
    await delay(500)
    assert.equal(asks, 1, 'Stopping never asks again')
    await page.unroute('**/side-question')

    // 5. Quote an answer into the composer, as a quote to complete.
    await panel.getByRole('button', { name: 'Citer dans le message', exact: true }).first().click()
    const composer = page.getByPlaceholder('Écris ton message…')
    await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some((area) => area.value.includes('> **Question en aparté :** Tu en es où ?')))
    assert.ok((await composer.inputValue()).includes('> answer to Tu en es où ?'))
    await composer.fill('')

    // 6. Escape closes and discards; reopening starts empty.
    await field.press('Escape')
    assert.equal(await panel.count(), 0)
    await toggle.click()
    assert.equal(await panel.getByText('answer to Tu en es où ?').count(), 0, 'Closing discards the exchanges')

    // A long answer and more than twenty follow-ups stay readable, even after the request
    // history rolls over. The CLI receives a bounded excerpt including the conclusion.
    const followups = []
    await page.route('**/side-question', (route) => {
      const body = route.request().postDataJSON()
      followups.push(body)
      const answer = body.question === 'No 20' ? 'Start ' + 'x'.repeat(21000) + ' End' : 'OK ' + body.question
      return route.fulfill({ json: { answer } })
    })
    for (let i = 0; i < 22; i++) {
      await field.fill('No ' + i)
      await panel.getByRole('button', { name: 'Demander', exact: true }).click()
      await panel.getByRole('button', { name: 'Demander', exact: true }).waitFor()
    }
    await panel.getByText('OK No 21', { exact: true }).waitFor()
    assert.equal(followups.at(-1).history.length, 20)
    assert.equal(followups.at(-1).history[0].question, 'No 1')
    assert.match(followups.at(-1).history.at(-1).answer, /^Start x+…x+ End$/)
    assert.equal((await panel.getByText(/^Start x+ End$/).last().textContent()).length, 21010)
    await page.unroute('**/side-question')

    // 7. Phone, loaded at its size: the panel fits above the composer.
    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload()
    await page.getByText('Le refactor avance.', { exact: true }).first().waitFor()
    await toggle.click()
    await field.fill('Sur mobile ?')
    await field.press('Enter')
    await panel.getByText('answer to Sur mobile ?', { exact: true }).waitFor()
    assert.ok(await fits(), 'No horizontal scroll on a phone')
    const box = await panel.boundingBox()
    assert.ok(box && box.x >= 0 && box.x + box.width <= 390, 'The panel stays on screen')
    await page.screenshot({ path: join(shots, `side-question-${profile}-phone.png`) })
    await context.close()
    server.kill('SIGTERM')
    await Promise.race([once(server, 'exit'), delay(5000)])
  }
  assert.deepEqual(errors, [])
  console.log('Side question UI check passed')
} finally {
  await browser?.close()
  for (const child of processes) if (child.exitCode === null) child.kill('SIGTERM')
  await rm(data, { recursive: true, force: true })
}
