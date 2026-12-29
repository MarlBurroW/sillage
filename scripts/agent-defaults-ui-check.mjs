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

// CLI defaults from the composer: the settings panel saves them at any time, and a first session
// sent with tuned settings offers once per CLI to keep them. Real API on a temporary database;
// Claude points to a fake binary, so no agent ever runs. Desktop and phone.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-agent-defaults-'))
const shots = process.env.SHOTS ?? data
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

try {
  const fakeClaude = join(data, 'fake-claude')
  await writeFile(fakeClaude, '#!/bin/sh\necho 2.1.351\n')
  await chmod(fakeClaude, 0o755)
  const apiPort = await freePort()
  const webPort = await freePort()
  const config = join(data, 'config.toml')
  await writeFile(config, `[agents.claude]\nbinary = "${fakeClaude}"\n`)
  const env = {
    ...process.env,
    SILLAGE_PORT: String(apiPort),
    SILLAGE_HOST: '127.0.0.1',
    SILLAGE_CONFIG: config,
    SILLAGE_DATA_DIR: join(data, 'data'),
    SILLAGE_WEB_ROOT: join(data, 'web'),
  }
  delete env.NODE_ENV
  delete env.SILLAGE_INSTALL_DIR
  const server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  const base = `http://127.0.0.1:${webPort}`
  await Promise.all([ready(`http://127.0.0.1:${apiPort}/api/health`, server), ready(base, vite)])
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  const [seedCode] = await once(seed, 'exit')
  assert.equal(seedCode, 0, seed.diagnostics)

  browser = await chromium.launch()
  for (const viewport of [{ name: 'desktop', width: 1440, height: 1000 }, { name: 'phone', width: 390, height: 844 }]) {
    const phone = viewport.name === 'phone'
    const context = await browser.newContext({ viewport, locale: 'fr-FR', serviceWorkers: 'block', hasTouch: phone, isMobile: phone })
    await context.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
    assert.ok((await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())
    const settings = async () => (await context.request.get(`${base}/api/me/settings`)).json()
    // Each viewport starts from a never-asked account with protocol defaults.
    const start = await settings()
    const pristine = { ...start.agentDefaults.claude, permissionMode: 'manual', effort: 'medium' }
    assert.ok((await context.request.patch(`${base}/api/me/settings`, { data: { agentDefault: pristine, agentDefaultsOffered: [] } })).ok())
    const projects = await (await context.request.get(`${base}/api/projects`)).json()
    const project = projects.find((entry) => entry.name === 'Nimbus')
    assert.ok(!project.defaultConfig.claude, 'the seed must not give Nimbus its own Claude defaults')
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))

    const openPanel = async () => {
      // A phone has it behind the model: a chip of the draft, then a line of the session's sheet.
      if (!phone) await page.getByRole('button', { name: /^Réglages de la conversation,/ }).click()
      else if (page.url().includes('/c/new')) await page.locator('[data-draft-chip="model"]').click()
      else {
        await page.locator('[data-session-line] [data-toolbar-more]').click()
        await page.locator('[data-session-model]').click()
      }
      await page.getByText('Réglages de la conversation', { exact: true }).last().waitFor()
    }
    const pickPermission = async (label) => {
      await page.locator('[data-setting-row="permission"]').click()
      await page.getByRole('radio', { name: new RegExp(`^${label}`) }).click()
      // On a computer the values stay open once one is chosen, and the arrow of their title goes back.
      if (!phone) await page.getByRole('button', { name: 'Retour', exact: true }).click()
      await page.locator('[data-setting-row="permission"]').waitFor()
    }
    const closePanel = () => phone ? page.getByRole('button', { name: 'Terminé', exact: true }).click() : page.keyboard.press('Escape')

    // 1. A fresh draft already runs on the defaults: the footer says so.
    await page.goto(`${base}/p/${project.id}/c/new?agent=claude`)
    const input = page.getByPlaceholder(/^Écris ton message/)
    await input.waitFor()
    await openPanel()
    await page.getByRole('button', { name: 'Défauts de Claude Code', exact: true }).waitFor()

    // 2. Tune permissions: the footer offers to save, but nothing is saved without asking.
    await pickPermission('Éditions acceptées')
    await page.getByRole('button', { name: 'Définir par défaut pour Claude Code', exact: true }).waitFor()
    await page.screenshot({ path: join(shots, `agent-defaults-${viewport.name}-panel.png`) })
    await closePanel()
    assert.equal((await settings()).agentDefaults.claude.permissionMode, 'manual')

    // 3. First message: the conversation opens with the question above its composer.
    await input.fill('Premier message')
    await input.press('Enter')
    await page.waitForURL(/\/c\/(?!new)[^/?]+$/)
    const offer = page.getByText('Garder ces réglages pour tes prochaines sessions Claude Code ?')
    await offer.waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'offer bar overflows')
    await page.screenshot({ path: join(shots, `agent-defaults-${viewport.name}-offer.png`) })
    await page.getByRole('button', { name: 'Définir par défaut', exact: true }).click()
    await offer.waitFor({ state: 'detached' })
    const accepted = await settings()
    assert.equal(accepted.agentDefaults.claude.permissionMode, 'acceptEdits')
    assert.deepEqual(accepted.agentDefaultsOffered, ['claude'])
    assert.deepEqual(accepted.agentDefaults.claude.additionalDirectories, [])

    // 4. Next session starts there. A seasoned change is saved from the panel; no second offer.
    await page.goto(`${base}/p/${project.id}/c/new?agent=claude`)
    await input.waitFor()
    await openPanel()
    await page.getByRole('button', { name: 'Défauts de Claude Code', exact: true }).waitFor()
    await pickPermission('Plan')
    await page.getByRole('button', { name: 'Définir par défaut pour Claude Code', exact: true }).click()
    await page.getByRole('button', { name: 'Défauts de Claude Code', exact: true }).waitFor()
    assert.equal((await settings()).agentDefaults.claude.permissionMode, 'plan')
    await pickPermission('Demander')
    await closePanel()
    await input.fill('Deuxième message')
    await input.press('Enter')
    await page.waitForURL(/\/c\/(?!new)[^/?]+$/)
    await page.getByPlaceholder(/^Écris ton message|^Ta réponse|^Infléchir/).first().waitFor().catch(() => {})
    await delay(800)
    assert.equal(await offer.count(), 0, 'the offer came back for a CLI already asked')

    // 5. In the conversation itself, the panel still saves defaults.
    await openPanel()
    await page.getByRole('button', { name: 'Définir par défaut pour Claude Code', exact: true }).waitFor()
    await closePanel()

    assert.deepEqual(errors, [])
    await context.close()
    console.log(`${viewport.name}: ok`)
  }
  console.log(`agent defaults UI check passed; screenshots in ${shots}`)
} finally {
  await browser?.close()
  for (const child of processes) child.kill()
  if (!process.env.SHOTS) await rm(data, { recursive: true, force: true }).catch(() => {})
}
