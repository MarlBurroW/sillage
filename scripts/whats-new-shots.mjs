#!/usr/bin/env node
// Run after a web build. --devblog also saves full-resolution, localized copies.
// The LAN scene needs the two test addresses in an isolated network namespace.
// Other scenes work independently with SHOT_SCENES=oauth,goal.
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { networkInterfaces } from 'node:os'
import { defaultConfigFor } from '../packages/protocol/dist/index.js'
import { toolbarAction } from './checks/toolbar.mjs'
import { disabledAgents, startStack, translator } from './checks/harness.mjs'

const root = join(import.meta.dirname, '..')
const wide = { width: 1280, height: 800 }
const app = join(root, 'apps/web/public/whats-new/0.65.0')
const blog = join(root, 'site/screenshots/devblog-065')
const selected = (key, fallback) => process.env[key]?.split(',') ?? fallback
const address = '192.168.201.1'
const scenes = selected('SHOT_SCENES', ['machines', 'oauth', 'goal'])
const remote = scenes.includes('machines')

if (remote) {
  // Never start discovery on a real network for a screenshot.
  const ipv4 = Object.values(networkInterfaces()).flat().filter(a => a.family === 'IPv4' && !a.internal)
  assert.equal(process.env.TEST_MACHINE_LAN, 'isolated')
  assert.deepEqual(ipv4.map(a => a.address).sort(), [address, '192.168.201.2'])
}

function story(fr) {
  return fr ? {
    project: 'Traversées', laptop: 'Portable', local: 'Horaires',
    title: 'Départs de minuit',
    prompt: 'Le départ du dimanche à 00 h 15 apparaît le samedi dans le CSV. Tu peux vérifier pourquoi ?',
    answer: 'Le fichier reprend la date UTC. À Brest, en janvier, **dimanche à 00 h 15** correspond à **samedi à 23 h 15 UTC**.',
    header: 'Fuseau horaire', question: 'Quelle heure exporter ?',
    port: 'Heure du port de départ', portNote: 'Le fichier reprend les horaires du quai.',
    utc: 'Heure UTC', utcNote: 'Chaque trajet utilise la même référence.',
    objective: 'Exporte les départs à l’heure du port. Ajoute un test pour la traversée de 00 h 15 et vérifie que la date affichée est celle du dimanche.',
    more: ['Heure d’arrivée', 'Version imprimable'],
  } : {
    project: 'Crossings', laptop: 'Laptop', local: 'Timetables',
    title: 'Midnight sailings',
    prompt: 'The Sunday 00:15 sailing shows up on Saturday in the CSV. Can you find out why?',
    answer: 'The file uses the UTC date. In Brest in January, **Sunday at 00:15** is **Saturday at 23:15 UTC**.',
    header: 'Time zone', question: 'Which time should I export?',
    port: 'Departure port time', portNote: 'Match the timetable on the pier.',
    utc: 'UTC', utcNote: 'Use the same reference for every journey.',
    objective: 'Export departures in port time. Add a test for the 00:15 sailing and check that its date falls on Sunday.',
    more: ['Arrival times', 'Print layout'],
  }
}

// Feed a scripted turn through the runner's existing Codex fixture. The app
// still opens the thread, records the answer and handles the question or goal.
function fixture(folder, text, ask) {
  const threadId = 'root'
  const turnId = '$TURN'
  const item = { type: 'agentMessage', id: 'time', text: text.answer, phase: ask ? 'commentary' : 'final_answer',
    memoryCitation: null, moderation: null, delivery: null, questions: null }
  const done = { method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'completed', items: [], error: null } } }
  const scenario = { notifications: [{ method: 'item/completed', params: { threadId, turnId, item } }] }
  if (ask) {
    scenario.requests = [{ id: 8, method: 'item/tool/requestUserInput', params: {
      threadId, turnId, itemId: 'clock', isBlocking: true, questions: [{
        id: 'format', header: text.header, question: text.question, isOther: false, isSecret: false,
        options: [{ label: text.port, description: text.portNote }, { label: text.utc, description: text.utcNote }],
      }],
    } }]
    scenario.answered = [done]
  } else scenario.notifications.push(done)
  const bin = join(folder, 'codex')
  const script = join(root, 'apps/server/test/fixtures/codex-app-server.mjs')
  writeFileSync(bin, `#!${process.execPath}
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
if (process.argv.includes('--version')) { console.log('codex-cli 0.180.0'); process.exit(0) }
if (process.argv.includes('login')) { console.error('Logged in using ChatGPT'); process.exit(0) }
if (!process.argv.includes('app-server')) process.exit(1)
const peer = spawn(process.execPath, [${JSON.stringify(script)}], { cwd: __dirname, stdio: ['pipe', 'inherit', 'inherit'] })
const lines = createInterface({ input: process.stdin })
lines.on('line', line => {
  const call = JSON.parse(line)
  if (call.method === 'model/list') {
    const model = { id: 'm', model: 'gpt-6.2-sol', displayName: 'GPT-6.2 Sol', description: '', isDefault: true,
      supportedReasoningEfforts: ['low', 'medium', 'high'].map(reasoningEffort => ({ reasoningEffort, description: '' })),
      defaultReasoningEffort: 'medium' }
    console.log(JSON.stringify({ id: call.id, result: { data: [model], nextCursor: null } }))
    return
  }
  if (call.method === 'collaborationMode/list') {
    console.log(JSON.stringify({ id: call.id, result: { data: [] } }))
    return
  }
  if (call.method === 'turn/start') call.params.input = [{ type: 'text', text: ${JSON.stringify('fixture:' + JSON.stringify(scenario))} }]
  peer.stdin.write(JSON.stringify(call) + '\\n')
})
lines.on('close', () => peer.stdin.end())
`, { mode: 0o700 })
  return disabledAgents('claude', 'opencode', 'grok', 'antigravity', 'copilot') + '[agents.codex]\nbinary = ' + JSON.stringify(bin) + '\n'
}

