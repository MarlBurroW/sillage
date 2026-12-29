import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// Real UI on disposable Server and Desktop instances; benchmark requests are intercepted
// so checking the form never spends model quota. Scheduler and API have server tests.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-benchmark-'))
const shots = process.env.BENCHMARK_SHOTS ?? (await mkdtemp(join(tmpdir(), 'sillage-benchmark-shots-')))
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


/** The parts of a sentence, whatever stands between them. */
const sentenceOf = (text) => text.replace(/·/g, ' ').replace(/\s+/g, ' ').trim()

async function checkResults(page, base, profile) {
  const variants = ['Opus', 'Sonnet', 'Codex'].map((label, index) => ({
    id: `v${index}`, label, config: { agent: index === 2 ? 'codex' : 'claude', model: label, effort: 'medium' },
    technicalLabel: `${label} · medium`, labelIsCustom: true, model: null, listPrice: null,
  }))
  const benchmark = {
    id: 'comparison', name: 'Comparaison des résultats', prompt: 'Créer un piano', variants,
    repetitions: 2, concurrency: 10, maxDurationMinutes: 20, inputs: [], checkScript: null,
    checkTimeoutSeconds: 30, seriesId: null, comparisons: [], createdAt: Date.now(), updatedAt: Date.now(),
    runs: variants.flatMap((variant, index) => [1, 2].map((repetition) => ({
      id: `${variant.id}-${repetition}`, variantId: variant.id, repetition, status: 'succeeded', conversationId: null,
      startedAt: 1, finishedAt: 90001, cliVersion: 'test', error: null, check: null,
      response: `Résultat de ${variant.label}`, previewToken: `preview-${variant.id}-${repetition}`, rating: null, ratingNote: null, followUps: [],
      metrics: { version: 2, durationMs: 90000, waitingMs: 0, firstTextMs: 5000,
        inputTokens: [62237, 98887, 181027][index], outputTokens: 10000, cacheReadTokens: 38462, cacheCreationTokens: 22512,
        costUsd: index === 2 ? null : 0.3868893, toolCalls: 2, toolErrors: 0, toolDurationMs: 30,
        assistantMessages: 2, outputChars: 400, contextTokens: 35000, model: variant.label, toolsByName: { Write: 2 } },
      files: [{ path: index === 1 ? 'piano.html' : 'index.html', kind: 'page', sizeBytes: 1500 },
        ...(index === 0 ? [{ path: 'about.html', kind: 'page', sizeBytes: 500 }] : []),
        { path: index === 1 ? 'notes.md' : 'README.md', kind: 'text', sizeBytes: 100 }],
    }))),
  }
  await page.unroute('**/api/benchmarks')
  await page.route('**/api/benchmarks', (route) => route.fulfill({ json: [benchmark] }))
  await page.route('**/api/benchmark-previews/**', (route) => route.fulfill({
    contentType: route.request().url().endsWith('.md') ? 'text/plain; charset=utf-8' : 'text/html; charset=utf-8',
    body: route.request().url().endsWith('.md') ? '# Notes' : '<html><body style="margin:0;background:#252d35;color:#e9d9bd;display:grid;place-content:center;height:100vh;font:24px sans-serif">Aperçu du piano</body></html>',
  }))
  for (const [size, viewport] of [['desktop', { width: 1600, height: 1100 }], ['mobile', { width: 390, height: 844 }]]) {
    await page.setViewportSize(viewport)
    // A menu closed by the page before gives its place in the history back a moment later.
    await page.waitForFunction(() => !history.state?.sg?.depth)
    await page.evaluate(() => { localStorage.removeItem('sillage.benchmark.blind.comparison'); localStorage.removeItem('sillage.benchmark.outputs') })
    const wide = size === 'desktop'
    await page.goto(base + '/benchmarks/comparison?tab=measures')
    // Wide, what was asked and how it runs is in a window; a phone reads it above the measures.
    if (wide) await page.locator('[data-benchmark-brief-open]').click()
    const facts = page.locator('[data-benchmark-facts]')
    await facts.waitFor()
    assert.equal(sentenceOf(await facts.innerText()), '3 variantes 2 runs chacune 10 en parallèle 20 min max par run')
    // The buttons stand under the sentence, never past the edge.
    const sentence = await facts.boundingBox()
    const buttons = await page.locator('[data-benchmark-settings-edit]').boundingBox()
    assert.ok(buttons.y >= sentence.y + sentence.height, 'the buttons stand below the sentence')
    assert.ok(buttons.x + buttons.width <= viewport.width, 'the buttons stay on screen')
    if (wide) { await page.keyboard.press('Escape'); await facts.waitFor({ state: 'detached' }) }
    const run = page.locator('[data-benchmark-run]').first()
    await run.waitFor()
    // Large counts read compact ("62,2 k"); the exact value stays in the tooltip.
    const tokens = page.locator('[data-benchmark-run] td[data-metric="inputTokens"]').first()
    if (wide) { await tokens.hover(); await page.getByRole('tooltip').getByText(/62[\s\u202f\u00a0]?237/).waitFor(); await page.mouse.move(0, 0) }
    else assert.match(await run.locator('td[data-metric="inputTokens"]').getAttribute('title'), /62[\s\u202f\u00a0]?237/)
    const codex = page.locator('[data-benchmark-run]').nth(4)
    assert.equal((await codex.locator('td[data-metric="costUsd"]').textContent()).trim(), '—')
    await page.screenshot({ path: join(shots, `${profile}-${size}-measures.png`) })

    for (const format of ['csv', 'json']) {
      // In the « ⋯ » of the bar, at every width.
      if (wide) await page.locator('.desk-bar-keys').getByRole('button', { name: 'Plus', exact: true }).click()
      else await page.locator('[data-benchmark-more]').click()
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('menuitem', { name: format === 'csv' ? 'Mesures en CSV' : 'Tout en JSON', exact: true }).click(),
      ])
      const content = await readFile(await download.path(), 'utf8')
      if (format === 'json') {
        const exported = JSON.parse(content)
        assert.equal(exported.runs[0].metrics.inputTokens, 62237)
        assert.equal(exported.runs[4].metrics.costUsd, null)
        assert.equal(exported.runs[0].previewToken, undefined)
      } else {
        const rows = content.split('\r\n').map((row) => row.split(','))
        assert.equal(rows[1][rows[0].indexOf('input_tokens')], '62237')
        assert.equal(rows[5][rows[0].indexOf('cost_usd')], '')
      }
    }

    await page.getByRole('tab', { name: 'Graphique', exact: true }).click()
    // Wide, every measure has its chart; a phone shows the one it is asked.
    const bar = async (measure, variant) => {
      if (wide) return page.getByRole('region', { name: measure, exact: true }).locator(`[data-chart-row="${variant}"]`)
      await page.getByRole('combobox', { name: 'Mesure', exact: true }).click()
      await page.getByRole('option', { name: measure, exact: true }).click()
      return page.locator(`[data-chart-row="${variant}"]`)
    }
    assert.match(await (await bar('Tokens entrée', 'Opus')).getAttribute('aria-label'), /62[\s\u202f\u00a0]?237/)
    await page.screenshot({ path: join(shots, `${profile}-${size}-tokens.png`) })
    assert.match(await (await bar('Coût', 'Codex')).getAttribute('aria-label'), /—/)

    await page.getByRole('tab', { name: 'Productions', exact: true }).click()
    const outputs = page.locator('[data-benchmark-deliverables]')
    const index = outputs.locator('iframe[title="index.html"]').first()
    const piano = outputs.locator('iframe[title="piano.html"]')
    await index.waitFor()
    const a = await index.boundingBox(), b = await piano.boundingBox()
    assert.ok(Math.abs(a.y - b.y) < 2, 'different filenames of the same kind share a row')
    assert.ok(b.x > a.x + a.width, 'variants occupy neighboring columns')
    // A card shows one thing at a time: the other pages of a variant are in its own menu.
    await outputs.locator('[data-output-column]').first().getByRole('button', { name: /^Choisir ce que montre cette carte/ }).click()
    await page.getByRole(wide ? 'menuitemradio' : 'menuitem', { name: /about\.html/ }).waitFor()
    await page.keyboard.press('Escape')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'horizontal scrolling stays inside the comparison')
    await page.screenshot({ path: join(shots, `${profile}-${size}-outputs.png`) })
    if (wide) { await page.locator('[data-output-display]').click(); await page.getByRole('menuitemcheckbox', { name: 'Run 2', exact: true }).click(); await page.keyboard.press('Escape') }
    else await outputs.getByRole('radio', { name: 'Run 2', exact: true }).click()
    await page.waitForFunction(() => /preview-v1-2/.test(document.querySelector('iframe[title="piano.html"]')?.src ?? ''))
    assert.match(await piano.getAttribute('src'), /preview-v1-2/)

    if (wide) { await page.locator('.desk-bar-keys').getByRole('button', { name: 'Plus', exact: true }).click(); await page.getByRole('menuitem', { name: 'Évaluer à l’aveugle', exact: true }).click() }
    else await page.getByRole('button', { name: 'Évaluer à l’aveugle', exact: true }).click()
    await page.locator('[data-benchmark-blind]').waitFor()
    await page.locator('[data-output-column="Variante A"]').waitFor()
    assert.ok(!(await page.locator('[data-output-column]').allTextContents()).some((text) => text.includes('Sonnet')), 'blind headings hide the model')
    // Letters are drawn at random, and three cards may take two lines: the first two are neighbours whoever they are.
    const [first, second] = [0, 1].map((place) => outputs.locator('[data-output-column] iframe').nth(place))
    assert.ok(Math.abs((await first.boundingBox()).y - (await second.boundingBox()).y) < 2)
    await page.getByRole('button', { name: 'Révéler les variantes', exact: true }).click()
  }
}

