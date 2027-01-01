import assert from 'node:assert/strict'
import { fakeDictation } from './checks/fake-dictation.mjs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'
import { disabledAgents, startStack, t } from './checks/harness.mjs'

// A real browser and local server. The linked endpoint advances at the pace of the
// reader, so a paid CLI is never needed and even a late answer is deterministic.
const require = createRequire(new URL('../apps/server/package.json', import.meta.url))
const { tsImport } = await import(require.resolve('tsx/esm/api'))
const { DEFAULT_CONFIGS, machineActionSchema, machineReplies } = await tsImport(require.resolve('@sillage/protocol'), import.meta.url)
// Bundle once to avoid fetching Vite's entire module graph on every navigation.
const stack = await startStack({ web: 'build', config: disabledAgents('claude', 'codex', 'opencode', 'grok', 'antigravity', 'copilot') })
const { page } = stack
const shots = process.env.MACHINE_SHOTS
const link = { pins: null, id: '60c94d3b-b506-4d03-a0cc-b4da80739d9e', name: 'Mac du studio', origin: 'https://mac.example.ts.net', project: null, writable: true }
const projectId = 'studio'
const id = 'same-id'
const root = '/machines/' + link.id + '/p/' + projectId
const revision = '2'.repeat(64)
const ts = Date.now() - 13_000
const session = { id, projectId, title: 'Vérifier le démarrage sur macOS', agent: 'codex', status: 'running', updatedAt: ts }
const catalog = { models: [{ value: 'Studio', displayName: 'Studio', description: '', isDefault: true,
  hint: null, supportsFastMode: false, efforts: [{ value: 'medium', label: 'medium', hint: null }], defaultEffort: 'medium' }],
  modes: [], outputStyles: [], account: null, fastMode: null, agents: [], fetchedAt: 1 }
const path = root + '/c/' + id
const thread = page.locator('[data-remote-thread]')
const editor = thread.locator('[data-composer-input]')
const messages = thread.locator('[data-thread-scroller]')
const button = key => thread.getByRole('button', { name: t(key), exact: true })
const requests = []
const leaked = []
let cursor = 0, items = [], queued = [], status = 'running', steer = true, offline = false, denied = false
let logs = []
let hostOnly = false
let modelFallback = null
let dropReceipt = false
const accepted = new Set()
const checked = []
let releaseSend
let readOnly = false
let holdCatalog
let rejectStop = false
let rejectCompact = false
let commandLoads = 0
const asides = []
const continuations = []
let loseReply = false
const created = new Map()
let heldPoll
async function holdPoll(until) {
  const poll = heldPoll = { until, reading: false, overlapped: false, completed: Promise.withResolvers() }
  for (let i = 0; i < 80 && !poll.reading; i++) await delay(50)
  assert.ok(poll.reading, 'the host is waiting for new events')
  return poll
}
const agentReads = []
let pastReads = 0
const childCall = (id, description) => ({ kind: 'tool', id, name: 'Agent', ts,
  input: { description, subagent_type: 'Explore', model: 'Studio', effort: 'medium' },
  output: null, durationMs: null, outputBytes: null, parentToolCallId: null, status: 'running' })
const nested = { ...childCall('nested', 'Tester le lanceur Intel'), position: 1003 }
let childText = ''
const childRef = { field: 'output', position: 1002, seq: 1004 }
function childPage(body) {
  const parent = body.parent
  const caller = parent.id === 'nested' ? nested : items.find(item => item.id === parent.id)
  assert.ok(caller && caller.position === parent.position)
  assert.equal(body.files, false)
  agentReads.push(parent)
  const reply = snapshot(body)
  reply.parent = parent
  const row = (key, text, n) => ({ ...message(key, 'assistant', text), position: n, seq: n })
  const start = body.before !== undefined
  const children = parent.id === 'nested' ? [row('inner', 'Le lanceur Intel est prêt.', 1043)]
    : start ? [row('older-child', 'Lecture des réglages de compilation.', 1000)]
    : [row('child', childText, 1001),
      { kind: 'tool', id: 'check-source', name: 'Bash', ts, input: { command: 'file build/desktop' },
        outputRef: { ...childRef, parent }, position: childRef.position, output: 'Mach-O', status: 'done',
        durationMs: 120, outputBytes: null, parentToolCallId: null }, nested]
  Object.assign(reply.page, {
    stopAgent: caller.status === 'done' && caller.task && !caller.task.done
      ? { parent, taskId: caller.task.id, runId: 'native-1', turn: 100 } : undefined,
    items: children, before: start || parent.id === 'nested' ? null : 1001, spawn: caller, queued: [],
    context: null, modelFallback: undefined, canSteer: false, shortcuts: undefined,
  })
  return reply
}
let expandedBodies = 0
const change = (item) => {
  const pos = items.find(row => row.id === item.id)?.position ?? ++cursor
  const next = { position: pos, ...item }
  items = [...items.filter(row => row.id !== item.id), next].sort((a, b) => a.position - b.position)
  logs.push({ seq: ++cursor, row: next })
}
function message(key, role, text, streamingText = '') {
  return { kind: 'message', id: key, role, ts, seq: cursor + 1, parentToolCallId: null,
    blocks: text ? [{ type: 'text', text }] : [], streamingText, streamingThinking: '' }
}
function begin() {
  items = []; queued = []; logs = []; requests.length = 0; cursor = 100
  hostOnly = false; steer = true; status = 'running'; denied = false; offline = false
  change(message('first', 'user', 'Est-ce que la version Intel démarre aussi sur ce Mac ?'))
  change(message('intro', 'assistant', 'Je vérifie les **deux architectures** et le lancement de la fenêtre.'))
  change({ kind: 'tool', id: 'shell', name: 'Bash', ts, input: { command: 'pnpm test:desktop' },
    output: '2 tests started', durationMs: null, outputBytes: null, parentToolCallId: null, status: 'running' })
  change(message('partial', 'assistant', '', 'La fenêtre apparaît'))
}
async function shot(name) {
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations === 1).map(a => a.finished.catch(() => {})))
  })
  if (shots) await page.screenshot({ path: join(shots, name + '.png') })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.ok(await messages.evaluate(box => box.scrollWidth <= box.clientWidth + 1))
}
async function waitFor(kind) {
  for (let i = 0; i < 120; i++) {
    if (requests.at(-1)?.kind === kind) return requests.at(-1)
    await delay(50)
  }
  throw new Error('Missing ' + kind + ', got ' + JSON.stringify(requests))
}
function snapshot(body) {
  const delta = body.after !== undefined
  const older = body.before !== undefined
  const turnRunning = status !== 'idle' && status !== 'interrupted'
  const changed = new Set(logs.filter(event => event.seq > body.after).map(event => event.row.position))
  return { session: { ...session, status }, writable: true, revision, pending: queued.length > 0, page: {
    cursor, delta, continuations: readOnly ? undefined : 1, subagents: readOnly ? undefined : 1, queued, hostOnly, modelFallback, turnRunning, turnStartedAt: turnRunning ? ts : null, turn: 100, canSteer: steer,
    shortcuts: readOnly ? undefined : { sideQuestion: true, compact: true, commands: true, skillsAsCommands: false },
    compacting: false, thinkingTokens: null, context: { usedTokens: 13200, maxTokens: 128000, ratio: 0.103 },
    before: older || delta ? null : 101, removed: [],
    items: older ? [{ ...message('older', 'assistant', 'La première compilation est terminée.'), position: 2, seq: 2 }]
      : delta ? items.filter(row => changed.has(row.position)) : items,
  } }
}

