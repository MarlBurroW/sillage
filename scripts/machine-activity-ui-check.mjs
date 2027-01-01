import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { disabledAgents, startStack, t } from './checks/harness.mjs'

// Two instances deliberately share their project, conversation and CLI request IDs.
// The transport is controlled so we can drop a signal or let the user answer elsewhere.
const require = createRequire(new URL('../apps/server/package.json', import.meta.url))
const { tsImport } = await import(require.resolve('tsx/esm/api'))
const { DEFAULT_CONFIGS, machineActionSchema, machineReplies } = await tsImport(require.resolve('@sillage/protocol'), import.meta.url)
// Bundle once to avoid fetching Vite's entire module graph on every navigation.
const stack = await startStack({ web: 'build', config: disabledAgents('claude', 'codex', 'opencode', 'grok', 'antigravity', 'copilot') })
const { page } = stack
const shots = process.env.MACHINE_SHOTS
const revision = 'a'.repeat(64)
const projectId = 'identical-project'
const id = 'identical-session'
const ts = Date.now() - 15000
const peers = []
const leaked = []
const controls = []
const marks = []
const searches = []
const edits = []
const grant = { id: '7efee591-8534-4f26-b4d5-ea1f33e070cf', label: 'MacBook', accessVersion: 0,
  access: [], files: false, project: null, projectIds: null, writable: true, expiresAt: null, local: true }
