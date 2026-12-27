import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { PREFERRED_CLI_RELEASES } from '../packages/protocol/src/cli-versions.ts'

// Agent tiles on the new-conversation page: six on one row, the selected one lit in its vendor
// colour, a click anywhere on a tile selects it, and an outdated CLI carries its dot. On a phone, the
// same six in the sheet of the chip that names the CLI. Every CLI is a fake binary that only answers
// `--version`, so nothing real is launched; Codex reports an old version on purpose. Screenshots go
// to SHOTS or the temp dir.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const shots = process.env.SHOTS ?? tmpdir()
const data = await mkdtemp(join(tmpdir(), 'sillage-agent-tiles-'))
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
  for (let i = 0; i < 150; i++) {
    if (child.exitCode !== null) throw new Error(child.diagnostics)
    if (await fetch(url).then((response) => response.ok).catch(() => false)) return
    await delay(100)
  }
  throw new Error(`Server did not start: ${child.diagnostics}`)
}

// Every CLI at the release this Sillage targets, read from the table so a version bump does not
// light the dot on all of them; Codex alone stays behind.
const VERSIONS = { ...Object.fromEntries(Object.entries(PREFERRED_CLI_RELEASES).map(([agent, release]) => [agent, release.version])), codex: '0.160.0' }