async function instance(lang, theme, text, host) {
  const env = {}
  const stack = await startStack({
    locale: lang, web: 'dist', profile: host ? 'desktop' : 'server', viewport: wide, env,
    config: dir => {
      env.HOME = dir
      env.CODEX_HOME = join(dir, '.codex')
      mkdirSync(env.CODEX_HOME)
      return fixture(dir, text, host)
    },
  })
  try {
    const call = async (method, path, data) => {
      const response = await stack.context.request.fetch(path, { method, data })
      if (!response.ok()) throw new Error(method + ' ' + path + ' ' + response.status() + ' ' + (await response.text()).slice(0, 250))
      return response.status() === 204 ? null : response.json()
    }
    const settings = await call('GET', '/api/me/settings')
    await call('PATCH', '/api/me/settings', {
      interfaceLanguage: lang, onboarding: { ...settings.onboarding, completedAt: Date.now(), pending: false },
      appearance: { ...(settings.appearance ?? { syntax: null, values: {} }), theme },
      whatsNew: { showAfterUpdate: false, lastSeenVersion: '0.65.0' },
      features: { ...settings.features, threadGoals: true },
    })
    const workspacePath = join(stack.data, 'timetable')
    await mkdir(workspacePath)
    const project = await call('POST', '/api/projects', { name: host ? text.project : text.local, workspacePath, visibility: 'private' })
    const start = title => call('POST', '/api/projects/' + project.id + '/conversations', { agent: 'codex', config: defaultConfigFor('codex'), title })
    if (host) for (const title of text.more) await start(title)
    const session = await start(text.title)
    const context = await stack.newContext({ locale: lang, deviceScaleFactor: 2, colorScheme: theme, reducedMotion: 'reduce' })
    const page = await context.newPage()
    page.setDefaultTimeout(18000)
    page.on('pageerror', error => stack.errors.push(error.message))
    const say = () => call('POST', '/api/conversations/' + session.id + '/messages', { clientMessageId: randomUUID(), text: text.prompt })
    return { ...stack, page, call, project, session, say }
  } catch (error) {
    await stack.stop()
    throw error
  }
}

async function save(page, lang, theme, id, scope = page, slide = true) {
  const directory = lang === 'fr' ? join(blog, lang) : blog
  if (process.argv.includes('--devblog')) await mkdir(directory, { recursive: true })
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

async function choose(page, control, label) {
  if (await control.innerText() === label) return
  await control.click()
  await page.getByRole('option', { name: label, exact: true }).click()
  await page.locator('[role=listbox]').waitFor({ state: 'detached' })
}

async function selectProject(page, t, project) {
  await page.getByRole('button', { name: t('apiTokens.projects.label') }).click()
  await page.getByRole('checkbox', { name: project.name, exact: true }).click()
  await page.keyboard.press('Escape')
}

async function consent(client, lang, theme, t) {
  const { base, call, page, project } = client
  await call('PATCH', '/api/settings', { publicUrl: base })
  const resource = base + '/api/v1/mcp'
  const redirect = 'https://planning.example/oauth/callback'
  const challenge = await fetch(resource)
  assert.equal(challenge.status, 401)
  const metadata = challenge.headers.get('www-authenticate').match(/resource_metadata="([^"]+)"/)[1]
  const server = await (await fetch(metadata)).json()
  const endpoints = await (await fetch(server.authorization_servers[0] + '/.well-known/oauth-authorization-server')).json()
  const registration = await fetch(endpoints.registration_endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'Timetable', redirect_uris: [redirect], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] }),
  })
  assert.equal(registration.status, 201)
  const { client_id } = await registration.json()
  const query = new URLSearchParams({
    client_id, redirect_uri: redirect, resource, response_type: 'code', scope: server.scopes_supported[0],
    code_challenge_method: 'S256', code_challenge: createHash('sha256').update(randomBytes(32).toString('base64url')).digest('base64url'), state: 'demo',
  })
  await page.setViewportSize({ width: 720, height: 900 })
  await page.goto(endpoints.authorization_endpoint + '?' + query)
  await page.getByText('https://planning.example', { exact: true }).waitFor()
  await selectProject(page, t, project)
  await choose(page, page.getByRole('combobox', { name: t('mcpConsent.preset') }), t('mcpConsent.developer'))
  const clis = page.getByRole('group', { name: t('mcpConsent.agents') })
  await clis.getByRole('checkbox', { name: 'Codex' }).click()
  await clis.getByRole('checkbox', { name: 'Claude Code' }).click()
  assert.equal(await page.getByRole('checkbox', { name: t('apiTokens.scopeLabel.autonomous'), exact: true }).isChecked(), false)
  assert.equal(await page.getByRole('button', { name: t('mcpConsent.allow'), exact: true }).isEnabled(), true)
  await page.mouse.click(10, 10)
  const main = page.getByRole('main').locator(':scope > div')
  const box = await main.boundingBox()
  await save(page, lang, theme, 'oauth', { screenshot: options => page.screenshot({ ...options,
    clip: { x: box.x - 24, y: box.y - 24, width: box.width + 48, height: box.height + 48 },
  }) })
  await page.setViewportSize(wide)
}