page.setDefaultTimeout(10_000)
try {
  await fakeDictation(page, true)
  if (shots) await mkdir(shots, { recursive: true })
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname.includes('/api/conversations/' + id) || url.pathname.includes('remote%3A') ||
        url.pathname.includes('/api/conversations/remote:') || url.pathname.includes('/api/never-here') || url.hostname === 'foreign.example') leaked.push(url.pathname)
  })
  await page.route('**/api/machines', route => route.fulfill({ json: { origin: null, lan: null, links: [link], grants: [] } }))
  await page.route('**/api/machines/links/' + link.id, async route => {
    const body = machineActionSchema.parse(route.request().postDataJSON())
    const ok = data => route.fulfill({ json: machineReplies[body.action].parse(data) })
    if (body.action === 'list' && offline) return route.fulfill({ status: 409, json: { error: { code: 'machine_offline', message: 'Unavailable' } } })
    if (body.action === 'list') return ok({ version: 1, composer: 1, draft: 1, timeline: 1, receipts: readOnly ? undefined : 1, writable: !readOnly, more: false,
      personal: true, access: readOnly ? [] : ['preview'], agents: ['codex', 'claude', 'opencode'], projects: [{ id: projectId, name: 'Ateliers', color: null }], sessions: body.catalog ? [] : [{ ...session, status }, ...created.values()] })
    if (body.action === 'targets') return ok({ projectId, id, agents: [{ agent: 'claude', version: '2.1' }] })
    if (body.action === 'usage') return ok({ projectId, agent: body.agent, account: body.account, usage: null })
    if (body.action === 'fork' || body.action === 'handoff') {
      assert.equal(body.source, id)
      assert.equal(body.projectId, projectId)
      const attempt = continuations.findIndex(row => row.requestId === body.requestId)
      if (attempt === -1) continuations.push(body)
      const next = body.action + '-' + (attempt === -1 ? continuations.length : attempt + 1)
      if (attempt === -1) created.set(next, { ...session, agent: body.agent ?? 'codex', title: 'Reprise ' + next, id: next, status: 'idle' })
      if (loseReply) {
        loseReply = false
        return route.fulfill({ status: 409, json: { error: { code: 'machine_offline', message: 'Unavailable' } } })
      }
      return ok({ ...body, result: { kind: 'created', id: next } })
    }
    if (body.action === 'commands') {
      assert.equal(readOnly, false)
      assert.equal(body.sessionId, id)
      assert.equal(body.agent, 'codex')
      commandLoads++
      return ok({ ...body, more: false, commands: [
        { name: 'compact', description: 'Résumer le contexte', argumentHint: '', aliases: [] },
        { name: 'review', description: 'Vérifier sur le Mac', argumentHint: '[path]', aliases: ['check'] },
      ] })
    }
    if (created.has(body.id) && body.action === 'send') {
      assert.equal(body.text, t('conversation.continuation.prompt'))
      assert.equal(body.projectId, projectId)
      assert.equal(body.revision, revision)
      requests.push(body)
      return ok({ id: body.id })
    }
    if (body.action === 'settings' && body.id === undefined) assert.equal(body.agent, 'claude')
    else if (!created.has(body.id)) assert.equal(body.id, id)
    else assert.ok(['settings', 'timeline', 'mark'].includes(body.action))
    assert.equal(body.projectId, projectId)
    if (body.action === 'aside') {
      asides.push(body)
      return ok({ id, projectId, answer: 'Le Mac exécute les tests.' })
    }
    if (body.action === 'receipt') {
      checked.push(body.clientMessageId)
      return ok({ projectId, clientMessageId: body.clientMessageId, receivedIn: accepted.has(body.clientMessageId) ? id : null })
    }
    if (body.action === 'toolBody') {
      if (body.ref.parent) {
        const { position } = items.find(row => row.id === 'spawning')
        assert.deepEqual(body.ref, { ...childRef, parent: { id: 'spawning', position } })
        return ok({ id, projectId, ref: body.ref, value: 'Sortie du sous-agent sur le Mac.', truncated: false })
      }
      expandedBodies++
      assert.deepEqual(body.ref, items.find(row => row.id === 'big').outputRef)
      return ok({ id, projectId, ref: body.ref, value: 'Le résultat complet reçu du Mac.', truncated: true })
    }
    if (body.action === 'settings' && holdCatalog) await holdCatalog
    if (body.action === 'settings') {
      return ok({ config: { ...DEFAULT_CONFIGS[body.agent], model: 'Studio' }, applied: null, revision,
        projectId, sessionId: body.id ?? null, catalog, accounts: body.agent === 'claude' ? [{ id: 'guest', label: 'Création', quota: null }] : [],
        catalogAccount: body.account ?? null, sandbox: null, servers: [], libraryAvailable: true, sillageAvailable: true })
    }
    if (body.action === 'timeline') {
      const nextSession = created.get(body.id)
      if (nextSession) {
        const data = snapshot(body)
        const continuation = body.id.startsWith('handoff-')
          ? { id, title: session.title, agent: session.agent, budgetTokens: 32000 } : undefined
        return ok({ ...data, continuation, session: nextSession, page: { ...data.page, items: [], before: null, turnRunning: false } })
      }
      if (body.parent) {
        await delay(70)
        return ok(childPage(body))
      }
      if (body.before !== undefined) {
        pastReads++
        // Mount and search can both ask for this page before delivery.
        await delay(240)
      }
      if (heldPoll) {
        const poll = heldPoll
        if (poll.reading) poll.overlapped = true
        else {
          poll.reading = true
          // The journal wakes with the interruption. Its reply is still on the
          // wire when the shorter command acknowledgement reaches the browser.
          const stale = poll.until === 'cancelQueued' && snapshot(body)
          await poll.completed.promise
          await delay(160)
          heldPoll = undefined
          if (stale) return ok(stale)
        }
      }
      if (requests.at(-1)?.kind === 'cancelQueued') await delay(240)
      if (body.wait && cursor === body.after) await delay(130)
      if (denied || offline) return route.fulfill({ status: 409, json: { error: { code: denied ? 'machine_denied' : 'machine_offline', message: 'Unavailable' } } })
      const next = snapshot(body)
      if (readOnly) {
        next.writable = false
        delete next.revision
        next.page.items = next.page.items.filter(row => row.kind === 'message')
        next.page.canSteer = false
        next.page.queued = []
      }
      return ok(next)
    }
    if (body.action === 'send') {
      assert.equal(body.revision, revision)
      requests.push({ ...body, kind: 'send' })
      accepted.add(body.clientMessageId)
      if (dropReceipt) {
        dropReceipt = false
        await new Promise(resolve => { releaseSend = resolve })
        return route.abort('failed')
      }
      if (heldPoll?.until === 'send') heldPoll.completed.resolve()
      if (status === 'running') { queued = [{ queueId: body.clientMessageId, text: body.text, attachmentCount: 0 }]; cursor++ }
      else { status = 'running'; change(message(body.clientMessageId, 'user', body.text)) }
      return ok({ id })
    }
    assert.equal(body.action, 'control')
    const command = body.command
    requests.push(command)
    if (command.kind === 'stopAgent') {
      const spawn = items.find(row => row.id === 'spawning')
      assert.deepEqual(command.target, { parent: { id: spawn.id, position: spawn.position }, taskId: 'sub', runId: 'native-1', turn: 100 })
      assert.equal(spawn.status, 'done')
      change({ ...spawn, task: { ...spawn.task, done: true, outcome: 'stopped' } })
    }
    if (command.kind === 'compact') {
      assert.equal(command.revision, revision)
      assert.equal(command.cursor, cursor)
      if (rejectCompact) {
        rejectCompact = false
        return ok({ id, outcome: 'changed' })
      }
    }
    if (command.kind === 'stop' && rejectStop) {
      rejectStop = false
      return ok({ id, outcome: 'changed' })
    }
    if (command.kind === 'leaveFallback') {
      assert.equal(command.to, modelFallback.to)
      assert.equal(command.from, modelFallback.from)
      modelFallback = null
    }
    if (command.requestId) {
      const row = items.find(item => item.id === command.requestId)
      assert.equal(row.position, command.position)
      assert.equal(row.kind, command.kind)
      status = 'running'
      change({ ...row, status: command.body.status ?? command.body.decision ?? command.body.action, answers: command.body.answers })
    } else if (command.queueId) {
      assert.equal(command.queueId, queued[0].queueId)
      queued = []
    } else if (command.kind === 'stop') status = 'interrupted'
    else if (command.kind === 'steer') change(message('extra', 'user', command.text))
    if (heldPoll?.until === command.kind) heldPoll.completed.resolve()
    if ('turn' in command) assert.equal(command.turn, 100)
    cursor++
    return ok({ id, outcome: 'ok' })
  })

  for (const [width, height] of [[1440, 900], [375, 812]]) {
    begin()
    status = 'idle'
    const phone = width === 375
    const saved = 'À terminer sur la source ' + width
    await page.setViewportSize({ width, height })
    await page.goto(path)
    await editor.fill(saved)
    const bubble = messages.locator('.sg-user-bubble').first()
    await bubble.waitFor()
    if (phone) await bubble.locator('..').getByRole('button', { name: t('concentration.actions') }).click()
    else await bubble.hover()
    await page.getByText(t('message.fork.action'), { exact: true }).first().click()
    const dialog = page.getByRole('dialog').last()
    await dialog.getByText(link.name, { exact: true }).waitFor()
    await shot('fork-' + width)
    await dialog.getByRole('button', { name: t('conversation.fork.confirm.action'), exact: true }).click()
    await page.waitForURL(u => u.pathname.startsWith(root + '/c/fork-'))
    await page.locator('[data-conversation-page="remote:' + new URL(page.url()).pathname + '"] [data-composer-input]').waitFor()
    assert.equal(await editor.inputValue(), items[0].blocks[0].text)
    assert.equal(continuations.at(-1).seq, items[0].seq)
    assert.equal(continuations.at(-1).position, items[0].position)
    await page.reload()
    await editor.waitFor()
    assert.equal(await editor.inputValue(), items[0].blocks[0].text)
    await page.goto(path)
    await editor.waitFor()
    assert.equal(await editor.inputValue(), saved)
    const handoff = t('conversation.handoff.menu')
    const quick = thread.getByRole('button', { name: handoff, exact: true })
    if (await quick.isVisible()) await quick.click()
    else {
      const more = phone ? thread.locator('.screen-bar').getByRole('button', { name: t('toolbar.more'), exact: true })
        : thread.locator('[data-toolbar-more]')
      await more.click()
      await page.getByRole('menuitem', { name: handoff, exact: true }).click()
    }
    await dialog.getByText(link.name, { exact: true }).waitFor()
    const catalogLoaded = page.waitForResponse(resp => {
      if (!resp.url().endsWith('/links/' + link.id)) return false
      const req = resp.request().postDataJSON()
      return req?.action === 'settings' && !req.id && req.agent === 'claude' && req.account === 'guest'
    })
    await dialog.getByText('Création', { exact: true }).click()
    await catalogLoaded
    const budget = t('conversation.handoff.budget.option', { count: 32 })
    if (phone) {
      await dialog.getByLabel(t('conversation.handoff.budget.label'), { exact: true }).click()
      await page.getByText(budget, { exact: true }).last().click()
    } else await dialog.getByRole('radio', { name: budget, exact: true }).click()
    assert.doesNotMatch(await dialog.innerText(), /OpenCode/)
    await shot('handoff-' + width)
    const relay = dialog.getByRole('button', { name: t('conversation.handoff.action', { agent: 'Claude Code' }), exact: true })
    if (phone) {
      // The server created the destination, but this tab never saw the reply.
      loseReply = true
      await relay.click()
      await dialog.getByText(t('error.machine_offline')).waitFor()
      assert.equal(continuations.length, 4)
      assert.equal(new URL(page.url()).pathname, path)
      assert.equal(requests.length, 0)
    }
    await relay.click()
    await page.waitForURL(u => u.pathname.startsWith(root + '/c/handoff-'))
    await page.locator('[data-conversation-page="remote:' + new URL(page.url()).pathname + '"] [data-composer-input]').waitFor()
    assert.equal(await editor.inputValue(), '')
    assert.equal(continuations.at(-1).changes.account, 'guest')
    assert.equal(continuations.at(-1).agent, 'claude')
    assert.equal(continuations.at(-1).budgetTokens, 32000)
    assert.equal(continuations.at(-1).cursor, cursor)
    assert.equal(requests.length, 0)
    assert.equal(await messages.getByRole('link', { name: session.title }).getAttribute('href'), path)
    await editor.fill('Ma demande pour la suite')
    await shot('ready-' + width)
    await button('conversation.continuation.start').click()
    await messages.getByText(t('conversation.continuation.prompt'), { exact: true }).waitFor()
    assert.equal(requests.length, 1)
    assert.equal(await editor.inputValue(), 'Ma demande pour la suite')
    await page.goto(path)
    await editor.waitFor()
    assert.equal(await editor.inputValue(), saved)
    await editor.clear()
  }
  assert.equal(continuations.length, 4)
  for (const [width, height] of [[1440, 900], [375, 812]]) {
    begin()
    await page.setViewportSize({ width, height })
    const phone = width === 375
    pastReads = 0
    await page.goto(path)
    await messages.getByText('La fenêtre apparaît', { exact: true }).waitFor()
    await thread.getByText('deux architectures', { exact: true }).waitFor()
    assert.ok((await thread.innerText()).includes(link.name))
    await button('composer.stop').waitFor()
    await editor.waitFor()
    assert.equal(await editor.evaluate(field => field === document.activeElement), !phone,
      'opened conversations are ready to type without raising a phone keyboard')
    const shell = messages.locator('[data-tool-id="shell"]')
    await shell.locator('button').first().click()
    await shell.getByText('2 tests started', { exact: false }).first().waitFor()
    const command = items.find(row => row.id === 'shell')
    change({ ...command, output: '…\n11 tests passed' })
    await shell.getByText('11 tests passed', { exact: false }).first().waitFor()
    change({ ...command, status: 'done', durationMs: 1800, output: '12 tests passed' })
    await shell.getByText('12 tests passed', { exact: false }).first().waitFor()
    change(message('partial', 'assistant', '', 'La fenêtre apparaît en deux secondes.'))
    await messages.getByText('La fenêtre apparaît en deux secondes.', { exact: true }).waitFor()
    assert.ok(await shell.getByText('12 tests passed', { exact: false }).first().isVisible())
    await shot('live-' + width)
    // Search keeps up with a streaming answer and preserves the next draft.
    await editor.fill('En cours de rédaction')
    const more = phone ? thread.locator('.screen-bar').getByRole('button', { name: t('toolbar.more'), exact: true })
      : thread.locator('[data-toolbar-more]')
    const aside = page.locator('[data-side-question]')
    const asideName = t('conversation.aside.open')
    const visibleAside = thread.getByRole('button', { name: asideName, exact: true })
    if (await visibleAside.isVisible()) await visibleAside.click()
    else {
      await more.click()
      await page.getByRole('menuitem', { name: asideName, exact: true }).click()
    }
    const asideField = aside.locator('textarea')
    const sentAtStart = requests.length
    const question = 'Que fait le Mac ?'
    const answer = 'Le Mac exécute les tests.'
    await asideField.fill(question)
    await aside.getByRole('button', { name: t('conversation.aside.send'), exact: true }).click()
    await aside.getByText(answer, { exact: true }).waitFor()
    assert.deepEqual(asides.at(-1).body, { question, history: [] })
    await shot('aside-' + width)
    await asideField.fill('Détaille')
    await aside.getByRole('button', { name: t('conversation.aside.send'), exact: true }).click()
    await aside.getByText(answer, { exact: true }).nth(1).waitFor()
    assert.deepEqual(asides.at(-1).body.history, [{ question, answer }])
    await aside.getByRole('button', { name: t('conversation.aside.toComposer') }).first().click()
    assert.match(await editor.inputValue(), /^En cours de rédaction[\s\S]*> Le Mac exécute les tests\./)
    await aside.getByRole('button', { name: t('conversation.aside.close') }).click()
    await aside.waitFor({ state: 'detached' })
    assert.equal(await messages.getByText(answer).count(), 0)
    assert.equal(requests.length, sentAtStart)
    await editor.fill('En cours de rédaction')
    await more.press('Enter')
    const menu = page.getByRole('menu')
    await menu.waitFor()
    for (const key of ['ArrowDown', 'Tab', 'Shift+Tab']) {
      await page.keyboard.press(key)
      assert.ok(await menu.evaluate(panel => panel.contains(document.activeElement)))
    }
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'hidden' })
    await page.waitForFunction(button => button === document.activeElement, await more.elementHandle())
    if (phone) {
      await more.click()
      await page.getByRole('menuitem', { name: t('conversation.search'), exact: true }).click()
    } else {
      await button('conversation.search').waitFor({ timeout: 3500 })
      await editor.press('Control+f')
    }
    const search = thread.locator('[data-thread-search] input')
    await search.fill('fenêtre apparaît')
    await thread.getByText(t('thread.search.position', { index: 1, count: 1 }), { exact: true }).filter({ visible: true }).waitFor()
    if (phone) await thread.locator('[data-thread-search-results]').getByText(link.name, { exact: true }).waitFor()
    await shot('search-' + width)
    change(message('partial', 'assistant', '', 'La fenêtre apparaît. La fenêtre apparaît à nouveau.'))
    await thread.getByText(t('thread.search.position', { index: 1, count: 2 }), { exact: true }).filter({ visible: true }).waitFor()
    await button('thread.search.next').click()
    await thread.getByText(t('thread.search.position', { index: 2, count: 2 }), { exact: true }).filter({ visible: true }).waitFor()
    if (phone) await button('thread.search.close').click()
    else await search.press('Escape')
    await search.waitFor({ state: 'hidden' })
    assert.equal(await editor.inputValue(), 'En cours de rédaction')
    if (!phone) assert.ok(await editor.evaluate(field => field === document.activeElement))
    else {
      await more.click()
      await page.getByRole('menuitem', { name: t('toolbar.tool.turns'), exact: true }).click()
      const picker = page.getByRole('dialog')
      await picker.getByText('Est-ce que la version Intel démarre aussi sur ce Mac ?', { exact: true }).click()
      await picker.waitFor({ state: 'hidden' })
      assert.equal(await editor.inputValue(), 'En cours de rédaction')
    }
    await editor.fill('')
    await shell.locator('button').first().click()
    change(message('partial', 'assistant', 'La fenêtre apparaît en deux secondes.'))
    // A linked result can use the readable code and web views without opening
    // files or resolving images, even in the catch-all MCP view.
    const detail = async (name, input, output, label, content) => {
      change({ kind: 'tool', id: name, name, ts, input, output, durationMs: 200,
        outputBytes: null, parentToolCallId: null, status: 'done' })
      const tool = messages.locator('[data-tool-id="' + name + '"]')
      await tool.locator('button').first().click()
      const expanded = tool.locator('.sg-tool-detail')
      await expanded.waitFor()
      // On phones Read already says the file in its row and hides the duplicate heading.
      await expanded.getByText(t(label), { exact: true }).first().waitFor({ state: phone && name === 'Read' ? 'attached' : 'visible' })
      assert.ok((await expanded.innerText()).includes(content))
      assert.equal(await expanded.locator('img, a, iframe, [data-sg-path]').count(), 0)
      await tool.locator('button').first().click()
      change(message('after-' + name, 'assistant', 'Étape suivante.'))
    }
    await detail('Read', { file_path: '/tmp/host.ts' }, '1\tconst ok = true', 'tool.read.content', 'const ok')
    await detail('WebFetch', { url: '/api/never-here' }, 'Résultat du **test**', 'tool.webfetch.page', 'Résultat du test')
    await detail('mcp__test__fetch', { query: 'Studio' }, [
      { type: 'text', text: 'Studio' }, { type: 'image', data: 'AAAA', mimeType: 'image/png' },
    ], 'tool.output.label', 'Studio')
    // Even a visible spawn must not fetch its private thread until selected.
    const past = messages.getByText('La première compilation est terminée.', { exact: true })
    await past.waitFor()
    assert.equal(pastReads, 1, 'one network read for an older page, even while the live thread advances')
    const baseline = agentReads.length
    const spawned = childCall('spawning', 'Vérifier le binaire macOS')
    spawned.task = { id: 'sub', toolCallId: spawned.id, done: false, activity: 'Lecture du fichier',
      durationMs: 1200, totalTokens: 812, toolUses: 2, outcome: null, summary: 'Je compare les deux versions.' }
    childText = 'La compilation est terminée.'
    change(spawned)
    const caller = messages.locator('[data-tool-id="spawning"]')
    const openAgent = scope => scope.getByRole('button', { name: t('toolcall.subagent.view'), exact: true })
    await caller.waitFor()
    if (!phone) await caller.hover()
    await openAgent(caller).waitFor()
    assert.equal(agentReads.length, baseline)
    await openAgent(caller).click()
    const agents = page.getByRole(phone ? 'dialog' : 'complementary', { name: t('panel.agents.title') })
    await agents.getByText(childText).first().waitFor()
    if (!phone) {
      const rail = page.locator('.desk-key[data-tool="agents"]')
      assert.equal(await rail.getAttribute('aria-label'), t('panel.agents.title') + ', ' + t('panel.badge.running', { count: 1 }))
    }
    assert.equal(await thread.getByText(childText).count(), 0)
    const stopChild = agents.getByRole('button', { name: t('subagent.pane.stop'), exact: true })
    assert.equal(await stopChild.count(), 0, 'a synchronous call cannot be stopped independently')
    await agents.getByText('812', { exact: false }).first().waitFor()
    childText = 'Les deux versions ont démarré.'
    cursor++
    await agents.getByText(childText).first().waitFor()
    await agents.getByRole('button', { name: t('journal.history.earlier') }).click()
    await agents.getByText('Lecture des réglages de compilation.').waitFor()
    const source = agents.locator('[data-tool-id="check-source"]')
    await source.locator('button').first().click()
    await source.getByText('Sortie du sous-agent sur le Mac.').first().waitFor()
    await shot('subagent-' + width)
    const follow = agents.locator('[data-tool-id="nested"]')
    if (!phone) await follow.hover()
    await openAgent(follow).click()
    await agents.getByText('Le lanceur Intel est prêt.').first().waitFor()
    assert.equal(agentReads.at(-1)?.id, 'nested')
    const backAgent = async () => {
      if (phone) await agents.getByRole('button', { name: t('common.back'), exact: true }).click()
      else await agents.locator('button').first().press('Escape')
    }
    if (phone) await page.goBack()
    else await backAgent()
    await agents.getByText(childText).first().waitFor()
    await backAgent()
    const agentRow = agents.getByText('Vérifier le binaire macOS', { exact: true }).first()
    await agentRow.waitFor()
    await shot('agents-' + width)
    await agentRow.click()
    await agents.getByText(childText).first().waitFor()
    // The host can stop this child alone once the CLI detaches it.
    change({ ...spawned, status: 'done', durationMs: 1800 })
    await stopChild.click()
    await waitFor('stopAgent')
    await stopChild.waitFor({ state: 'hidden' })
    assert.equal(status, 'running')
    assert.equal(requests.filter(req => req.kind === 'stopAgent').length, 1)
    await shot('subagent-stopped-' + width)
    await agents.getByRole('button', { name: t('conversation.panel.close'), exact: true }).first().click()
    await agents.waitFor({ state: 'hidden' })
    await past.waitFor()
    await delay(350)
    const afterClose = agentReads.length
    await delay(400)
    assert.equal(agentReads.length, afterClose, 'closing the panel releases the child subscription')
    const fetched = expandedBodies
    change({ kind: 'tool', id: 'big', name: 'Bash', ts, input: { command: 'pnpm test' },
      outputRef: { field: 'output', position: cursor + 1, seq: cursor + 2 }, output: 'Aperçu',
      durationMs: 200, outputBytes: null, parentToolCallId: null, status: 'done' })
    const big = messages.locator('[data-tool-id="big"]')
    await big.waitFor()
    assert.equal(expandedBodies, fetched)
    await big.locator('button').first().click()
    await big.getByText('Le résultat complet reçu du Mac.').first().waitFor()
    await big.getByText(t('machines.toolPreview')).waitFor()
    // StrictMode can cancel a first mount in dev. Regardless, no request before
    // opening the card, and further text must not fetch its result again.
    const loaded = expandedBodies
    assert.ok(loaded > fetched)
    change(message('after-big', 'assistant', 'Fin du test du Mac.'))
    await messages.getByText('Fin du test du Mac.', { exact: true }).waitFor()
    assert.equal(expandedBodies, loaded)
    await big.locator('button').first().click()
    await editor.fill('Regarde aussi la version ARM.')
    await button('composer.steer.aria').waitFor()
    await shot('writing-' + width)
    if (phone) await button('composer.steer.aria').click()
    else await editor.press('Control+Enter')
    assert.equal((await waitFor('steer')).text, 'Regarde aussi la version ARM.')
    await messages.getByText('Regarde aussi la version ARM.', { exact: true }).waitFor()
    await editor.fill('Garde le rapport.')
    const delivery = !phone && await holdPoll('send')
    await button('composer.send.queue').click()
    await waitFor('send')
    await button('queued.edit').waitFor()
    if (delivery) assert.ok(!delivery.overlapped, 'keep the live connection while waiting for the queued echo')
    await shot('queue-' + width)
    // The last snapshot taken before the edit can arrive after it was accepted.
    if (!phone) await holdPoll('cancelQueued')
    await button('queued.edit').click()
    await waitFor('cancelQueued')
    await page.waitForFunction(() => document.querySelector('[data-composer-input]')?.value === 'Garde le rapport.')
    assert.equal(await button('queued.remove').count(), 0, 'editing returns text after the earlier queue entry is gone')
    // A long paste, recalled message or edit must remain intact for correction.
    const long = 'a'.repeat(32_001)
    await editor.fill(long)
    assert.equal((await editor.inputValue()).length, long.length)
    // Phone CSS hides disabled sends and keeps Stop available.
    for (const key of ['composer.send.queue', 'composer.steer.aria']) {
      const action = thread.getByRole('button', { name: t(key), exact: true, includeHidden: true })
      assert.ok(await action.isDisabled())
    }
    await button('composer.stop').waitFor()
    const beforeLong = requests.length
    await editor.press('Enter')
    await editor.press('Control+Enter')
    assert.equal(requests.length, beforeLong)
    assert.equal((await editor.inputValue()).length, long.length)
    assert.equal(await editor.getAttribute('aria-invalid'), 'true')
    await editor.fill('Garde le rapport.')
    await button('composer.send.queue').click()
    await button('queued.steer').click()
    await waitFor('steerQueued')
    await button('queued.steer').waitFor({ state: 'hidden' })
    await thread.getByText('Garde le rapport.', { exact: true }).waitFor({ state: 'hidden' })
    status = 'awaiting_input'
    change({ kind: 'permission', id: 'perm', toolName: 'Bash', input: { command: 'pnpm test:arm64' },
      suggestions: [], title: null, reason: null, description: null, status: 'pending' })
    await button('permission.allow').waitFor()
    if (!phone) await page.locator('[data-remote-session="same-id"]').getByRole('img', { name: t('signal.awaiting') }).waitFor()
    await editor.blur()
    await shot('permission-' + width)
    await button('permission.allow').click()
    assert.equal((await waitFor('permission')).body.decision, 'allowed')
    await button('permission.allow').waitFor({ state: 'hidden' })
    status = 'awaiting_input'
    change({ kind: 'question', id: 'which', status: 'pending', blocking: true, answers: {}, questions: [
      { id: 'format', header: 'Rapport', question: 'Quel format veux-tu pour le rapport ?', multiSelect: false,
        allowOther: true, secret: false, options: ['Markdown', 'Texte'].map(label => ({ label, description: '', preview: null })) },
    ] })
    const option = phone ? messages.getByText('Markdown', { exact: true }) : messages.locator('[data-choice]').first()
    await option.waitFor()
    if (!phone) {
      await editor.focus()
      await editor.press('ArrowUp')
      assert.equal(await option.evaluate(node => document.activeElement === node), true)
    }
    await option.click()
    await shot('question-' + width)
    await button('question.submit').click()
    assert.deepEqual((await waitFor('question')).body.answers, { format: ['Markdown'] })
    status = 'awaiting_input'
    change({ kind: 'plan', id: 'plan', status: 'pending', plan: '## Vérification\n\n1. Comparer les temps.\n2. Écrire le rapport.', followUpOptions: [], followUpMode: null })
    await button('plan.review.approve').click()
    assert.equal((await waitFor('plan')).body.decision, 'approved')
    status = 'awaiting_input'
    change({ kind: 'elicitation', id: 'mcp', status: 'pending', mode: 'form', serverName: 'Studio', message: 'Nom du fichier',
      fields: [{ kind: 'text', label: 'Nom court', required: true, name: 'name', description: null, format: null, minLength: null, maxLength: null, default: null }],
      content: {}, title: null, url: null })
    await messages.locator('.sg-request[data-awaiting] input').fill('rapport')
    await messages.getByRole('button', { name: t('elicitation.action.send'), exact: true }).click()
    assert.deepEqual((await waitFor('elicitation')).body.content, { name: 'rapport' })
    steer = false
    hostOnly = true
    change(message('links', 'assistant', '![Inerte](/api/never-here) ![Image](https://foreign.example/private) [Rapport](/tmp/host.md) [Session](session:same-id)'))
    await thread.getByText(t('machines.hostRequest', { name: link.name })).waitFor()
    assert.equal(await messages.locator('a, img, iframe, [data-sg-path]').count(), 0)
    if (!phone) {
      await editor.focus()
      await editor.press('ArrowUp')
      assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute('data-host-request')), true)
    }
    await editor.fill('Après le tour')
    assert.equal(await button('composer.steer.aria').count(), 0)
    await editor.clear()
    let poll
    if (phone) {
      rejectStop = true
      await button('composer.stop').click()
      await thread.getByText(t('machines.changedTurn')).waitFor()
      await button('composer.stop').click()
    } else {
      poll = await holdPoll('stop')
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')
    }
    await waitFor('stop')
    await button('composer.stop').waitFor({ state: 'hidden' })
    if (poll) assert.ok(!poll.overlapped, 'keep the in-flight answer instead of restarting the TLS connection on Stop')
    hostOnly = false
    // The local phone bar ignores a tap meant for Stop on its replacement for 450 ms.
    if (phone) await delay(500)
    // A failed transcription must not send even the part typed by hand.
    const writes = requests.length
    await editor.fill('On')
    await button('composer.dictate.start').click()
    await button('composer.dictate.stop').waitFor()
    await page.evaluate(() => { window.recognition.failure = 'network' })
    await button('composer.send.aria').click()
    await page.getByText(t('composer.dictate.browserFailed'), { exact: true }).waitFor()
    assert.equal(requests.length, writes)
    assert.equal(await editor.inputValue(), 'On')

    await button('composer.dictate.start').click()
    await button('composer.dictate.stop').waitFor()
    await page.evaluate(() => {
      window.recognition.hears('continu')
      window.recognition.finalWords = 'continue ?'
    })
    await page.waitForFunction(() => document.querySelector('[data-composer-input]')?.value === 'On continu')
    await shot('dictation-' + width)
    await button('composer.send.aria').click()
    await messages.getByText('On continue ?', { exact: true }).waitFor()
    assert.deepEqual(requests.slice(writes).map(row => row.text), ['On continue ?'])
    assert.equal(requests.filter(req => req.kind === 'stop').length, phone ? 2 : 1)
    await past.waitFor()
    if (phone) continue
    await button('composer.send.queue').waitFor()
    const before = accepted.size
    dropReceipt = true
    await editor.fill('Écris le bilan')
    await button('composer.send.queue').click()
    await thread.getByText('Écris le bilan', { exact: true }).waitFor()
    assert.equal(await editor.inputValue(), '')
    await editor.fill('Brouillon local à ce lien')
    for (let i = 0; i < 50 && !releaseSend; i++) await delay(10)
    const pending = requests.at(-1).clientMessageId
    accepted.delete(pending) // The host never received this one.
    releaseSend()
    await button('outbox.resend').waitFor()
    await page.reload()
    await button('outbox.resend').waitFor()
    await thread.getByText(t('machines.unconfirmed'), { exact: true }).waitFor()
    assert.ok(checked.includes(pending))
    assert.equal(requests.filter(req => req.text === 'Écris le bilan').length, 1)
    assert.ok(!await page.evaluate(() => JSON.stringify(localStorage).includes('Brouillon local à ce lien')))
    assert.equal(await editor.inputValue(), 'Brouillon local à ce lien')
    await button('outbox.resend').click()
    await button('queued.remove').waitFor()
    assert.equal(accepted.size, before + 1)
    assert.equal(requests.filter(req => req.text === 'Écris le bilan').length, 2)
    assert.equal(await thread.getByText('Écris le bilan', { exact: true }).count(), 1)
    assert.equal(await editor.inputValue(), 'Brouillon local à ce lien')
    await button('queued.remove').click()
    await button('queued.remove').waitFor({ state: 'hidden' })
    assert.equal(requests.filter(req => req.text === 'Écris le bilan').at(-1).clientMessageId, pending)

    // The host accepted this one but its response and the echo are missing.
    // Reloading before we see either must do no more than ask for a receipt.
    dropReceipt = true
    releaseSend = undefined
    await editor.fill('Envoi accepté mais réponse perdue')
    await button('composer.send.queue').click()
    for (let i = 0; i < 50 && !releaseSend; i++) await delay(10)
    const processed = requests.at(-1).clientMessageId
    await editor.fill('Brouillon local à ce lien')
    await page.reload()
    releaseSend()
    await editor.waitFor()
    for (let i = 0; i < 100 && !checked.includes(processed); i++) await delay(25)
    assert.ok(checked.includes(processed))
    await thread.getByText('Envoi accepté mais réponse perdue', { exact: true }).waitFor({ state: 'hidden' })
    assert.equal(requests.filter(req => req.clientMessageId === processed).length, 1)
    assert.equal(await editor.inputValue(), 'Brouillon local à ce lien')
    offline = true
    await thread.getByText(t('machines.recovering', { name: link.name })).waitFor()
    assert.ok(await button('composer.send.queue').isDisabled())
    await page.locator('[data-remote-column], .nav-column-head').first().waitFor()
    await page.getByRole('button', { name: t('machines.refresh'), exact: true }).first().click()
    await page.getByText(t('error.machine_offline')).first().waitFor()
    assert.equal(await editor.inputValue(), 'Brouillon local à ce lien')
    offline = false
    change(message('back', 'assistant', 'Retour après la coupure'))
    await button('machines.retry').first().click()
    await messages.getByText('Retour après la coupure').waitFor()
    assert.equal(await editor.inputValue(), 'Brouillon local à ce lien')
    denied = true
    await messages.waitFor({ state: 'hidden' })
    assert.equal(await editor.count(), 0)
    assert.ok(!(await thread.innerText()).includes('Retour après la coupure'))
  }
  begin()
  status = 'awaiting_input'
  queued = [{ queueId: 'private', text: 'Not for a reader', attachmentCount: 0 }]
  readOnly = true
  await page.reload()
  await messages.getByText('La fenêtre apparaît', { exact: true }).waitFor()
  await thread.getByText(t('machines.answerThere')).waitFor()
  await thread.getByText(t('machines.queued', { name: link.name })).waitFor()
  assert.ok(!(await thread.innerText()).includes('Not for a reader'))
  assert.equal(await messages.locator('[data-turn-activity] span').count(), 0)
  assert.equal(await messages.locator('[data-tool-id]').count(), 0)
  assert.equal(await editor.count(), 0)
  assert.equal(await button('composer.stop').count(), 0)
  readOnly = false
  let releaseCatalog
  holdCatalog = new Promise(resolve => { releaseCatalog = resolve })
  begin()
  status = 'idle'
  await page.reload()
  await editor.fill('Sans attendre les modèles')
  await button('composer.send.aria').click()
  assert.equal((await waitFor('send')).text, 'Sans attendre les modèles')
  releaseCatalog()
  await messages.getByText('Sans attendre les modèles', { exact: true }).waitFor()
  modelFallback = { from: 'Studio', to: 'Alternative', category: null, until: 'session' }
  cursor++
  await editor.click()
  await thread.locator('.composer-chip[data-stand-in]').waitFor()
  await page.setViewportSize({ width: 1440, height: 900 })
  const alternate = thread.locator('.composer-model[data-stand-in]')
  await alternate.waitFor()
  assert.match(await alternate.innerText(), /Alternative/)
  await alternate.click()
  await page.locator('[data-stand-in-notice]').getByRole('button', { name: t('composer.fallback.leave', { model: 'Studio' }) }).click()
  await waitFor('leaveFallback')
  await alternate.waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 375, height: 812 })
  assert.equal(commandLoads, 0)
  await editor.fill('/rev')
  const review = page.getByRole('option').filter({ hasText: 'Vérifier sur le Mac' })
  await review.waitFor()
  await shot('commands-375')
  // Assistive technology can activate the option without a pointer event.
  await review.evaluate(option => option.click())
  assert.equal(await editor.inputValue(), '/review ')
  await editor.fill('/compact')
  await thread.getByText(t('error.conversation_busy')).waitFor()
  await editor.press('Escape')
  await editor.press('Enter')
  assert.ok(requests.every(row => row.kind !== 'compact' && row.text !== '/compact'))
  status = 'idle'
  cursor++
  await thread.getByText(t('error.conversation_busy')).waitFor({ state: 'detached' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await editor.fill('/com')
  await page.getByRole('option').filter({ hasText: 'Résumer le contexte' }).waitFor()
  await shot('commands-1440')
  await editor.press('Tab')
  assert.equal(await editor.inputValue(), '/compact ')
  rejectCompact = true
  await editor.press('Enter')
  await thread.getByText(t('machines.changedTurn')).waitFor()
  assert.equal(await editor.inputValue(), '/compact ')
  await editor.press('Enter')
  await page.waitForFunction(() => document.querySelector('[data-remote-composer] textarea')?.value === '')
  assert.equal(requests.filter(row => row.kind === 'compact').length, 2)
  assert.ok(!requests.some(row => row.text === '/compact'))
  await page.setViewportSize({ width: 375, height: 812 })
  // Another device resolves a question and the CLI reuses its ID for a new one.
  // Never prefill its answer with words meant for the previous request.
  status = 'awaiting_input'
  const prompt = { kind: 'question', id: 'reused', status: 'pending', blocking: true, answers: {}, questions: [
    { id: 'name', header: 'Atelier', question: 'Quel nom ?', multiSelect: false, allowOther: true, secret: false, options: [] },
  ] }
  change(prompt)
  const field = messages.locator('.sg-request[data-awaiting] input')
  await field.fill('Réponse à la première question')
  change({ ...prompt, status: 'answered', answers: { name: ['Sur le Mac'] } })
  const second = { ...prompt, position: ++cursor, questions: [{ ...prompt.questions[0], question: 'Quel autre nom ?' }] }
  items.push(second)
  logs.push({ seq: ++cursor, row: second })
  await messages.getByText('Quel autre nom ?', { exact: true }).waitFor()
  assert.equal(await field.inputValue(), '')
  // Watching the live end and reading back are different gestures. New text must
  // respect both, including when returning from another screen.
  begin()
  for (let i = 0; i < 50; i++) change(message('line-' + i, i % 2 ? 'assistant' : 'user', 'Message numéro ' + i))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.reload()
  const atEnd = () => page.waitForFunction(() => {
    const box = document.querySelector('[data-thread-scroller]')
    return box && box.scrollHeight > 1600 && box.scrollHeight - box.scrollTop - box.clientHeight < 3
  })
  await messages.getByText('Message numéro 49', { exact: true }).waitFor()
  await atEnd()
  change(message('continue', 'assistant', '', 'Suite en cours'))
  await messages.getByText('Suite en cours', { exact: true }).waitFor()
  await atEnd()
  await messages.hover()
  await page.mouse.wheel(0, -1040)
  await page.waitForFunction(() => {
    const box = document.querySelector('[data-thread-scroller]')
    return box.scrollHeight - box.scrollTop - box.clientHeight > 850
  })
  const reading = () => messages.evaluate(box => {
    const top = box.getBoundingClientRect().top
    const row = [...box.querySelectorAll('[data-seq]')].find(node => node.getBoundingClientRect().bottom > top)
    return { seq: row.dataset.seq, y: Math.round(row.getBoundingClientRect().top - top) }
  })
  const place = await reading()
  change(message('continue', 'assistant', 'Suite terminée. '.repeat(320)))
  await messages.getByText(/^Suite terminée/).first().waitFor()
  await delay(450)
  assert.deepEqual(await reading(), place, 'streaming preserves the reader’s place')
  await page.reload()
  await messages.getByText(/^Suite terminée/).first().waitFor()
  await page.evaluate(() => document.fonts.ready)
  await delay(220)
  const restored = await reading()
  assert.equal(restored.seq, place.seq, 'reopen at the message that was being read')
  assert.ok(Math.abs(restored.y - place.y) < 3, 'restore the exact offset in the message')
  const map = thread.getByRole('navigation', { name: t('minimap.nav.label') })
  const firstTurn = map.getByRole('button').first()
  assert.ok((await firstTurn.boundingBox()).height >= 24)
  await firstTurn.click()
  const atTop = async text => page.waitForFunction(node => {
    const top = node.getBoundingClientRect().top - node.closest('[data-thread-scroller]').getBoundingClientRect().top
    return top >= 0 && top < 60
  }, await messages.getByText(text, { exact: true }).elementHandle())
  await atTop('Est-ce que la version Intel démarre aussi sur ce Mac ?')
  await thread.locator('[data-toolbar-more]').click()
  await page.locator('[data-more-entry=turns]').click()
  const pick = page.getByPlaceholder(t('turns.search'))
  await pick.fill('Message numéro 36')
  await page.locator('.set-opt').filter({ hasText: 'Message numéro 36' }).first().click()
  await pick.waitFor({ state: 'hidden' })
  await atTop('Message numéro 36')
  await editor.fill('Envoie la suite')
  await button('composer.send.queue').click()
  await button('queued.remove').waitFor()
  await atEnd()
  assert.deepEqual(leaked, [])
  assert.deepEqual(stack.errors, [])
  console.log('machine-turn: OK')
} catch (error) {
  if (await page.locator('details > pre').count()) console.error((await page.locator('details > pre').allTextContents()).join('\n').slice(-2000))
  console.error(stack.errors, (await page.locator('body').innerText()).slice(-980))
  if (shots) await page.screenshot({ path: join(shots, 'failure.png') })
  throw error
} finally {
  await stack.stop()
}