try {
  let config = ''
  for (const [agent, version] of Object.entries(VERSIONS)) {
    const binary = join(data, `fake-${agent}`)
    await writeFile(binary, `#!/bin/sh\n[ "$1" = "--version" ] && echo ${version} && exit 0\nexit 1\n`)
    await chmod(binary, 0o755)
    config += `[agents.${agent}]\nbinary = "${binary}"\n`
  }
  await writeFile(join(data, 'config.toml'), config)
  const apiPort = await freePort()
  const webPort = await freePort()
  const env = {
    ...process.env,
    SILLAGE_PORT: String(apiPort),
    SILLAGE_HOST: '127.0.0.1',
    SILLAGE_CONFIG: join(data, 'config.toml'),
    SILLAGE_DATA_DIR: join(data, 'data'),
    SILLAGE_WEB_ROOT: join(data, 'web'),
  }
  delete env.NODE_ENV
  const server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  const base = `http://127.0.0.1:${webPort}`
  await Promise.all([ready(`http://127.0.0.1:${apiPort}/api/health`, server), ready(base, vite)])
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  const [seedCode] = await once(seed, 'exit')
  assert.equal(seedCode, 0, seed.diagnostics)

  browser = await chromium.launch()
  for (const viewport of [{ name: 'desktop', width: 1440, height: 1000 }, { name: 'phone', width: 390, height: 844 }]) {
    for (const theme of ['dark', 'light']) {
      const context = await browser.newContext({ viewport, locale: 'fr-FR', serviceWorkers: 'block', hasTouch: viewport.name === 'phone' })
      await context.addInitScript((value) => {
        localStorage.setItem('sillage.locale', 'fr')
        localStorage.setItem('sillage.theme', value)
      }, theme)
      assert.ok((await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())
      // The interface tour would cover the tiles in every screenshot.
      const settings = await (await context.request.get(`${base}/api/me/settings`)).json()
      await context.request.patch(`${base}/api/me/settings`, { headers: { origin: base }, data: { onboarding: { ...settings.onboarding, pending: false } } })
      const projects = await (await context.request.get(`${base}/api/projects`)).json()
      const project = projects.find((entry) => entry.name === 'Nimbus')
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.goto(`${base}/p/${project.id}/c/new?agent=claude`)
      // The account's synced appearance wins over local storage: set the theme on the page itself.
      const dress = () => page.evaluate((value) => { document.documentElement.dataset.theme = value }, theme)
      if (viewport.name === 'phone') {
        // One chip above the message field; the six CLIs, with their versions, in its sheet.
        const chip = page.locator('[data-draft-chip=agent]')
        await chip.waitFor()
        await dress()
        assert.equal((await chip.innerText()).trim(), 'Claude Code')
        const sheet = page.locator('[data-draft-sheet=agent]')
        const rows = sheet.getByRole('radio', { name: /Claude Code|Codex|OpenCode|Grok|Antigravity|Copilot/ })
        const open = async () => { await chip.tap(); await rows.first().waitFor() }
        await open()
        assert.equal(await rows.count(), 6)
        assert.match(await rows.first().innerText(), new RegExp(`v${VERSIONS.claude}`))
        // Outdated Codex carries the dot; up-to-date CLIs do not. Every row is as tall as a finger.
        assert.deepEqual(await rows.evaluateAll((nodes) => nodes.filter((node) => node.querySelector('.bg-caution')).map((node) => /Codex/.test(node.innerText))), [true])
        assert.ok((await rows.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().height))).every((height) => height >= 44))
        await page.waitForTimeout(400)
        await page.screenshot({ path: join(shots, `agent-tiles-phone-${theme}.png`) })
        // A choice applies at once and closes the sheet.
        await rows.filter({ hasText: 'Copilot' }).tap()
        await sheet.waitFor({ state: 'detached' })
        assert.match(await chip.innerText(), /Copilot/)
        await open()
        assert.deepEqual(await rows.evaluateAll((nodes) => nodes.filter((node) => node.getAttribute('aria-checked') === 'true').map((node) => /Copilot/.test(node.innerText))), [true])
        assert.deepEqual(errors, [])
        await context.close()
        console.log(`${viewport.name} ${theme}: ok`)
        continue
      }
      const radios = page.locator('input[name="draft-agent"]')
      await radios.first().waitFor()
      assert.equal(await radios.count(), 6)
      await page.getByText(`v${VERSIONS.claude}`).waitFor()
      await dress()

      // One row of six.
      const tops = await radios.evaluateAll((inputs) => inputs.map((input) => Math.round(input.closest('label').getBoundingClientRect().top)))
      assert.equal(new Set(tops).size, 1, `rows: ${tops}`)

      // The name, not only the logo, selects: the click lands on the covering radio.
      await page.locator('label', { hasText: 'Copilot' }).getByText('Copilot').click({ force: true })
      assert.equal(await page.locator('input[value="copilot"]').isChecked(), true)
      await page.locator('label', { hasText: 'Claude Code' }).click()
      assert.equal(await page.locator('input[value="claude"]').isChecked(), true)
      await page.waitForTimeout(300) // past the border-colour transition
      const lit = await page.locator('label.sg-agent-tile-selected').evaluate((tile) => getComputedStyle(tile).borderTopColor)
      assert.match(lit, /217, 119, 87|0\.7\d* 0\.1|rgb\(217/, `Claude tile lit in its colour, got ${lit}`)
      // Outdated Codex carries the dot; up-to-date CLIs do not.
      assert.equal(await page.locator('label', { hasText: 'Codex' }).locator('.bg-caution').count(), 1)
      assert.equal(await page.locator('label', { hasText: 'Claude Code' }).locator('.bg-caution').count(), 0)

      await page.waitForTimeout(400)
      const fieldset = page.locator('fieldset').first()
      await fieldset.screenshot({ path: join(shots, `agent-tiles-${viewport.name}-${theme}.png`) })
      // Every vendor lit in turn, for review: black-and-white brands glow in ink.
      for (const other of ['codex', 'grok', 'copilot']) {
        await page.locator(`input[value="${other}"]`).check()
        await page.waitForTimeout(300)
        await page.locator('fieldset').first().screenshot({ path: join(shots, `agent-tiles-${other}-${theme}.png`) })
      }
      await page.locator('input[value="claude"]').check()
      if (theme === 'dark') await page.screenshot({ path: join(shots, `agent-tiles-${viewport.name}-page.png`) })
      assert.deepEqual(errors, [])
      await context.close()
      console.log(`${viewport.name} ${theme}: ok`)
    }
  }
  console.log(`agent tiles check passed, screenshots in ${shots}`)
} finally {
  await browser?.close()
  for (const child of processes) child.kill()
  await rm(data, { recursive: true, force: true })
}
