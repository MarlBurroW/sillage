import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { t } from './checks/harness.mjs'
import { pinConversationTools, toolbarAction } from './checks/toolbar.mjs'

// Where instructions live: toolbar icon and label, layer cards in the dialog and the project page, mode change.
// Personal instructions: their card in the dialog, in the settings and in a personal discussion.
// Real components and API, temporary database. No CLI enabled.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const Database = createRequire(join(serverDir, 'package.json'))('better-sqlite3')
const data = await mkdtemp(join(tmpdir(), 'sillage-ui-check-'))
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
  const apiPort = await freePort()
  const webPort = await freePort()
  const config = join(data, 'config.toml')
  await writeFile(config, ['claude', 'codex', 'opencode', 'grok'].map(agent => `[agents.${agent}]\nenabled = false\n`).join(''))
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
  const shots = process.env.SILLAGE_UI_SHOTS ?? await mkdtemp(join(tmpdir(), 'sillage-instructions-shots-'))
  await mkdir(shots, { recursive: true })

  let landing
  for (const viewport of [{ name: 'wide', width: 1440, height: 900 }, { name: 'phone', width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, locale: 'fr-FR', serviceWorkers: 'block', hasTouch: viewport.name === 'phone' })
    await context.addInitScript(() => { localStorage.setItem('sillage.locale', 'fr'); localStorage.setItem('sillage.theme', 'dark') })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.setDefaultTimeout(12000)
    await page.goto(base)
    await page.getByRole('textbox', { name: "Nom d'utilisateur", exact: true }).fill('alex')
    await page.getByRole('textbox', { name: 'Mot de passe', exact: true }).fill('sillage-demo')
    await page.getByRole('button', { name: 'Se connecter', exact: true }).click()
    const phone = viewport.name === 'phone'
    // A phone opens on the sessions of the project, a computer in the last one.
    await page.waitForURL(phone ? /\/sessions$/ : /\/(p\/[^/]+\/c|discussions)\/[^/]+$/)
    if (landing) await page.goto(landing)
    const conversationUrl = page.url()
    landing ??= conversationUrl
    const projectId = new URL(conversationUrl).pathname.split('/')[2]
    const before = await (await context.request.get(`${base}/api/projects/${projectId}/instructions`)).json()
    // The place is named by the pinned button; in « More » it is a plain row.
    await pinConversationTools(context.request, ['instructions'], { base })
    await page.reload()

    // The toolbar names the place before any click, and no longer mentions a SILLAGE.md file. On a phone
    // it is a tile of the « Session » sheet, which has a word for it.
    const button = phone ? await toolbarAction(page, t('conversation.instructions')) : page.getByRole('button', { name: /^Consignes · / })
    await button.waitFor()
    if (!phone) assert.equal(await button.getAttribute('aria-label'), before.mode === 'sillage' ? 'Consignes · Enregistrées dans Sillage' : `Consignes · ${before.repoFiles[0]?.path ?? 'AGENTS.md'}, dans le dépôt`)
    if (viewport.name === 'wide') {
      await button.hover()
      await page.getByRole('tooltip').first().waitFor()
      const box = await button.boundingBox()
      await page.screenshot({ path: join(shots, 'wide-toolbar.png'), clip: { x: box.x - 260, y: 0, width: 520, height: box.y + box.height + 60 } })
    }
    await button.click()
    if (phone) await page.locator('[data-session-sheet]').waitFor({ state: 'detached' })
    const dialog = page.getByRole('dialog')
    // Cards on a phone, tabs on a computer: a layer each either way, the project's first shown.
    const layer = (name, chosen) => phone
      ? dialog.getByRole('button', { name: new RegExp(name), ...(chosen && { pressed: true }) })
      : dialog.getByRole('tab', { name, exact: true, ...(chosen && { selected: true }) })
    await layer('Ce projet', true).waitFor()
    assert.equal(await dialog.getByText('SILLAGE.md').count(), 0)
    await page.screenshot({ path: join(shots, `${viewport.name}-dialog.png`) })

    // The rows choose the layer edited.
    await layer('Tous les projets').click()
    await layer('Tous les projets', true).waitFor()

    // One per layer; the personal one edits the account's own section.
    const names = phone
      ? (await dialog.getByRole('group', { name: 'Consignes' }).getByRole('button', { name: /^(Tous les projets|Pour toi|Ce projet)/ }).allInnerTexts()).map((text) => text.split('\n')[0])
      : await dialog.getByRole('tab', { name: /^(Tous les projets|Pour toi|Ce projet)$/ }).allInnerTexts()
    assert.deepEqual(names, phone ? ['Tous les projets', 'Pour toi', 'Ce projet'] : ['Ce projet', 'Pour toi', 'Tous les projets'])
    await layer('Pour toi').click()
    await layer('Pour toi', true).waitFor()
    const own = `- Explique-moi le jargon (${viewport.name}).`
    await dialog.getByPlaceholder(/Je débute en programmation/).fill(own)
    await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click()
    await dialog.getByText(/Modifié par/).waitFor()
    assert.equal((await (await context.request.get(`${base}/api/instructions/personal`)).json()).content, own)
    await page.screenshot({ path: join(shots, `${viewport.name}-dialog-personal.png`) })
    if (!phone) {
      // Going to another tab loses nothing of what is being written, and closing asks.
      await dialog.getByPlaceholder(/Je débute en programmation/).fill(`${own}\nPas encore enregistré.`)
      await layer('Ce projet').click()
      await layer('Ce projet', true).waitFor()
      await page.keyboard.press('Escape')
      await dialog.getByRole('button', { name: 'Continuer à écrire', exact: true }).click()
      await layer('Pour toi').click()
      assert.equal(await dialog.getByPlaceholder(/Je débute en programmation/).inputValue(), `${own}\nPas encore enregistré.`)
      await dialog.getByRole('button', { name: 'Annuler', exact: true }).click()
      assert.equal(await dialog.getByPlaceholder(/Je débute en programmation/).inputValue(), own)
    }
    await layer('Ce projet').click()

    if (viewport.name === 'wide') {
      // Changing the place goes through its own dialog, then shows everywhere.
      const target = before.mode === 'sillage' ? 'repo' : 'sillage'
      const place = dialog.getByRole('combobox', { name: 'Ce projet', exact: true })
      await place.click()
      await page.getByRole('option', { name: new RegExp(target === 'repo' ? 'dans le dépôt' : 'Dans Sillage') }).click()
      const change = page.getByRole('dialog', { name: 'Où ranger les consignes de ce projet' })
      await change.waitFor()
      await page.waitForTimeout(400)
      await page.screenshot({ path: join(shots, 'wide-change.png') })
      await change.getByRole('button', { name: 'Appliquer', exact: true }).click()
      await change.waitFor({ state: 'detached' })
      // The project's line names the place: Sillage, or the repository file.
      const expected = target === 'sillage' ? 'Dans Sillage' : /(AGENTS|CLAUDE)\.md/
      await place.filter({ hasText: expected }).waitFor()
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: target === 'sillage' ? 'Consignes · Enregistrées dans Sillage' : /^Consignes · .*dans le dépôt$/ }).waitFor()

      // Project page: the same layers as lines, the global and personal ones leading to their settings.
      await page.goto(`${base}/p/${projectId}?section=instructions`)
      const card = page.locator('section[aria-label="Consignes"]')
      const links = card.getByRole('link', { name: /: (Tous les projets|Pour toi)$/ })
      await links.nth(1).waitFor()
      assert.deepEqual(await links.evaluateAll((all) => all.map((link) => link.getAttribute('href'))), ['/settings/consignes?section=global', '/settings/consignes?section=personal'])
      // The project's own line is the editor below: it says where it is kept, and leads nowhere.
      assert.equal(await card.getByRole('link', { name: /Ce projet/ }).count(), 0)
      await page.screenshot({ path: join(shots, 'wide-project-page.png') })
      await context.request.patch(`${base}/api/projects/${projectId}/instructions`, { data: { mode: before.mode } })
      await links.nth(1).click()
      await page.waitForURL(/\/settings\/consignes\?section=personal$/)
    } else {
      await page.goto(`${base}/settings/consignes`)
    }

    // Settings, on a phone: the same cards, the personal one chosen by default, and a third naming the
    // projects' own. On a computer the three are tabs, and the last lists where each project keeps its own.
    if (phone) {
      const layers = page.getByRole('group', { name: 'Consignes' })
      await layers.getByRole('button', { name: /^Pour toi/, pressed: true }).waitFor()
      assert.match(await layers.innerText(), /Tous les projets[\s\S]*Pour toi[\s\S]*Chaque projet\s+Sur la page du projet/)
    } else await page.getByRole('tab', { name: 'Pour toi', selected: true }).waitFor()
    assert.equal(await page.locator('textarea').inputValue(), own)
    await page.screenshot({ path: join(shots, `${viewport.name}-settings-personal.png`), fullPage: true })
    if (phone) {
      await page.getByRole('group', { name: 'Consignes' }).getByRole('button', { name: /^Tous les projets/ }).click()
      await page.waitForURL(/section=global$/)
    } else {
      await page.getByRole('tab', { name: 'Chaque projet' }).click()
      const project = page.locator(`main a[href="/p/${projectId}?section=instructions"]`)
      await project.waitFor()
      await page.screenshot({ path: join(shots, `${viewport.name}-settings-projects.png`), fullPage: true })
      await page.getByRole('tab', { name: 'Tous les projets' }).click()
      await page.waitForURL((url) => url.pathname === '/settings/consignes' && url.search === '')
    }
    await page.getByPlaceholder(/Répondre en français/).waitFor()
    await page.screenshot({ path: join(shots, `${viewport.name}-settings-global.png`), fullPage: true })

    // A personal discussion: the global and personal instructions, then its memory, a card or a tab each.
    const me = (await (await context.request.get(`${base}/api/auth/me`)).json())
    const userId = me.user?.id ?? me.id
    const discussion = `check-discussion-${viewport.name}`
    const db = new Database(join(data, 'data', 'sillage.db'))
    db.pragma('busy_timeout = 5000')
    // A demo conversation lends its agent and configuration: no CLI runs here.
    db.prepare(`INSERT INTO conversations (id, project_id, user_id, agent, title, status, config, created_at, updated_at)
      SELECT ?, NULL, ?, agent, 'Discussion du contrôle', 'idle', config, ?, ? FROM conversations WHERE agent = 'claude' LIMIT 1`).run(discussion, userId, Date.now(), Date.now())
    db.close()
    await page.goto(`${base}/discussions/${discussion}`)
    if (phone) await (await toolbarAction(page, t('conversation.instructions'))).click()
    else await page.getByRole('button', { name: 'Mémoire et consignes', exact: true }).click()
    // The sheet leaves as the window it opens comes.
    if (phone) await page.locator('[data-session-sheet]').waitFor({ state: 'detached' })
    const context2 = page.getByRole('dialog')
    const part = (label) => phone ? context2.getByRole('button', { name: new RegExp(`^${label}`) }) : context2.getByRole('tab', { name: label, exact: true })
    for (const label of ['Tous les projets', 'Pour toi', phone ? 'Mémoire personnelle' : 'Mémoire']) await part(label).waitFor()
    if (!phone) await context2.getByText('Rien de retenu pour l’instant').or(context2.locator('[data-memory-file]').first()).first().waitFor()
    await part('Pour toi').click()
    assert.equal(await context2.locator('textarea').inputValue(), own)
    await page.screenshot({ path: join(shots, `${viewport.name}-discussion-dialog.png`) })
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log(`Instructions place check passed. Screenshots: ${shots}`)
} finally {
  await browser?.close()
  for (const child of processes) child.kill()
  await rm(data, { recursive: true, force: true })
}
