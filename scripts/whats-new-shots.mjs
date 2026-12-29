#!/usr/bin/env node
// Run after pnpm build. --devblog also saves the full-resolution views for the article.
// A disposable Workshop clone, the local GitHub fixture and a scripted reader keep everything
// on this machine. Only the names in the sample project and the code stay in English.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { chmodSync, copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { defaultConfigFor } from '../packages/protocol/dist/index.js'
import { disabledAgents, startStack, translator } from './checks/harness.mjs'
import { agentPages } from './checks/settings-pages.mjs'
import { toolbarAction } from './checks/toolbar.mjs'
import { forkedPull } from './checks/forked-pull.mjs'
import { readerTool } from './checks/review-reader.mjs'
import { startFakeGitHub } from './fake-github.mjs'
import { reviewableApi, samplePulls } from './fake-github-pulls.mjs'

const root = join(import.meta.dirname, '..')
const Database = createRequire(join(root, 'apps/server/package.json'))('better-sqlite3')
const wide = { width: 1280, height: 800 }
const phone = { width: 390, height: 844 }
const app = join(root, 'apps/web/public/whats-new/0.64.0')
const blog = join(root, 'site/screenshots/devblog-064')
const selected = (key, fallback) => process.env[key]?.split(',') ?? fallback

function fixtureConfig(dir) {
  const agent = join(dir, 'grok.mjs')
  copyFileSync(join(root, 'apps/server/test/fixtures/grok-agent.mjs'), agent)
  chmodSync(agent, 0o700)
  mkdirSync(join(dir, '.grok/sessions'), { recursive: true })
  writeFileSync(join(dir, '.grok/config.toml'), '[cli]\n')
  return disabledAgents('claude', 'codex', 'opencode', 'antigravity', 'copilot') + '[agents.grok]\nbinary = ' + JSON.stringify(agent) + '\n'
}