try {
  const apiPort = await freePort()
  const webPort = await freePort()
  const config = join(data, 'config.toml')
  await writeFile(config, '[agents.codex]\nenabled = false\n[agents.opencode]\nenabled = false\n[agents.grok]\nenabled = false\n[agents.antigravity]\nenabled = false\n')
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
  await context.addInitScript((origin) => {
    if (window === window.top && location.origin === origin) localStorage.setItem('sillage.locale', 'fr')
  }, new URL(base).origin)
  const login = await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
  assert.ok(login.ok())
  const page = await context.newPage()
  const errors = []
  // Playwright's `serviceWorkers: 'block'` patches navigator.serviceWorker in every frame, which
  // throws inside the previews' opaque-origin sandbox. That is the harness, not the page.
  page.on('pageerror', (error) => {
    if (!/serviceWorker.*sandboxed/.test(error.message)) errors.push(error.message)
  })
  await mkdir(shots, { recursive: true })


  async function checkForm(page, base, profile) {
    let saved = null
    await page.route('**/api/benchmarks', async (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON()
        assert.equal(body.concurrency, 7)
        saved = { ...body, id: 'test-benchmark', variants: body.variants.map((v, i) => ({ ...v, id: String(i), label: 'Test', technicalLabel: 'Test', labelIsCustom: true, model: null, listPrice: null })), comparisons: [], inputs: [], runs: [], createdAt: Date.now(), updatedAt: Date.now(), seriesId: null }
        return route.fulfill({ json: saved })
      }
      return route.fulfill({ json: saved ? [saved] : [] })
    })
    await page.route('**/api/benchmarks/test-benchmark/settings', async (route) => {
      Object.assign(saved, route.request().postDataJSON())
      return route.fulfill({ json: saved })
    })
    for (const [size, viewport] of [['desktop', { width: 1440, height: 1000 }], ['mobile', { width: 390, height: 844 }]]) {
      await page.setViewportSize(viewport)
      await page.goto(base + '/benchmarks/new')
      const field = page.getByRole('spinbutton', { name: 'Exécutions simultanées', exact: true })
      await field.waitFor()
      assert.equal(await field.inputValue(), '1')
      await page.getByRole('textbox', { name: 'Nom', exact: true }).fill('Parallélisme configurable')
      await page.getByRole('textbox', { name: 'Prompt', exact: true }).fill('Test')
      await page.locator('[data-benchmark-variant]').first().waitFor()
      if (size === 'desktop') {
        // The field keeps itself within its bounds: what is out of them is brought back on leaving it.
        for (const [typed, kept] of [['0', '1'], ['1.5', '2'], ['121', '120'], ['', '120']]) {
          await field.fill(typed)
          await field.blur()
          await page.waitForFunction(([name, value]) => document.querySelector(`[data-run-setting="${name}"] input`)?.value === value, ['concurrency', kept])
        }
      } else for (const invalid of ['0', '1.5', '121', '']) {
        await field.fill(invalid)
        assert.ok(await page.getByRole('button', { name: 'Lancer le benchmark', exact: true }).isDisabled())
      }
      await field.fill('7')
      assert.ok(await page.getByRole('button', { name: 'Lancer le benchmark', exact: true }).isEnabled())
      await field.scrollIntoViewIfNeeded()
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await page.screenshot({ path: join(shots, profile + '-' + size + '-form.png') })
      await page.getByRole('button', { name: 'Lancer le benchmark', exact: true }).click()
      await page.getByRole('heading', { name: 'Parallélisme configurable', exact: true }).waitFor()
      const wide = size === 'desktop'
      const brief = async () => { if (wide) await page.locator('[data-benchmark-brief-open]').click() }
      // Scrolling the page must take the tabs away with it: pinned, they covered what was being read.
      assert.notEqual(await page.getByRole('tablist').evaluate((list) => getComputedStyle(list).position), 'sticky')
      // The brief reads as one sentence, and each button names what it changes.
      const facts = page.locator('[data-benchmark-facts]')
      await brief()
      assert.match(sentenceOf(await facts.innerText()), /^\d+ variantes? 1 run chacune 7 en parallèle 20 min max par run$/)
      const edit = page.locator('[data-benchmark-settings-edit]')
      assert.equal(await edit.innerText(), 'Réglages')
      assert.equal(await page.locator('[data-benchmark-lineup-edit]').innerText(), 'Variantes')
      // One dialog adjusts the three run settings, in one request.
      await edit.click()
      const dialog = page.getByRole('dialog').filter({ hasNot: facts })
      const fields = {
        repetitions: dialog.getByRole('spinbutton', { name: 'Runs par variante', exact: true }),
        concurrency: dialog.getByRole('spinbutton', { name: 'Exécutions simultanées', exact: true }),
        duration: dialog.getByRole('spinbutton', { name: wide ? 'Durée maximale' : 'Durée maximale (min)', exact: true }),
      }
      assert.deepEqual([await fields.repetitions.inputValue(), await fields.concurrency.inputValue(), await fields.duration.inputValue()], ['1', '7', '20'])
      const save = dialog.getByRole('button', { name: 'Enregistrer', exact: true })
      for (const [field, invalid] of [[fields.repetitions, '6'], [fields.duration, '0'], [fields.concurrency, '121']]) {
        const valid = await field.inputValue()
        await field.fill(invalid)
        assert.ok(await save.isDisabled(), `${invalid} is refused`)
        await field.fill(valid)
      }
      await fields.repetitions.fill('3')
      await fields.concurrency.fill('2')
      await fields.duration.fill('90')
      await page.screenshot({ path: join(shots, profile + '-' + size + '-edit.png') })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await save.click()
      await dialog.waitFor({ state: 'detached' })
      // A limit past an hour reads in hours; the sentence wraps between its parts, never past the screen.
      if (wide && !await facts.isVisible()) await brief()
      await facts.getByText(/1 h 30/).waitFor()
      assert.match(sentenceOf(await facts.innerText()), / 3 runs chacune 2 en parallèle 1 h 30 min max par run$/)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await page.screenshot({ path: join(shots, profile + '-' + size + '-brief.png') })
      await edit.click()
      assert.deepEqual([await fields.repetitions.inputValue(), await fields.concurrency.inputValue(), await fields.duration.inputValue()], ['3', '2', '90'])
      await page.keyboard.press('Escape')
    }
  }
  await checkForm(page, base, 'server')
  await checkResults(page, base, 'server')
  const webDist = join(data, 'web-dist')
  const build = run([join(webDir, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', webDist], webDir, { ...env, NODE_ENV: 'production' })
  const [buildCode] = await once(build, 'exit')
  assert.equal(buildCode, 0, build.diagnostics)
  const desktop = run(['--import', 'tsx', 'src/main.ts'], serverDir, {
    ...env, SILLAGE_PROFILE: 'desktop', SILLAGE_HANDSHAKE_FD: '3',
    SILLAGE_PORT: String(await freePort()), SILLAGE_DATA_DIR: join(data, 'desktop-data'), SILLAGE_WEB_ROOT: webDist,
  }, ['pipe', 'pipe', 'pipe', 'pipe'])
  const handshake = await new Promise((resolve, reject) => {
    let buffer = ''
    desktop.stdio[3].setEncoding('utf8')
    desktop.stdio[3].on('data', (chunk) => {
      buffer += chunk
      const end = buffer.indexOf('\n')
      if (end !== -1) resolve(JSON.parse(buffer.slice(0, end)))
    })
    desktop.once('exit', () => reject(new Error(desktop.diagnostics)))
  })
  const desktopOrigin = 'http://127.0.0.1:' + handshake.port
  const desktopContext = await browser.newContext({ serviceWorkers: 'block' })
  await desktopContext.addInitScript(() => { if (window === window.top) localStorage.setItem('sillage.locale', 'fr') })
  await desktopContext.addCookies([{ name: 'sillage_session', value: handshake.session, url: desktopOrigin }])
  const settings = await desktopContext.request.patch(desktopOrigin + '/api/me/settings', { data: { onboarding: { pending: false } } })
  assert.ok(settings.ok(), await settings.text())
  const desk = await desktopContext.newPage()
  desk.on('pageerror', (error) => { if (!/serviceWorker.*sandboxed/.test(error.message)) errors.push(error.message) })
  await checkForm(desk, desktopOrigin, 'desktop')
  await checkResults(desk, desktopOrigin, 'desktop')
  assert.deepEqual(errors, [])
  console.log('benchmark-concurrency-ui-check: ok; screenshots: ' + shots)
} finally {
  await browser?.close()
  for (const child of processes) child.kill('SIGTERM')
  await rm(data, { recursive: true, force: true })
}
