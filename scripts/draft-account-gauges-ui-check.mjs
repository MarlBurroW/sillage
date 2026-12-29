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

// Accounts on the new-conversation page, with mocked accounts and usage (no CLI is probed): each one
// shows its plan, one ring for its most loaded window and every window in words, without pointing at
// anything; each window is a progress bar in the tooltip (below the cards on touch screens), a clearly
// freer account is pointed out once the selected one runs high, and with the CLI sign-in alone the row
// is a plain group rather than a choice. Screenshots go to SHOTS or the temp dir.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const shots = process.env.SHOTS ?? tmpdir()
const data = await mkdtemp(join(tmpdir(), 'sillage-account-gauges-'))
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

const VERSIONS = { claude: '2.1.332', codex: '0.160.0', opencode: '2.4.2', grok: '1.0.94', antigravity: '1.5.2', copilot: '1.0.117' }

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
  const now = Date.now()
  const win = (id, label, u, h) => ({ id, label, utilization: u, resetsAt: now + h * 3600e3 })
  const USAGE = {
    '': { plan: 'max', windows: [win('five_hour', '5 h', 0.82, 2), win('seven_day', '7 jours', 0.45, 70), win('model:Fable', 'Fable', 0.93, 70)] },
    perso: { plan: 'pro', windows: [win('five_hour', '5 h', 0.12, 4), win('seven_day', '7 jours', 0.31, 50)] },
    pro: { plan: 'max', windows: [win('five_hour', '5 h', 0.4, 1), win('seven_day', '7 jours', 0.62, 30), win('model:Fable', 'Fable', 0.58, 30)] },
  }
  for (const viewport of [{ name: 'desktop', width: 1440, height: 1000 }, { name: 'phone', width: 390, height: 844 }]) {
    for (const mode of ['accounts', 'single']) {
      const context = await browser.newContext({ viewport, locale: 'fr-FR', serviceWorkers: 'block', hasTouch: viewport.name === 'phone' })
      await context.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
      await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
      const settings = await (await context.request.get(`${base}/api/me/settings`)).json()
      await context.request.patch(`${base}/api/me/settings`, { headers: { origin: base }, data: { onboarding: { ...settings.onboarding, pending: false } } })
      const project = (await (await context.request.get(`${base}/api/projects`)).json()).find((p) => p.name === 'Nimbus')
      const page = await context.newPage()
      await page.route('**/api/claude-accounts', (route) => route.fulfill({ json: { accounts: mode === 'single' ? [] : [
        { id: 'perso', label: 'Perso', kind: 'oauth' }, { id: 'pro', label: 'Équipe', kind: 'oauth' }, { id: 'key', label: 'Clé du labo', kind: 'apiKey' }] } }))
      await page.route('**/api/agents/claude/usage**', (route) => {
        const account = new URL(route.request().url()).searchParams.get('account') ?? ''
        const u = USAGE[account]
        return route.fulfill({ json: { agent: 'claude', plan: u.plan, limitsAvailable: true, windows: u.windows, credits: null, fetchedAt: now - 40e3 } })
      })
      await page.goto(`${base}/p/${project.id}/c/new?agent=claude`)
      // A phone says it in the middle of its page, and a press opens the cards.
      if (viewport.name === 'phone') {
        const glance = page.locator('[data-account-glance]')
        await glance.getByText('7 jours 45 %').waitFor()
        await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
        await page.waitForTimeout(300)
        await page.screenshot({ path: join(shots, `account-${mode}-glance.png`) })
        assert.equal(await glance.getByText('Plus de marge sur Perso').count(), mode === 'accounts' ? 1 : 0, 'a freer account is named')
        await glance.tap()
      }
      // On a Monday the column's task says « dans 7 jours » too, in words kept hidden.
      if (viewport.name === 'phone') await page.getByText(/^7 jours/).filter({ visible: true }).first().waitFor()
      else await page.locator('.start-accounts').getByText('7 j 45 %').waitFor()
      await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
      await page.waitForTimeout(400)
      const group = viewport.name === 'phone' ? page.locator('[data-draft-sheet=account]') : page.locator('.start-accounts')
      await group.screenshot({ path: join(shots, `account-${mode}-${viewport.name}.png`) })
      if (mode === 'single') {
        assert.equal(await page.getByRole('radiogroup', { name: 'Compte' }).count(), 0, 'nothing to choose')
        assert.equal(await page.getByRole('group', { name: 'Compte' }).count(), 1)
      } else {
        // One ring per account, its centre the most loaded window; the others spelled out beside it.
        const cli = page.getByRole('radio', { name: /Connexion du CLI/ })
        await cli.locator('[aria-hidden]').getByText('93', { exact: true }).waitFor()
        await cli.getByText('Fable 93 %').waitFor()
        if (viewport.name === 'desktop') {
          // Every window of every account is on the page, in full, with nothing under the pointer.
          const chips = await page.locator('.start-account').evaluateAll((nodes) => nodes.map((node) => {
            const words = node.querySelector('.start-account-windows')
            return { says: words.textContent.trim().replace(/\s+/g, ' '), whole: words.scrollWidth <= words.clientWidth }
          }))
          assert.deepEqual(chips.map((chip) => chip.says), ['Fable 93 % 5 h 82 % 7 j 45 %', '7 j 31 % 5 h 12 %', '7 j 62 % Fable 58 % 5 h 40 %', "Clé API · facturée à l'usage"].slice(0, chips.length))
          assert.ok(chips.every((chip) => chip.whole), JSON.stringify(chips))
          // Every window as a progress bar in the tooltip, most loaded first.
          await cli.hover()
          const tip = page.getByRole('tooltip')
          await tip.getByText('Fable').waitFor()
          assert.equal(await tip.locator('.bg-critical').count(), 1)
          assert.equal(await tip.locator('.bg-caution').count(), 1)
          await page.waitForTimeout(300)
          await page.screenshot({ path: join(shots, 'account-tooltip.png'), clip: { x: 400, y: 40, width: 900, height: 470 } })
        } else {
          // Touch never opens it: the selected account's bars show under the cards.
          await page.getByText(/Remise à zéro dans 3 j/).first().waitFor()
        }
        // Selected at 93 %: Perso (31 % at most) is pointed out, Équipe (62 %) is not.
        assert.equal(await page.getByRole('radio', { name: /^Équipe/ }).getByText('Plus de marge').count(), 0)
        assert.equal(await page.getByRole('radio', { name: /^Perso/ }).getByText('Plus de marge').count(), 1)
        await page.mouse.move(0, 0)
        await page.getByRole('radio', { name: /^Perso/ }).click()
        if (viewport.name === 'phone') {
          // Choosing closes the sheet, and the page says the account it now is.
          await page.locator('[data-draft-sheet=account]').waitFor({ state: 'detached' })
          await page.locator('[data-account-glance]').getByText('7 jours 31 %').waitFor()
        }
        assert.equal(await page.getByText('Plus de marge').count(), 0, 'no hint once a roomy account is selected')
        if (viewport.name === 'phone') await page.locator('[data-account-glance]').tap()
        await page.getByRole('radio', { name: /Connexion du CLI/ }).click()
      }
      if (mode === 'accounts' && viewport.name === 'desktop') {
        await page.screenshot({ path: join(shots, 'account-page.png') })
      }
      await context.close()
    }
  }
  console.log(`account gauges check passed, screenshots in ${shots}`)
} finally {
  await browser?.close()
  for (const child of processes) child.kill()
  await rm(data, { recursive: true, force: true })
}