const errors = []
const sockets = new Map()
// The host keeps quiet links alive. Without heartbeats a long interaction causes
// an unrelated 12-second disconnect even while this test's peer is online.
const heartbeat = setInterval(() => {
  for (const peer of peers) if (!peer.offline && !peer.denied) sockets.get(peer.link.id)?.send('alive')
}, 4000).unref()
const machine = (key, name, title, writable = true) => {
  const link = { id: key, name, writable, pins: [], origin: 'https://' + key + '.example.ts.net', project: null }
  const session = { id, projectId, title, agent: 'codex', status: 'running', updatedAt: ts, createdAt: ts, statusChangedAt: ts,
    background: false, ...(writable ? { marks: { unreadAt: 0, favorite: false },
      metrics: { turnCount: 3, model: 'gpt-5.5', costUsd: 1.24, tokens: 13865, context: { usedTokens: 12500, maxTokens: 100000 } } } : {}) }
  const root = '/machines/' + key + '/p/' + projectId
  const path = root + '/c/' + id
  const peer = { link, session, root, path, key: 'remote:' + path, cursor: 15, offline: false, denied: false, request: null,
    legacy: false, feeds: 0, calls: [], watchers: 0 }
  peers.push(peer)
  return peer
}
const studio = machine('74223074-d121-47f3-8dd1-dbc4b2ccc223', 'Mac du studio', 'Livraison du client macOS')
const server = machine('f9441bc4-32f3-4013-b403-11fc98534ce1', 'marldev', 'Vérifier la mise en ligne')
const view = machine('75e42520-12d7-468f-b7e8-8906176f4494', 'Atelier', 'Vérifier les traductions', false)
const legacy = machine('272c0b9e-6747-44b7-8440-f8ed4526b935', 'Ancienne instance', 'Version précédente')
legacy.legacy = true
server.link.access = ['organize']
server.session.topic = null
const filing = [{ id: 'studio', name: 'Livraisons', color: '#aa6159' }]
const tile = peer => page.locator('article.wall-tile[data-conversation-id="' + peer.key + '"]')
const notice = peer => page.locator('[data-toaster] [data-toast]').filter({ hasText: peer.link.name })
const entry = peer => page.locator('[data-sidebar-session="' + peer.key + '"]').first()
const thread = page.locator('[data-remote-thread]')
const button = (where, key) => where.getByRole('button', { name: t(key), exact: true })
const notify = peer => sockets.get(peer.link.id)?.send('sync')
const status = (peer, next, request = null) => {
  peer.cursor++
  peer.request = request
  const marks = peer.session.marks
  if (marks && (next === 'awaiting_input' || next === 'idle')) marks.unreadAt = peer.cursor
  Object.assign(peer.session, { status: next, updatedAt: Date.now(), statusChangedAt: Date.now() })
  notify(peer)
}
const ask = (peer, kind = 'permission') => status(peer, 'awaiting_input', {
  id: 'check', position: peer.cursor + 1, status: 'pending', ...(kind === 'permission' ? {
    kind, toolName: 'Bash', input: { command: 'pnpm test' }, suggestions: [], title: null, reason: null, description: null,
  } : {
    kind, blocking: true, answers: {}, questions: [
      { id: 'target', header: 'Rapport', question: 'Dans quel format veux-tu le rapport ?', multiSelect: false,
        allowOther: true, secret: false, options: ['Markdown', 'Texte'].map(label => ({ label, description: '', preview: null })) },
    ],
  }),
})
async function served(peer, route) {
  const body = machineActionSchema.parse(route.request().postDataJSON())
  const { link, session, cursor, request } = peer
  const ok = data => route.fulfill({ json: machineReplies[body.action].parse(data) })
  peer.calls.push(body.action)
  if (peer.offline || peer.denied) return route.fulfill({ status: 409,
    json: { error: { code: peer.denied ? 'machine_denied' : 'machine_offline', message: 'Unavailable' } } })
  session.organize = link.access?.includes('organize') ? { archiveSeq: session.status === 'idle' ? cursor : null } : undefined
  if (body.action === 'list') return ok({ version: 1, composer: 1, draft: 1, timeline: 1, follow: peer.legacy ? undefined : 1, directory: peer.legacy ? undefined : 1,
    accessVersion: link.accessVersion, access: link.access, writable: link.writable, more: false, personal: true, agents: ['codex'], projects: [{ id: projectId, name: 'Sillage', color: null }],
    sessions: body.catalog || !!body.archived !== !!peer.archived ? [] : [session] })
  assert.ok(!peer.legacy)
  if (body.action === 'follow') {
    peer.feeds++
    const followed = body.directory || session.status !== 'idle' || session.marks?.unreadAt || session.marks?.favorite
    return ok({ rows: followed && !peer.archived ? [session] : [], next: null })
  }
  if (body.action === 'topics') {
    assert.equal(peer.link.id, server.link.id)
    assert.equal(body.projectId, projectId)
    assert.equal(body.request.kind, 'list')
    return ok({ projectId, result: { kind: 'list', topics: filing } })
  }
  if (body.action === 'find') {
    searches.push([link.name, body.query])
    return ok({ matches: [{ conversationId: id, projectId, seq: 3, role: 'assistant',
      excerpt: peer === server ? 'Je vérifie le serveur de production.' : 'Je lance les vérifications.' }] })
  }
  if (body.action === 'draft') return ok({ projectId, worktrees: [], topics: [],
    agents: [{ agent: 'codex', installed: true, version: null, lastUsed: ts }] })
  if (body.action === 'usage') return ok({ projectId, agent: 'codex', account: body.account, usage: null })
  if (body.action !== 'settings' || body.id) assert.equal(body.id, id)
  assert.equal(body.projectId, projectId)
  if (body.action === 'timeline') {
    const active = session.status !== 'idle'
    if (body.wait) await delay(80)
    const message = (role, text, seq) => ({ kind: 'message', position: seq, seq, ts, id: role, role, parentToolCallId: null,
      blocks: [{ type: 'text', text }], streamingText: '', streamingThinking: '' })
    return ok({ session, writable: link.writable, revision: link.writable ? revision : undefined, pending: false, page: {
      cursor, delta: false, queued: [], hostOnly: false, turnRunning: active, turnStartedAt: active ? ts : null,
      turn: 1, canSteer: false, compacting: false, thinkingTokens: null, context: null, before: null, removed: [],
      items: [message('user', session.title, 1), message('assistant', peer === server ? 'Je vérifie le serveur de production.' : 'Je lance les vérifications.', 3),
        ...(link.writable && request ? [request] : [])],
    } })
  }
  assert.ok(link.writable)
  if (body.action === 'organize') {
    assert.equal(peer, server)
    const { change } = body
    if (change.kind === 'topic' || change.kind === 'newTopic') {
      assert.equal(change.previous, session.topic?.id ?? null)
      if (change.kind === 'newTopic') {
        session.topic = { id: 'tested', name: change.name, color: '#429653' }
        filing.unshift(session.topic)
      } else session.topic = filing.find(topic => topic.id === change.topicId) ?? null
    } else if (change.kind === 'rename') {
      assert.equal(change.previous, session.title)
      session.title = change.title
    } else {
      if (change.kind === 'archive') assert.equal(change.last, cursor)
      peer.archived = change.kind === 'archive'
    }
    edits.push(change.kind)
    notify(peer)
    return ok({ id, projectId, outcome: 'ok' })
  }
  if (body.action === 'settings') return ok({ config: DEFAULT_CONFIGS.codex, applied: null, revision,
    projectId, sessionId: body.id ?? null, catalog: { models: [], modes: [], outputStyles: [], account: null, fastMode: null, agents: [], fetchedAt: 1 },
    accounts: [], catalogAccount: null, sandbox: null, servers: [], libraryAvailable: true, sillageAvailable: true })
  if (body.action === 'mark') {
    marks.push([link.name, body.change])
    if (body.change.read >= session.marks.unreadAt) session.marks.unreadAt = 0
    if ('favorite' in body.change) session.marks.favorite = body.change.favorite
    notify(peer)
    return ok({ id, projectId })
  }
  assert.equal(body.action, 'control')
  assert.equal(body.command.requestId, request.id)
  assert.equal(body.command.position, request.position)
  assert.equal(body.command.kind, request.kind)
  controls.push([link.name, body.command])
  status(peer, 'running')
  return ok({ id, outcome: 'ok' })
}
async function shot(name) {
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations === 1).map(a => a.finished.catch(() => {})))
  })
  if (shots) await page.screenshot({ path: join(shots, name + '.png') })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
}
async function until(test, what) {
  for (let i = 0; i < 120; i++) {
    if (test()) return
    await delay(50)
  }
  throw new Error(what)
}

