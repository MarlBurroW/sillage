import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { disabledAgents, startStack, t } from './checks/harness.mjs'

// Real target repo, terminal and dev server. Substitute the wire so this check
// needs no private network, trust store, installed agent or remote account.
const require = createRequire(new URL('../apps/server/package.json', import.meta.url))
const { WebSocket, WebSocketServer } = require('ws')
const { tsImport } = await import(require.resolve('tsx/esm/api'))
const load = name => tsImport('../apps/server/' + name + '.ts', import.meta.url)
const { DEFAULT_CONFIGS, machineActionSchema } = await tsImport(require.resolve('@sillage/protocol'), import.meta.url)
const { createAction } = await load('src/actions/actions')
const { machineFilesPair } = await load('test/machine-files-support')
const { runGit } = await load('src/platform/git-runner')
const { CHANNEL_HEADER } = await load('src/machines/channels')
const { AUTH } = await load('src/machines/transport')
const stack = await startStack({ config: disabledAgents('claude', 'codex', 'opencode', 'grok', 'antigravity', 'copilot') })
const { page } = stack
// Revoking the grant deliberately fails requests. Still catch React and query
// errors, which report to the console without throwing a page error.
page.on('console', message => {
  if (message.type() === 'error' && !message.text().startsWith('Failed to load resource:')) stack.errors.push(message.text())
})
const after = []
const leaked = []
const shots = process.env.MACHINE_SHOTS
const shot = async name => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }) }
const panel = page.locator('[data-remote-files]')
const draft = page.locator('[data-remote-composer] textarea')
const button = (key, values) => panel.getByRole('button', { name: t(key, values), exact: true })
const tool = key => panel.locator('[data-tool="' + key + '"]')
const dialog = page.getByRole('dialog')
const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
const wire = new WebSocketServer({ host: '127.0.0.1', port: 0 })
try {
  if (shots) await mkdir(shots, { recursive: true })
  if (!wire.address()) await once(wire, 'listening')
  const peers = await machineFilesPair({ after: callback => after.push(callback) }, async (_, token, _cert, target) => {
    const headers = { authorization: AUTH + token, [CHANNEL_HEADER]: Buffer.from(JSON.stringify(target)).toString('base64url') }
    const socket = new WebSocket('ws://127.0.0.1:' + wire.address().port, { headers })
    socket.on('error', () => socket.terminate())
    return socket
  })
  const { root, host, client, call } = peers
  wire.on('connection', (socket, req) => host.acceptChannel(socket, req.headers))
  const git = async (...args) => {
    const result = await runGit(root, args, { mode: 'write', timeout: 5000 })
    assert.equal(result.code, 0)
    return result.stdout.trim()
  }
  await git('init', '-b', 'main')
  await git('config', 'user.name', 'Test')
  await git('config', 'user.email', 'test@example.invalid')
  await git('config', 'commit.gpgsign', 'false')
  await git('config', 'core.hooksPath', '.git/no-hooks')
  await writeFile(join(root, 'test.txt'), 'before\n')
  await git('add', 'test.txt')
  await git('commit', '-m', 'Initial')
  await writeFile(join(root, 'test.txt'), 'after\n')
  await writeFile(join(root, 'ignored.txt'), 'leave alone')
  const approved = createAction(peers.db, peers.runtime.events, 'project', {
    label: 'Vérifier le projet', kind: 'task', command: 'echo Resultat-distant-388 && exit 7',
  }, null)
  const proposed = createAction(peers.db, peers.runtime.events, 'project', {
    label: 'Nouvelle proposition', kind: 'task', command: 'echo proposed',
  }, 'session')
  const access = ['git', 'terminal', 'preview', 'actions']
  const active = await peers.connect(true, false, access)
  const reader = await peers.connect(false, false, ['git'])
  const links = client.list('two', null).links.filter(link => [active, reader].includes(link.id))
  const open = async key => {
    await page.goto('/machines/' + key + '/p/project/c/session')
    // Opening another project can restore a docked panel before its lazy body loads.
    const toggle = page.locator('[data-remote-thread] [data-panel-toggle]:not([aria-pressed=true])')
    await toggle.or(panel).first().waitFor()
    if (await toggle.isVisible()) await toggle.click()
    await panel.getByText('test.txt', { exact: true }).first().waitFor()
  }
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (/^\/api\/actions\//.test(path)) leaked.push(path)
    if (/^\/api\/(git|terminals|previews|projects\/project|conversations\/session)\b/.test(path)) leaked.push(path)
  })
  await page.route('**/api/machines', route => route.fulfill({ json: { origin: null, lan: null, links, grants: [] } }))
  // A poll can already be in flight when the host drops the grant. Mirror
  // the peer transport's 401 -> 409 translation, including for that response.
  let revoked = false
  const respond = async (route, read) => {
    try {
      return await route.fulfill({ json: await read() })
    } catch (error) {
      if (!revoked || error.code !== 'unauthorized') throw error
      return route.fulfill({ status: 409, json: { error: { code: 'machine_denied', message: 'Denied' } } })
    }
  }
  for (const id of [active, reader]) {
    await page.route('**/api/machines/links/' + id, async route => {
      const body = machineActionSchema.parse(route.request().postDataJSON())
      if (body.action === 'settings') return route.fulfill({ json: {
        config: DEFAULT_CONFIGS.claude, applied: null, revision: (await peers.timeline()).revision, projectId: 'project', sessionId: 'session',
        catalog: null, accounts: [], catalogAccount: null, sandbox: null, servers: [], libraryAvailable: true, sillageAvailable: true,
      } })
      if (body.action === 'timeline' && body.wait) {
        await delay(120)
        body.wait = false
      }
      return respond(route, () => call(body, id))
    })
  }
  await page.route('**/api/machines/links/' + active + '/preview', async route => {
    const { projectId, sessionId, identity, path } = route.request().postDataJSON()
    await respond(route, () => client.openPreview('two', active, projectId, sessionId, identity, false, new URL(page.url()).origin, path))
  })
  const screens = []
  await page.routeWebSocket('**/api/machines/links/' + active + '/terminal?*', async route => {
    const id = new URL(route.url()).searchParams.get('terminalId')
    const socket = await client.connectChannel('two', active, { kind: 'terminal', id })
    const pending = []
    let received = false
    route.onMessage(data => socket.readyState === WebSocket.OPEN ? socket.send(data) : pending.push(data))
    route.onClose(() => socket.terminate())
    socket.on('open', () => pending.forEach(message => socket.send(message)))
    socket.on('message', data => {
      // An initial resize can add a second snapshot on the same connection.
      if (!received && JSON.parse(data.toString()).t === 'ready') { received = true; screens.push(id) }
      route.send(data.toString())
    })
    socket.on('close', () => { void route.close() })
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(reader)
  const stage = button('machines.workspace.gitPrepare', { path: 'test.txt' })
  assert.equal(await stage.count(), 0)
  assert.equal(await tool('terminals').count(), 0)
  assert.equal(await tool('actions').count(), 0)
  assert.equal(await page.locator('[data-conversation-toolbar]').getByRole('button', { name: t('actions.launcher.label') }).count(), 0)
  await open(active)
  assert.equal(await tool('files').count(), 0)
  assert.equal(await page.locator('[data-remote-upload]').count(), 0)
  const launcher = page.locator('[data-conversation-toolbar]').getByRole('button', { name: new RegExp(t('actions.launcher.label')) })
  await launcher.first().click()
  await page.getByText(approved.label, { exact: true }).click()
  const notice = page.locator('[data-toast]').filter({ hasText: t('actions.notice.failed', { code: 7 }) })
  await notice.waitFor()
  assert.match(await notice.innerText(), /Vérifier le projet/)
  await notice.getByRole('button', { name: t('actions.notice.output') }).click()
  await panel.locator('[data-action-output]').filter({ hasText: 'Resultat-distant-388' }).waitFor()
  await shot('linked-action-output')
  await button('common.back').click()
  await panel.getByText(proposed.label, { exact: true }).click()
  await panel.getByText('echo proposed', { exact: true }).waitFor()
  assert.equal(await panel.locator('button').filter({ hasText: t('actions.run') }).count(), 0)
  assert.equal(peers.terminals.latestForAction('project', proposed.id), null)
  await button('common.back').click()
  await shot('linked-actions')
  await tool('git').click()
  await panel.getByText('test.txt', { exact: true }).click()
  await panel.locator('.diff-hunk td button[aria-pressed]').first().click()
  await button('citations.cite').click()
  assert.match(await draft.inputValue(), /test\.txt[\s\S]+diff/)
  await draft.fill('')
  await button('common.back').click()
  await stage.click()
  await button('machines.workspace.gitUnstage', { path: 'test.txt' }).click()
  await stage.click()
  await button('git.commit.files.one', { count: 1 }).click()
  const message = dialog.getByRole('textbox')
  const ask = page.getByRole('alertdialog', { name: t('sheet.discard.title') })
  await message.fill('Discard this')
  await page.keyboard.press('Escape')
  await ask.getByRole('button', { name: t('sheet.discard.keep') }).click()
  assert.equal(await message.inputValue(), 'Discard this')
  await page.keyboard.press('Escape')
  await ask.getByRole('button', { name: t('sheet.discard.confirm') }).click()
  await dialog.waitFor({ state: 'hidden' })
  await button('git.commit.files.one', { count: 1 }).click()
  assert.equal(await message.inputValue(), '')
  await message.fill('Review from another machine')
  await shot('git-confirm')
  await dialog.getByRole('button', { name: t('git.commit.submit'), exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await git('show', '--format=', '--name-only', 'HEAD'), 'test.txt')
  await panel.getByRole('radio', { name: t('panel.tab.history'), exact: true }).click()
  await panel.getByText('Review from another machine', { exact: true }).click()
  await panel.locator('.diff-hunk').first().waitFor()
  await fits()
  await tool('preview').click()
  await button('notifications.terminal.open').click()
  const keys = panel.locator('.xterm-helper-textarea')
  const screen = async previous => {
    await keys.waitFor({ state: 'attached' })
    for (let n = 0; n < 200 && screens.length <= previous; n++) await delay(50)
    assert.ok(screens.length > previous)
    return screens.at(-1)
  }
  await button('terminal.new').click()
  const firstShell = await screen(0)
  const firstCount = screens.length
  await button('terminal.new').click()
  assert.notEqual(await screen(firstCount), firstShell)
  const secondCount = screens.length
  await panel.getByRole('combobox').click()
  await page.getByRole('option', { name: /shell 1/ }).click()
  assert.equal(await screen(secondCount), firstShell)
  await writeFile(join(root, 'serve.cjs'), [
    "const server = require('node:http').createServer((req, res) => {",
    "  res.setHeader('content-type', 'text/html')",
    "  res.end('<!doctype html><head></head><body><h1>Studio 388</h1></body>')",
    "})",
    "server.listen(0, '127.0.0.1', () => require('node:fs').writeFileSync('ready', String(server.address().port)))",
  ].join('\n'))
  await keys.focus()
  await page.keyboard.type('"' + process.execPath + '" serve.cjs')
  await page.keyboard.press('Enter')
  let port
  for (let n = 0; n < 200 && !port; n++) {
    await delay(50)
    port = Number(await readFile(join(root, 'ready'), 'utf8').catch(() => 0))
  }
  assert.ok(port)
  await tool('preview').click()
  const frame = panel.frameLocator('iframe[data-preview-frame]')
  await frame.getByText('Studio 388').waitFor()
  await draft.fill('Review')
  await frame.locator('h1').evaluate(() => window.parent.postMessage({ type: 'sillage-picked', html: 'spoof' }, '*'))
  await button('preview.pick').click()
  await frame.locator('h1').click()
  await page.waitForFunction(() => document.querySelector('[data-remote-composer] textarea').value.includes('Studio 388'))
  assert.match(await draft.inputValue(), /^Review[\s\S]+<h1>Studio 388<\/h1>/)
  await shot('linked-preview')
  const previous = screens.length
  await page.setViewportSize({ width: 375, height: 812 })
  await button('panel.tab.actions').click()
  await panel.getByText(approved.label, { exact: true }).click()
  await panel.locator('[data-action-output]').filter({ hasText: 'Resultat-distant-388' }).waitFor()
  await fits()
  await shot('linked-actions-phone')
  await button('common.back').click()
  await panel.getByText(proposed.label, { exact: true }).waitFor()
  peers.terminals.close(peers.terminals.latestForAction('project', approved.id).id)
  await button('panel.tab.terminals').click()
  assert.equal(await screen(previous), firstShell)
  await shot('linked-shell-phone')
  await fits()
  await button('panel.tab.git').click()
  // The Git view keeps the exact commit diff when returning from another tab.
  await panel.locator('.diff-hunk').first().waitFor()
  await button('common.back').click()
  await panel.getByRole('radio', { name: t('panel.tab.history') }).waitFor()
  await fits()
  await button('panel.tab.preview').click()
  await frame.getByText('Studio 388').waitFor()
  await fits()
  const grant = host.list('one', null).grants.find(row => row.access.includes('terminal'))
  revoked = true
  host.remove('one', 'grants', grant.id)
  await page.getByText(t('error.machine_denied')).first().waitFor()
  await panel.waitFor({ state: 'hidden' })
  assert.equal(peers.terminals.list('project').length, 0)
  assert.deepEqual(leaked, [])
  assert.deepEqual(stack.errors, [])
  console.log('machine-workspace: OK')
} catch (error) {
  console.error(stack.errors, (await page.locator('body').innerText()).slice(-900))
  await shot('workspace-failure')
  throw error
} finally {
  await stack.stop()
  for (const socket of wire.clients) socket.terminate()
  wire.close()
  for (const finish of after.reverse()) await finish()
}