async function goal(client, lang, theme, t, text) {
  const { page, project, session } = client
  await client.say()
  await page.goto('/p/' + project.id + '/c/' + session.id)
  await page.getByText(text.answer.split('**')[1], { exact: true }).first().waitFor()
  await (await toolbarAction(page, t('goal.title'))).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(t('goal.objective'), { exact: true }).fill(text.objective)
  await dialog.getByRole('textbox', { name: t('goal.budget') }).fill('50000')
  await dialog.getByRole('heading').first().click()
  await save(page, lang, theme, 'goal', dialog)
  await dialog.getByRole('button', { name: t('goal.create'), exact: true }).click()
  await dialog.getByRole('button', { name: t('goal.start'), exact: true }).waitFor()
  await save(page, lang, theme, 'goal-ready', dialog, false)
}

async function link(client, host, lang, theme, t, text) {
  const { page, project, session } = host
  await host.call('POST', '/api/machines/lan', { address })
  const pair = await client.call('POST', '/api/machines/pair', { address })
  await page.setViewportSize({ ...wide, height: 1220 })
  await page.goto('/settings/machines')
  await page.getByRole('tab', { name: t('machines.grants') }).click()
  await page.getByRole('button', { name: t('machines.verify') }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText(pair.verification).waitFor()
  await dialog.getByRole('checkbox', { name: t('machines.match') }).click()
  await dialog.getByLabel(t('machines.label')).fill(text.laptop)
  await choose(page, dialog.getByRole('combobox', { name: t('apiTokens.projects.access') }), t('apiTokens.projects.selected'))
  await selectProject(page, t, project)
  await dialog.getByRole('checkbox', { name: t('machines.write') }).click()
  await save(page, lang, theme, 'pairing', dialog, false)
  await dialog.getByRole('button', { name: t('machines.approve') }).click()
  await dialog.waitFor({ state: 'hidden' })
  const { id } = await client.call('POST', '/api/machines/pair/' + pair.id, {})
  await host.say()
  await client.page.goto('/machines/' + id + '/p/' + project.id + '/c/' + session.id)
  await client.page.getByText(text.question).first().waitFor()
  await client.page.getByText('GPT-6.2 Sol', { exact: true }).first().waitFor()
  await save(client.page, lang, theme, 'machines')
  await client.page.setViewportSize({ width: 390, height: 844 })
  await client.page.getByText(text.question).first().waitFor()
  await save(client.page, lang, theme, 'machines-phone', client.page, false)
}

await mkdir(app, { recursive: true })
for (const lang of selected('SHOT_LANGS', ['en', 'fr'])) {
  for (const theme of selected('SHOT_THEMES', ['light', 'dark'])) {
    const t = translator(lang)
    const text = story(lang === 'fr')
    const client = await instance(lang, theme, text, false)
    let host
    try {
      if (scenes.includes('oauth')) await consent(client, lang, theme, t)
      if (scenes.includes('goal')) await goal(client, lang, theme, t, text)
      if (remote) {
        host = await instance(lang, theme, text, true)
        await link(client, host, lang, theme, t, text)
      }
      assert.deepEqual(client.errors, [])
      if (host) assert.deepEqual(host.errors, [])
    } catch (error) {
      for (const stack of [client, host].filter(Boolean)) console.log((await stack.page.locator('body').innerText()).slice(-900), stack.errors)
      throw error
    } finally {
      await Promise.all([client.stop(), host?.stop()])
    }
  }
}