page.setDefaultTimeout(12000)
try {
  if (shots) await mkdir(shots, { recursive: true })
  page.on('request', request => {
    const pathname = new URL(request.url()).pathname
    if (pathname.startsWith('/api/') && !pathname.startsWith('/api/machines') &&
        [id, projectId, 'remote:'].some(key => decodeURIComponent(pathname).includes(key))) leaked.push(pathname)
  })
  await page.route('**/api/machines', route => route.fulfill({ json: {
    origin: null, lan: null, links: peers.map(peer => peer.link), grants: [grant],
  } }))
  const selected = []
  await page.route('**/api/machines/grants/' + grant.id + '/access', route => {
    const body = route.request().postDataJSON()
    assert.deepEqual(body, { accessVersion: 0, writable: true, files: false, access: ['organize', 'actions'], projectIds: selected.map(p => p.id) })
    Object.assign(grant, body, { accessVersion: 1 })
    return route.fulfill({ status: 204 })
  })
  for (const peer of peers) {
    await page.route('**/api/machines/links/' + peer.link.id, async route => {
      try { await served(peer, route) } catch (error) {
        errors.push(String(error))
        console.error(error)
        await route.abort().catch(() => {})
      }
    })
    await page.routeWebSocket('**/api/machines/links/' + peer.link.id + '/watch', ws => {
      sockets.set(peer.link.id, ws)
      peer.watchers++
      ws.onClose(() => { if (sockets.get(peer.link.id) === ws) sockets.delete(peer.link.id) })
      ws.send('sync')
    })
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/wall')
  for (const peer of [studio, server, view]) {
    await tile(peer).locator('[data-remote-host]').waitFor()
    assert.equal(await tile(peer).locator('[data-remote-host]').innerText(), peer.link.name)
    await entry(peer).waitFor()
    assert.equal(peer.watchers, 1)
  }
  await tile(server).locator('[data-wall-tile-info]').getByText('gpt-5.5').waitFor()
  assert.equal(await tile(view).locator('[data-wall-tile-info]').innerText(), '')
  assert.equal(legacy.watchers, 0)
  assert.deepEqual([...new Set(legacy.calls)], ['list'])
  const warning = button(page, 'machines.incomplete')
  await warning.click()
  await page.getByText(t('machines.upgradeForActivity')).waitFor()
  await page.keyboard.press('Escape')
  await tile(server).getByText('Je vérifie le serveur de production.').waitFor()
  assert.equal(await notice(server).count(), 0)
  ask(server)
  await tile(server).getByText('pnpm test', { exact: false }).first().waitFor()
  // A banner repeating a request on the wall would hide the next card's machine.
  await notice(server).waitFor({ state: 'hidden', timeout: 2500 })
  assert.deepEqual(marks, [], 'glances never clear a read marker')
  await shot('wall-1440')
  await tile(server).getByRole('link', { name: t('machines.projectOn', { name: server.session.title, machine: server.link.name }), exact: true }).press('Enter')
  await button(thread, 'permission.allow').waitFor()
  await notice(server).waitFor({ state: 'hidden' })
  await until(() => marks.length === 1, 'a visible window reports its read cursor')
  assert.deepEqual(marks[0], ['marldev', { read: server.cursor }])
  await page.waitForFunction(() => ['.wall-session', '.wall-session-frame', '.wall-session-content'].every(name => {
    const { transform, willChange, contain } = getComputedStyle(document.querySelector(name))
    return transform === 'none' && willChange === 'auto' && contain === 'none'
  }))
  await shot('window-1440')
  // An open thread covers its neighbours. Their requests must still be announced.
  ask(studio, 'question')
  await notice(studio).waitFor()
  await shot('notice-1440')
  ask(view)
  await notice(view).getByText(new RegExp(t('machines.authorized'))).first().waitFor()
  await notice(view).getByRole('button', { name: t('notifications.notice.session') }).first().waitFor()
  status(view, 'running')
  await notice(view).waitFor({ state: 'hidden' })
  await button(thread, 'permission.allow').click()
  await until(() => controls.length === 1, 'answered from the wall')
  assert.equal(controls[0][0], 'marldev')
  assert.equal(controls[0][1].body.decision, 'allowed')
  // While the question still has focus Escape goes back to the editor first.
  await button(thread, 'permission.allow').waitFor({ state: 'hidden' })
  await thread.locator('[data-composer-input]').press('Escape')
  await thread.waitFor({ state: 'hidden' })
  await tile(server).waitFor()
  await notice(studio).waitFor({ state: 'hidden', timeout: 2500 })
  status(studio, 'running')
  // Disconnect only one source. A missed change while the tab slept must
  // be caught without a toast for an already answered permission.
  server.offline = true
  const watches = server.watchers
  await sockets.get(server.link.id).close({ code: 1001 })
  await entry(server).waitFor({ state: 'hidden' })
  await tile(studio).waitFor()
  await warning.click()
  const retry = page.getByRole('menuitem').filter({ hasText: server.link.name })
  await retry.waitFor()
  await shot('offline')
  status(server, 'idle')
  server.offline = false
  await retry.click()
  await until(() => server.watchers > watches, 'watch reconnects')
  await entry(server).waitFor()
  assert.equal(await notice(server).count(), 0)
  server.offline = true
  await sockets.get(server.link.id).close({ code: 1001 })
  await entry(server).waitFor({ state: 'hidden' })
  ask(server)
  server.offline = false
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await tile(server).getByText('pnpm test', { exact: false }).first().waitFor()
  await notice(server).waitFor({ state: 'hidden', timeout: 2500 })
  status(server, 'idle')
  await notice(server).waitFor({ state: 'hidden' })
  const before = server.feeds
  server.session.title = 'Vérifier la publication sur le serveur'
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await until(() => server.feeds > before, 'a visible tab catches up')
  await entry(server).getByText(server.session.title, { exact: true }).waitFor()
  const wake = server.feeds
  for (let i = 0; i < 50; i++) notify(server)
  await until(() => server.feeds > wake, 'refresh after a burst')
  await delay(350)
  assert.ok(server.feeds - wake < 10, 'a signal burst should not cause a request storm')
  await entry(server).waitFor()
  await entry(server).hover()
  await entry(server).locator('[data-session-menu]').click()
  await page.getByRole('menuitem', { name: t('shell.conversation.favorite'), exact: true }).click()
  await until(() => server.session.marks.favorite, 'favorite stored on its original host')
  await page.goto('/wall?show=unread')
  await tile(server).waitFor()
  await tile(server).locator('.wall-tile-title').click()
  await until(() => !server.session.marks.unreadAt, 'unread cleared by opening the session')
  await thread.waitFor()
  await page.keyboard.press('Escape')
  await thread.waitFor({ state: 'hidden' })
  await page.goto('/wall?show=favorites')
  await tile(server).waitFor()
  assert.equal(await tile(studio).count(), 0)
  for (const width of [1024, 768]) {
    await page.setViewportSize({ width, height: 900 })
    await shot('favorites-' + width)
  }
  // A read idle session is still eligible for a saved view and for search.
  studio.session.status = 'idle'
  studio.session.marks.unreadAt = 0
  await page.setViewportSize({ width: 1440, height: 900 })
  // Both hosts use the same project id. An unknown remote state must not
  // trigger a local Git scan, even for an explicit worktree filter.
  studio.session.tree = { state: 'dirty', branch: 'release/macos' }
  server.session.tree = { state: 'unknown', branch: null }
  await page.goto('/wall?view=preset-recent&q=worktree%3Adirty')
  await tile(studio).getByText('release/macos', { exact: true }).waitFor()
  assert.equal(await tile(server).count(), 0)
  assert.deepEqual(leaked, [])
  await page.goto('/wall?view=preset-recent')
  await tile(studio).waitFor()
  await tile(studio).hover()
  const saved = page.waitForResponse(r => r.url().endsWith('/api/me/settings') && r.request().method() === 'PATCH')
  await button(tile(studio), 'wall.tile.pin').click()
  assert.ok((await saved).ok())
  await button(tile(studio), 'wall.tile.unpin').waitFor()
  await until(() => studio.calls.includes('follow'), 'on-demand session directory')
  await page.reload()
  await tile(studio).hover()
  await button(tile(studio), 'wall.tile.unpin').waitFor()
  await page.goto('/wall')
  await tile(view).waitFor()
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog').last()
  const field = palette.getByRole('combobox')
  await field.fill('Livraison')
  const choice = title => palette.getByRole('option').filter({ hasText: title }).first()
  await choice(studio.session.title).waitFor()
  assert.match(await choice(studio.session.title).innerText(), /Mac du studio/)
  await field.fill('production')
  const picker = button(palette, 'machines.searchMessages')
  await picker.waitFor()
  const focused = () => picker.evaluate(el => document.activeElement === el)
  for (let stop = 0; stop < 12 && !(await focused()); stop++) await page.keyboard.press('Tab')
  assert.ok(await focused(), 'Tab reaches the remote search picker even without a match')
  await page.keyboard.press('Tab')
  assert.ok(await field.evaluate(el => document.activeElement === el))
  await page.keyboard.press('Shift+Tab')
  assert.ok(await focused())
  await page.keyboard.press('Enter')
  assert.deepEqual(searches, [], 'partial queries never go to peers')
  await page.getByRole('menuitem', { name: server.link.name, exact: true }).click()
  const result = choice('Je vérifie le serveur de production.')
  await result.waitFor()
  assert.match(await result.innerText(), /marldev/)
  assert.deepEqual(searches, [[server.link.name, 'production']])
  await shot('search-1440')
  await result.click()
  await thread.locator('[data-seq="3"]').first().waitFor()
  assert.equal(new URL(page.url()).pathname, server.path)
  assert.equal(new URL(page.url()).searchParams.get('seq'), '3')
  const menu = async key => {
    const item = page.locator('[data-remote-session="' + id + '"][data-sidebar-session]').first()
    await item.hover()
    await item.locator('[data-session-menu]').click()
    await page.getByRole('menuitem', { name: t(key), exact: true }).click()
  }
  const moveTo = async (option, name) => {
    await palette.getByRole('combobox').click()
    await page.getByRole('option', { name: option, exact: true }).click()
    if (name) await palette.getByRole('textbox').fill(name)
    await shot('classer-' + page.viewportSize().width)
    await button(palette, 'common.save').click()
    await palette.waitFor({ state: 'hidden' })
  }
  const filedRow = page.locator('[data-remote-session="' + id + '"]').first()
  await menu('shell.topics.moveTo')
  await moveTo('Livraisons')
  await filedRow.getByText('Livraisons').waitFor()
  await menu('shell.topics.moveTo')
  await moveTo(t('shell.topics.newFor'), 'Validation')
  await filedRow.getByText('Validation').waitFor()
  await menu('shell.rename')
  await palette.getByRole('textbox').fill('Préparer la livraison')
  await button(palette, 'common.save').click()
  await palette.waitFor({ state: 'hidden' })
  await page.getByText('Préparer la livraison', { exact: true }).first().waitFor()
  await menu('shell.conversation.archive')
  await palette.getByText(t('machines.archiveHint'), { exact: false }).first().waitFor()
  await shot('archive-1440')
  await button(palette, 'shell.conversation.archive').click()
  await palette.waitFor({ state: 'hidden' })
  await until(() => new URL(page.url()).pathname !== server.path, 'left the archived session')
  await button(page, 'machines.archives').click()
  await button(palette, 'shell.conversation.unarchive').click()
  await palette.getByText(t('machines.archivesEmpty')).waitFor()
  assert.deepEqual(edits, ['topic', 'newTopic', 'rename', 'archive', 'restore'])
  await button(palette, 'common.close').click()
  await palette.waitFor({ state: 'hidden' })
  await page.goto('/settings/machines')
  await page.getByRole('tab', { name: t('machines.grants') }).click()
  await button(page, 'machines.editAccess').click()
  const organize = palette.getByRole('checkbox', { name: t('machines.organize'), exact: true })
  assert.equal(await organize.isChecked(), false)
  await organize.click()
  await palette.getByRole('checkbox', { name: t('panel.tab.actions'), exact: true }).click()
  selected.push(...await page.evaluate(async () => (await (await fetch('/api/projects')).json()).filter(p => !p.archivedAt).slice(0, 2)))
  assert.equal(selected.length, 2)
  await palette.getByRole('combobox', { name: t('apiTokens.projects.access') }).click()
  await page.getByRole('option', { name: t('apiTokens.projects.selected') }).click()
  assert.ok(await button(palette, 'common.save').isDisabled())
  await button(palette, 'apiTokens.projects.label').click()
  for (const project of selected) await palette.getByRole('checkbox', { name: project.name, exact: true }).click()
  await button(palette, 'common.close').last().click()
  await organize.waitFor()
  await shot('permissions-1440')
  await button(palette, 'common.save').click()
  await palette.waitFor({ state: 'hidden' })
  assert.equal(grant.accessVersion, 1)

  await page.setViewportSize({ width: 375, height: 812 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(server.root)
  await filedRow.getByText('Validation').waitFor()
  await filedRow.click({ button: 'right' })
  await page.getByRole('menuitem', { name: t('shell.topics.moveTo'), exact: true }).click()
  await moveTo(t('shell.topics.none'))
  await filedRow.getByText('Validation').waitFor({ state: 'detached' })
  assert.equal(server.session.topic, null)
  await page.goto('/wall')
  await page.locator('[data-activity-screen]').waitFor()
  await page.keyboard.press('Control+k')
  await field.fill('vérifications')
  await button(palette, 'machines.searchMessages').click()
  await page.getByRole('menuitem', { name: t('machines.searchAll') }).click()
  await choice('Je lance les vérifications.').waitFor()
  await until(() => searches.length === 4, 'one search for every compatible machine')
  await shot('search-375')
  await field.fill('Livraison')
  await choice(studio.session.title).waitFor()
  await choice(studio.session.title).click()
  await thread.waitFor()
  assert.equal(new URL(page.url()).pathname, studio.path)
  assert.equal(searches.length, 4)

  ask(studio, 'question')
  ask(view)
  status(server, 'running')
  await page.goto('/wall')
  const phone = page.locator('[data-activity-screen]')
  const waiting = peer => phone.locator('[data-activity-request]').filter({ hasText: peer.link.name })
  const runningRow = phone.locator('[data-phone-session="' + server.key + '"]')
  await runningRow.locator('.sg-typing-indicator').waitFor()
  assert.match(await runningRow.locator('.list-line-end').innerText(), /\d+:\d+/)
  await waiting(studio).getByText('Markdown').waitFor()
  await waiting(view).waitFor()
  assert.equal(await waiting(view).locator('button').count(), 0)
  await shot('waiting-375')
  await waiting(studio).getByText('Markdown').click()
  await until(() => controls.length === 2, 'answered from the list')
  assert.equal(controls[1][0], studio.link.name)
  assert.deepEqual(controls[1][1].body.answers.target, ['Markdown'])
  await waiting(studio).waitFor({ state: 'hidden' })
  assert.equal(new URL(page.url()).pathname, '/wall')
  assert.equal(marks.filter(([name]) => name === view.link.name).length, 0)
  // Direct authorization on the phone and jump from elsewhere. An older
  // host must never receive a follow request on any of these navigations.
  ask(studio)
  await button(waiting(studio), 'permission.deny').waitFor()
  // The request is already in sight. A second copy would cover its title.
  await notice(studio).waitFor({ state: 'hidden', timeout: 2500 })
  await button(waiting(studio), 'permission.deny').click()
  await until(() => controls.length === 3, 'declined directly from the list')
  assert.equal(controls[2][1].body.decision, 'denied')
  await waiting(studio).waitFor({ state: 'hidden' })
  await page.goto('/settings/machines')
  await until(() => sockets.has(server.link.id), 'server is followed outside Activity')
  await page.locator('body').getByText(server.link.name, { exact: true }).first().waitFor()
  ask(server)
  await notice(server).waitFor()
  await shot('toast-375')
  await notice(server).getByRole('button', { name: t('signal.awaiting.go') }).first().click()
  await button(thread, 'permission.allow').waitFor()
  assert.equal(new URL(page.url()).pathname, server.path)
  await notice(server).waitFor({ state: 'hidden' })
  // A read-only downgrade drops both the live composer and old permissions.
  server.link.writable = false
  server.link.access = []
  server.link.accessVersion = 2
  server.session.marks = undefined
  server.session.metrics = undefined
  notify(server)
  await thread.getByText(t('machines.answerThere')).waitFor()
  await button(thread, 'permission.allow').waitFor({ state: 'hidden' })
  server.denied = true
  notify(server)
  await thread.locator('[data-composer-input]').waitFor({ state: 'hidden' })
  await until(() => !sockets.has(server.link.id), 'access loss closes the feed')
  assert.equal(legacy.watchers, 0)
  assert.deepEqual(errors, [])
  assert.deepEqual(stack.errors, [])
  assert.deepEqual(leaked, [])
  console.log('Linked Activity OK: scoped live cards, notifications, answers, bookmarks, read-only and older instances.')
} catch (error) {
  if (shots) await page.screenshot({ path: join(shots, 'failure.png') }).catch(() => {})
  console.error(page.url(), stack.errors, await page.locator('body').innerText().then(x => x.slice(0, 900)).catch(() => 'closed'))
  throw error
} finally {
  clearInterval(heartbeat)
  await stack.stop()
}