async function capture(lang, theme) {
  const t = translator(lang)
  const fr = lang === 'fr'
  const list = samplePulls()
  const entry = list[0]
  if (fr) {
    const titles = new Map([
      [482, 'Limiter les tentatives de connexion'],
      [475, 'Enregistrer les dates du calendrier en UTC'],
      [479, 'Exporter les factures en PDF'],
      [91, 'Ouvrir le port du nouveau relais'],
    ])
    for (const pull of list) pull.title = titles.get(pull.number) ?? pull.title
    entry.threads[0].comments[0].body = 'Derrière notre proxy, `request.ip` est-elle bien l’adresse du visiteur ?'
    entry.body = 'Au bout de cinq échecs, le compte est bloqué **15 minutes**.'
  }
  const github = await startFakeGitHub({ seed: false, reviewable: reviewableApi(list) })
  let stack
  try {
    const env = {
      SILLAGE_GITHUB_API_URL: github.url, GIT_CONFIG_NOSYSTEM: '1',
      FIXTURE_NAMED_PROMPT: JSON.stringify({ match: 'acme/workshop#482', steps: [{ wait: 15000 }] }),
    }
    stack = await startStack({
      locale: lang, web: 'dist', viewport: wide,
      config: dir => {
        env.HOME = dir
        env.GROK_HOME = join(dir, '.grok')
        return fixtureConfig(dir)
      },
      env,
    })
    const { workspacePath } = await forkedPull(stack.data, entry)
    const database = new Database(join(stack.data, 'data/sillage.db'))
    const call = async (method, path, data) => {
      const response = await stack.context.request.fetch(path, { method, data })
      assert.ok(response.ok(), method + ' ' + path + ' ' + response.status() + ' ' + (await response.text()).slice(0, 250))
      return response.status() === 204 ? null : response.json()
    }
    await call('PUT', '/api/git-credentials', { host: 'github.com', token: 'fake-token' })
    const project = await call('POST', '/api/projects', { name: 'Workshop', workspacePath, visibility: 'private' })
    const discussion = await call('POST', '/api/discussions', { agent: 'grok', config: defaultConfigFor('grok'), title: fr ? 'Accès hors ligne' : 'Offline access' })
    const folders = await call('GET', '/api/discussions/workspaces')
    const folder = folders.find(item => item.conversations.some(row => row.id === discussion.id))
    await writeFile(join(folder.path, 'offline.md'), '# Offline access\n')
    await writeFile(join(folder.path, 'notes.txt'), 'Ideas\n')
    const offered = database.prepare("INSERT INTO restart_resumes (id, conversation_id, status, reason, created_at) VALUES (?, ?, 'offered', 'manual', ?)")
    for (const [i, title] of (fr ? ['Tests de connexion', 'Durée du blocage'] : ['Sign-in tests', 'Lockout duration']).entries()) {
      const session = await call('POST', '/api/projects/' + project.id + '/conversations', { agent: 'grok', config: defaultConfigFor('grok'), title })
      database.prepare("UPDATE conversations SET status = 'interrupted', agent_session_id = ? WHERE id = ?").run('offline-' + i, session.id)
      offered.run('example-' + i, session.id, Date.now() - 150000)
    }
    database.close()
    const settings = await call('GET', '/api/me/settings')
    const directory = join(blog, fr ? 'fr' : '')
    await mkdir(app, { recursive: true })
    if (process.argv.includes('--devblog')) await mkdir(directory, { recursive: true })
    await call('PATCH', '/api/me/settings', {
      interfaceLanguage: lang, onboarding: { ...settings.onboarding, completedAt: Date.now(), pending: false },
      appearance: { ...(settings.appearance ?? { syntax: null, values: {} }), theme },
      whatsNew: { showAfterUpdate: false, lastSeenVersion: '0.64.0' },
    })
    const context = await stack.newContext({ locale: lang, deviceScaleFactor: 2, colorScheme: theme, reducedMotion: 'reduce' })
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    const main = page.getByRole('main')
    const dialog = page.getByRole('dialog')
    const tab = key => main.getByRole('tab', { name: new RegExp('^' + t(key)) })
    const button = (key, scope = main) => scope.getByRole('button', { name: t(key), exact: true })
    const save = async (id, scope = page, slide = true) => {
      await page.mouse.move(1, 1)
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(500)
      const png = await scope.screenshot({ animations: 'disabled', caret: 'hide' })
      const encode = async (file, max) => {
        const result = await page.evaluate(async ({ base64, max }) => {
          const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + base64)).blob())
          const width = Math.min(max, image.width)
          const canvas = new OffscreenCanvas(width, Math.round(image.height * width / image.width))
          const ctx = canvas.getContext('2d')
          ctx.imageSmoothingQuality = 'high'
          ctx.drawImage(image, 0, 0, width, canvas.height)
          const data = await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 })
          return [...new Uint8Array(await data.arrayBuffer())]
        }, { base64: png.toString('base64'), max })
        await writeFile(file, Buffer.from(result))
        console.log(file)
      }
      if (slide) await encode(join(app, id + '-' + theme + '-' + lang + '.webp'), 1200)
      if (process.argv.includes('--devblog')) await encode(join(directory, id + '-' + theme + '.webp'), 2600)
    }
    const scenes = {
      async pulls() {
        await page.goto('/pulls')
        const row = main.locator('[data-pull="acme/workshop#482"]')
        await row.first().waitFor()
        await save('desktop')
        await page.setViewportSize(phone)
        await main.locator('[data-screen-header]').waitFor()
        await save('phone')
        await row.first().click()
        await tab('pulls.files').click()
        await main.locator('[data-pull-file]').first().waitFor()
        await save('files', page, false)
        await page.setViewportSize(wide)
        await page.goto('/pulls/acme/workshop/482')
        await tab('review.title').click()
        await button('review.launch.action').click()
        await button('review.launch.action', dialog).click()
        await main.getByRole('status').getByText(t('review.writing')).waitFor()
        const [guide] = await call('GET', '/api/pull-requests/acme/workshop/482/review-guides')
        const tool = readerTool({ env: stack.env, data: join(stack.data, 'data'), projectId: project.id })
        await tool(guide.writerId, 'publish_review_guide', { steps: [
          { title: fr ? 'Cinq échecs bloquent le compte' : 'Five failures lock the account',
            summary: fr ? 'Le cinquième échec déclenche un blocage de quinze minutes.' : 'The fifth failure starts a fifteen-minute lockout.',
            attention: fr ? 'Un redémarrage remet le compteur à zéro.' : 'Restarting the server resets the counter.',
            excerpts: [{ path: 'src/throttle.ts', start: 3, end: 8 }] },
          { title: fr ? 'Vérifier le blocage avant le mot de passe' : 'Check the lock before the password',
            summary: fr ? 'La connexion consulte le compteur avant de vérifier le mot de passe.' : 'Sign-in checks the counter before verifying the password.',
            excerpts: [{ path: 'src/login.ts', start: 1, end: 3 }] },
        ] })
        await main.locator('.remark-line[data-line="6"]').click()
        await main.getByRole('textbox', { name: t('review.remark.label') }).fill(fr ? 'Peut-on rendre cette durée réglable ?' : 'Can we make this interval configurable?')
        await button('review.remark.add').click()
        await main.getByText(t('pulls.pending.one', { count: 1 })).waitFor()
        await save('guided', main)
        await main.getByRole('button', { name: t('pulls.finish') + ' 1', exact: true }).click()
        await dialog.getByRole('radio').first().waitFor()
        await save('pulls', dialog)
      },
      async memory() {
        await page.setViewportSize({ width: phone.width, height: 666 })
        await page.goto('/settings/sessions')
        const field = page.getByRole('spinbutton', { name: t('sessions.memory.each') })
        await field.waitFor()
        await save('memory', main)
      },
      async resume() {
        await page.goto('/wall')
        await page.locator('[data-activity-cut-sessions] button').click()
        await page.locator('[data-restart-resume-dialog]').waitFor()
        await save('resume', dialog)
      },
      async move() {
        await page.goto('/discussions/' + discussion.id)
        await (await toolbarAction(page, t('discussions.project.create'))).click()
        await dialog.getByLabel(t('projects.create.name'), { exact: true }).fill('Atlas')
        await dialog.getByText('offline.md').first().click()
        await save('move', dialog)
      },
      async voice() {
        await page.goto('/p/' + project.id + '/c/new?agent=grok')
        await button('voice.open', page).click()
        await dialog.getByText(/Edge TTS/).first().waitFor()
        await save('voice', dialog)
      },
      async acp() {
        await page.goto('/settings/other-agents')
        await agentPages(page, t, false).add('add')
        await dialog.getByLabel(t('mcp.name.label'), { exact: true }).fill('goose')
        await dialog.getByLabel(t('mcp.command.label'), { exact: true }).fill('goose')
        await button('mcp.args.add', dialog).click()
        await dialog.getByLabel(t('mcp.args.placeholder'), { exact: true }).first().fill('acp')
        await save('acp', dialog)
      },
    }
    for (const name of selected('SHOT_SCENES', Object.keys(scenes))) {
      await page.setViewportSize(wide)
      try { await scenes[name]() } catch (error) {
        console.error(name, error.message, (await page.locator('body').innerText().catch(() => '')).slice(-800))
        process.exitCode = 1
      }
    }
    await context.close()
  } finally {
    await stack?.stop()
    await github.close()
  }
}

// Publishing the guide changes the Files tab too. Start each theme before the review exists.
for (const lang of selected('SHOT_LANGS', ['en', 'fr'])) {
  for (const theme of selected('SHOT_THEMES', ['light', 'dark'])) await capture(lang, theme)
}
