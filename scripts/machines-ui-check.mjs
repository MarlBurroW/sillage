import assert from 'node:assert/strict'
import { fakeDictation } from './checks/fake-dictation.mjs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { disabledAgents, startStack, t } from './checks/harness.mjs'

// Real settings, project navigation and account. A simulated remote makes sends safe even on machines with paid CLIs.
const config = disabledAgents('claude', 'codex', 'opencode', 'grok', 'antigravity', 'copilot')
// Bundle once to avoid fetching Vite's entire module graph on every navigation.
const stack = await startStack({ web: 'build', config })
const shots = process.env.MACHINE_SHOTS
const link = { pins: null, id: '60c94d3b-b506-4d03-a0cc-b4da80739d9e', name: 'Mac du studio', origin: 'https://mac.example.ts.net', project: null, writable: true }
const row = { id: 'thread', origin: { transport: 'mcp' }, projectId: 'nimbus', title: 'Vérifier le démarrage sur macOS', agent: 'codex', status: 'idle', updatedAt: Date.now() - 150_000, tree: { state: 'dirty', branch: 'fix/desktop' } }
const require = createRequire(new URL('../apps/server/package.json', import.meta.url))
const { tsImport } = await import(require.resolve('tsx/esm/api'))
const { DEFAULT_CONFIGS, defaultConfigFor } = await tsImport(require.resolve('@sillage/protocol'), import.meta.url)
const catalog = {
  models: ['Base', 'Studio'].map((value, i) => ({
    value, displayName: value, description: '', isDefault: i === 0, hint: null, supportsFastMode: false,
    efforts: ['medium', 'high'].map(level => ({ value: level, label: level, hint: null })), defaultEffort: 'medium',
  })),
  modes: [], outputStyles: [], account: null, fastMode: null, agents: [], fetchedAt: 1,
}
const added = { agent: 'acp-editor', label: 'Studio editor' }
const addedOptions = [{
  id: 'mode', role: 'mode', name: 'Mode', type: 'select', current: 'read', source: 'config', description: null,
  choices: ['read', 'edit'].map(value => ({ value, name: 'Studio ' + value, description: null, group: null })),
}]
const listing = {
  version: 1, composer: 1, sessions: [row], writable: true, personal: true, more: false,
  projects: [{ id: 'nimbus', name: 'Nimbus', color: '#307EA5' }, { id: 'studio', name: 'Affiches du studio', color: '#9a5c31' }],
  agents: ['codex', 'claude', 'opencode', added.agent], customAgents: [added],
}
const { page, context } = stack
const button = key => page.getByRole('button', { name: t(key), exact: true })
const shot = async name => {
  await page.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations === 1).map(a => a.finished.catch(() => {}))))
  if (shots) await page.screenshot({ path: join(shots, name + '.png') })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
}
page.setDefaultTimeout(15_000)
try {
  if (shots) await mkdir(shots, { recursive: true })
  const info = await context.request.get('/api/machines')
  assert.equal(info.status(), 200)
  assert.deepEqual((await info.json()).links, [])
  assert.equal((await context.request.post('/api/machine/v1/activity', { data: { action: 'list' } })).status(), 401)
  const sent = []
  let lostLaunch = false
  let discussions = false
  const links = [link]
  let linked = false
  let offline = false
  let noCatalog = false
  let legacy = false
  let intermediate = false
  let readonly = false
  let holdUsage
  let holdAccount
  let oldComposer = false
  let trees = [{ id: 'release', name: 'release-branch' }]
  const topics = [{ id: 'print', name: 'Impression', color: '#b28921' }]
  let lan = null
  let previewNeedsTerminal = false
  const requests = []
  const approvals = []
  const pair = { id: '60c94d3b-b506-4d03-a0cc-b4da80739d9e', address: '192.168.201.1',
    expiresAt: Date.now() + 180_000, verification: 'ABCD 1234 F01E' }
  await fakeDictation(page, true)
  await page.route('**/api/machines', route => route.fulfill({ json: {
    origin: 'https://studio.example.org', lan, links: linked ? links : [], grants: [], previewNeedsTerminal,
  } }))
  await page.route('**/api/machines/discover', route => route.fulfill({ json: [{ name: 'studio', address: pair.address }] }))
  await page.route('**/api/machines/pair', route => {
    requests.push(route.request().postDataJSON())
    return route.fulfill({ json: pair })
  })
  await page.route('**/api/machines/pair/*', route => route.fulfill({ json: { id: link.id } }))
  await page.route('**/api/machines/requests/*', route => {
    approvals.push(route.request().postDataJSON())
    lan.requests = []
    return route.fulfill({ status: 204 })
  })
  await page.route('**/api/machines/connect', route => {
    linked = true
    return route.fulfill({ json: { id: link.id } })
  })
  const actions = []
  const localTrees = []
  page.on('request', request => {
    if (request.method() === 'POST' && /\/api\/projects\/[^/]+\/worktrees$/.test(request.url())) localTrees.push(request.url())
  })
  let current = DEFAULT_CONFIGS.codex
  let revision = 1
  const stamp = () => String(revision).padStart(64, '0')
  const root = '/machines/' + link.id + '/p/nimbus'
  const mark = (phone, path = root) => page.locator('[' + (phone ? 'data-project-mark' : 'data-nav-space') + '="remote:' + path + '"]')
  const slot = page.locator('[data-remote-session="thread"]')
  await page.route('**/api/machines/links/*/address', route => {
    assert.equal(route.request().method(), 'PUT')
    const { address } = route.request().postDataJSON()
    if (address !== 'studio.local') return route.fulfill({ status: 409, json: { error: { code: 'machine_offline', message: 'Unreachable' } } })
    link.origin = 'https://192.168.201.4:17319'
    return route.fulfill({ status: 204 })
  })
  await page.route('**/api/machines/links/*/pins', route => {
    assert.equal(route.request().method(), 'PUT')
    link.pins = route.request().postDataJSON()
    return route.fulfill({ status: 204 })
  })
  await page.route('**/api/machines/links/*', async route => {
    if (offline) return route.fulfill({ status: 409, json: { error: { code: 'machine_denied', message: 'Denied' } } })
    const body = route.request().postDataJSON()
    actions.push(body)
    if (body.action === 'list') {
      const sessions = body.catalog ? [] : body.projectId === 'nimbus' ? listing.sessions
        : body.projectId === null ? [{ ...row, projectId: null }] : []
      return route.fulfill({ json: { ...listing, composer: legacy ? undefined : 1, sessions, writable: !readonly,
        access: legacy || readonly || oldComposer ? [] : ['worktrees', 'git', 'organize'],
        personalDraft: discussions ? 1 : undefined,
        draft: legacy || readonly || oldComposer ? undefined : 1, receipts: legacy || readonly || oldComposer ? undefined : 1 } })
    }
    if (body.action === 'topics') {
      assert.equal(body.projectId, 'nimbus')
      assert.equal(body.request.kind, 'create')
      const topic = { id: 'topic-' + topics.length, name: body.request.name, color: '#b28921' }
      const result = topics.some(row => row.name === topic.name) ? { kind: 'duplicate' } : { kind: 'created', topic }
      if (result.kind === 'created') topics.unshift(topic)
      return route.fulfill({ json: { projectId: body.projectId, result } })
    }
    if (body.action === 'worktree') {
      assert.ok(!readonly && !legacy && !oldComposer)
      const { projectId, name } = body
      const result = name === 'busy' ? { kind: 'error', code: 'failed' } : { kind: 'created', id: 'tree-' + name.split('/').at(-1) }
      if (result.kind === 'created') trees.push({ id: result.id, name })
      return route.fulfill({ json: { projectId, name, result } })
    }
    if (body.action === 'receipt') {
      assert.equal(body.id, null)
      const received = sent.find(request => request.clientMessageId === body.clientMessageId)
      if (received) assert.equal(received.projectId, body.projectId)
      return route.fulfill({ json: { receivedIn: received ? row.id : null, projectId: body.projectId, clientMessageId: body.clientMessageId } })
    }
    if (body.action === 'draft' || body.action === 'usage') {
      assert.ok(!readonly && !legacy && !oldComposer)
      const { projectId, agent, account } = body
      if (body.action === 'draft') return route.fulfill({ json: {
        projectId, ...(projectId ? { worktrees: trees, topics, treeBase: 'main', newTopic: 1 } : { worktrees: [], topics: [] }),
        agents: listing.agents.map(name => ({
          agent: name, installed: name !== 'opencode', version: '2.0.1', lastUsed: name === 'codex' ? row.updatedAt : null,
        })),
      } })
      assert.ok(['claude', 'codex'].includes(agent) && !body.refresh)
      assert.notEqual(account, 'removed', 'API keys have no quota')
      const data = { projectId, account, agent, usage: {
        agent, plan: account ? 'Enterprise development plan for the whole platform team' : 'Pro',
        credits: null, limitsAvailable: true, fetchedAt: Date.now(),
        windows: [
          { id: 'five_hour', label: '5 h', utilization: account ? 0.21 : 0.87, resetsAt: Date.now() + 1800_000 },
          ...(account ? [{ id: 'extended', label: 'Extended development requests over the last seven days', utilization: 0.12, resetsAt: null }] : []),
        ],
      } }
      if (holdUsage && !account) return holdUsage.then(() => route.fulfill({ json: data }))
      return route.fulfill({ json: data })
    }
    if (body.action !== 'settings' && body.projectId !== null) assert.equal(body.projectId, 'nimbus')
    if (body.action === 'thread' && body.projectId === null) return route.fulfill({ json: {
      session: { ...row, projectId: null }, revision: stamp(), writable: !readonly, pending: false, before: null, messages: [],
    } })
    if (body.action === 'thread') return route.fulfill({ json: {
      revision: readonly || legacy ? undefined : stamp(), session: readonly ? { ...row, status: 'running' } : row, writable: !readonly, pending: readonly, before: null, messages: [
      { role: 'user', text: 'Peux-tu ouvrir la version Intel ?', seq: 1 },
      { role: 'assistant', text: 'La fenêtre s’ouvre sur le Mac. Les trois projets sont visibles.', seq: 2 },
    ] } })
    if (body.action === 'commands') {
      assert.equal(body.sessionId, null)
      assert.equal(body.agent, 'codex')
      return route.fulfill({ json: { ...body, more: false, commands: [
        { name: 'review', description: 'Contrôler le projet', argumentHint: '', aliases: [] },
        { name: 'compact', description: 'Résumer le contexte', argumentHint: '', aliases: [] },
      ] } })
    }
    if (body.action === 'settings' || body.action === 'configure') {
      assert.equal(readonly, false)
      assert.equal(legacy, false)
      if (body.refresh) noCatalog = false
      const sample = intermediate && body.refresh && body.id
      if (body.account === 'extra' && holdAccount) await holdAccount
      if (body.account === 'removed') {
        return route.fulfill({ status: 409, json: { error: { code: 'machine_refused', message: 'Account removed' } } })
      }
      if (body.action === 'configure') {
        assert.equal(body.revision, stamp())
        assert.equal(body.id, row.id)
        assert.equal(body.agent, 'codex')
        current = { ...current, ...body.changes }
        revision++
      }
      return route.fulfill({ json: {
        config: sample ? { ...current, model: 'Base' } : body.id ? current : defaultConfigFor(body.agent),
        applied: null, revision: sample ? 'f'.repeat(64) : stamp(),
        projectId: body.projectId, sessionId: body.id ?? null, catalog: noCatalog ? null : body.agent === added.agent ? { ...catalog, options: addedOptions } : catalog,
        draftCommands: body.id || !body.projectId ? undefined : { skillsAsCommands: false },
        accounts: body.agent === 'claude' ? [
          { id: 'extra', label: 'Production', quota: 'turn' }, { id: 'removed', label: 'Studio account', quota: null },
        ] : [], catalogAccount: body.account ?? null,
        sandbox: null, servers: [], libraryAvailable: true, sillageAvailable: true,
      } })
    }
    if (body.action === 'launchIn' && body.worktreeId && !trees.some(tree => tree.id === body.worktreeId)) {
      return route.fulfill({ status: 409, json: { error: { code: 'machine_refused', message: 'Worktree gone' } } })
    }
    if (body.action === 'launch' && body.revision !== stamp()) {
      return route.fulfill({ status: 409, json: { error: { code: 'machine_refused', message: 'Configuration changed' } } })
    }
    sent.push(body)
    if (lostLaunch && body.action === 'launchIn') {
      lostLaunch = false
      return route.abort('failed')
    }
    return route.fulfill({ json: { id: row.id } })
  })
  await page.goto('/settings/machines')
  await button('machines.connect').click()
  await page.locator('input[type=password]').fill('sample')
  await page.getByRole('dialog').getByRole('button', { name: t('machines.connect') }).click()
  await button('machines.view').waitFor()
  const toggle = page.getByRole('switch', { name: t('machines.show') })
  if (!await toggle.isChecked()) {
    const saved = page.waitForResponse(r => r.url().endsWith('/api/me/settings') && r.request().method() === 'PATCH')
    await toggle.click()
    assert.ok((await saved).ok())
  }
  for (const [name, viewport] of [['desk', { width: 1440, height: 900 }], ['phone', { width: 360, height: 800 }]]) {
    await page.setViewportSize(viewport)
    await page.goto('/settings/machines')
    await button('machines.view').waitFor()
    await shot(name + '-settings')
    const phone = name === 'phone'
    row.origin.transport = phone ? 'rest' : 'mcp'
    actions.length = 0
    current = DEFAULT_CONFIGS.codex
    await page.goto(phone ? '/projects' : '/wall')
    await mark(phone).waitFor()
    if (!phone) {
      const studio = mark(false, root.replace('/p/nimbus', '/p/studio'))
      assert.match(await studio.getAttribute('aria-label'), /Affiches du studio — AD/)
    }
    assert.ok((await mark(phone).getAttribute('aria-label')).includes(link.name))
    assert.ok(actions.some(body => body.catalog))
    assert.ok(actions.every(body => body.catalog), 'no session titles fetched before opening a project')
    await shot(name + '-projects')
    await page.locator(phone ? '[data-add-project]' : '[data-nav-add-project]').click()
    const choice = page.locator('[data-remote-choice="' + root + '"]')
    await choice.waitFor()
    await shot(name + '-picker')
    const pin = choice.locator('[data-rail-toggle]')
    await pin.click()
    await mark(phone).waitFor({ state: 'detached' })
    assert.deepEqual(link.pins, ['studio'])
    await pin.click()
    await mark(phone).waitFor()
    if (!phone) {
      const studio = mark(false, root.replace('/p/nimbus', '/p/studio'))
      assert.match(await studio.getAttribute('aria-label'), /Affiches du studio — AD/)
    }
    assert.ok(link.pins.includes('nimbus'))
    const search = page.getByPlaceholder(t('shell.switcher.search'))
    await search.fill('Mac du studio')
    assert.equal(await page.locator('[data-remote-choice]').count(), 2)
    await search.press('Escape')
    await page.keyboard.press('Escape')
    await choice.waitFor({ state: 'hidden' })
    await mark(phone).click()
    await slot.waitFor()
    const badge = slot.locator(`[data-session-origin="${row.origin.transport}"]`)
    assert.equal(await badge.innerText(), t(phone ? 'sessionRows.badge.api' : 'sessionRows.badge.mcp'))
    assert.ok(await badge.isVisible(), 'remote origin stays visible beside the worktree without a hover')
    if (phone) {
      const title = await page.locator('.screen-bar-large').boundingBox()
      const host = await page.locator('[data-remote-host]').boundingBox()
      assert.ok(title && host && host.y >= title.y + title.height, 'the machine name clears the large title')
    }
    await shot(name + '-list')
    if (phone) await slot.getByRole('link').click()
    await page.getByText('Peux-tu ouvrir la version Intel ?').waitFor()
    assert.equal(new URL(page.url()).pathname, root + '/c/thread')
    assert.equal(await page.getByRole('dialog').count(), 0)
    assert.equal(await page.getByText(t('machines.authorized'), { exact: true }).count(), 0)
    await page.locator('[data-remote-thread]').getByRole('img', { name: 'Codex' }).first().waitFor()
    const picker = page.locator('[data-remote-settings]').getByRole('button', { name: /Base|Studio/ }).first()
    const closePicker = async () => {
      if (phone) await button('composer.settings.done').click()
      else await page.keyboard.press('Escape')
      await page.getByRole('dialog').last().waitFor({ state: 'hidden' })
      // The phone releases the sheet’s history entry after the closing gesture.
      // A Back pressed before that pop would only consume the sheet’s entry.
      if (phone) await page.waitForFunction(() => !history.state?.sg?.depth)
    }
    await picker.waitFor()
    await shot(name + '-thread')
    await picker.click()
    await page.getByRole('dialog').getByRole('radio', { name: /^Studio/ }).click()
    await page.getByRole('radio', { name: /^Studio/, checked: true }).waitFor()
    await closePicker()
    await page.locator('[data-remote-settings]').getByRole('button', { name: /Studio/ }).waitFor()
    assert.equal(current.model, 'Studio')
    assert.ok(actions.find(body => body.action === 'configure' && body.changes.model === 'Studio'))
    if (!phone) {
      // The target went from Studio to Base and back between thread polls. A catalog
      // refresh alone observed Base. The next poll must restore Studio without a reload.
      intermediate = true
      await picker.click()
      await page.getByRole('button', { name: t('composer.setting.refresh', { setting: t('composer.setting.model') }) }).click()
      await page.getByRole('radio', { name: /^Base/, checked: true }).waitFor()
      intermediate = false
      await page.getByRole('radio', { name: /^Studio/, checked: true }).waitFor()
      await closePicker()
    }
    const bounds = await button('machines.send').boundingBox()
    assert.ok(bounds && bounds.y + bounds.height <= viewport.height, 'the send button fits above the bottom edge')
    const message = page.getByRole('textbox', { name: t('machines.message', { name: link.name }) })
    await message.fill('Test ' + name)
    const back = () => page.locator('[data-remote-thread] [data-back]').click()
    if (phone) {
      await back()
      await page.locator('[data-tab="activity"]').click()
      await page.waitForURL('**/wall')
      await page.locator('[data-tab="projects"]').click()
      await page.waitForURL('**/p/nimbus')
      await slot.getByRole('link').click()
    } else {
      await page.keyboard.press('Control+k')
      const palette = page.getByRole('dialog').last()
      await palette.getByRole('combobox').fill('Affiches')
      await palette.locator('[role=option][data-kind=project]').filter({ hasText: 'Affiches' }).first().click()
      await page.waitForURL('**/studio/new')
      assert.equal(await message.inputValue(), '')
      await mark(false).click()
    }
    await page.waitForURL('**/nimbus/c/thread')
    assert.equal(await message.inputValue(), 'Test ' + name, 'each destination has a separate draft')
    await button('machines.send').click()
    await page.waitForFunction(() => [...document.querySelectorAll('textarea')].every(node => !node.value.startsWith('Test ')))
    assert.equal(sent.at(-1).text, 'Test ' + name)
    assert.equal(sent.at(-1).action, 'send')
    if (phone) assert.ok(!actions.some(body => body.action === 'usage' || body.action === 'draft'), 'an open conversation needs no draft information')
    const gate = Promise.withResolvers()
    holdUsage = gate.promise
    assert.ok(sent.at(-1).clientMessageId)
    if (phone) {
      await back()
      await page.locator('a[href="' + root + '/new"]').first().click()
    } else {
      await page.keyboard.press('Control+Shift+o')
      await page.waitForURL('**/p/nimbus/new')
    }
    const agents = page.locator('[data-start-agents]')
    const choose = async agent => {
      if (phone) {
        await page.locator('[data-draft-chip="agent"]').click()
        await page.locator('[data-draft-sheet="agent"] [role=radio][data-choice="' + agent + '"]').click()
        await page.waitForFunction(() => !history.state?.sg?.depth)
      } else {
        await agents.locator('[data-choice="' + agent + '"]').click()
      }
    }
    await page.locator(phone ? '[data-draft-chip="model"]' : '.start-column [data-model-key]').waitFor()
    if (phone) assert.match(await page.locator('[data-draft-chip="agent"]').innerText(), /Codex/)
    else {
      assert.equal(await agents.locator('[aria-checked="true"]').getAttribute('data-choice'), 'codex')
      assert.equal(await agents.locator('[data-choice="opencode"]').count(), 0, 'not installed')
    }
    const commandCount = actions.filter(row => row.action === 'commands').length
    await message.fill('/')
    const review = page.getByRole('option').filter({ hasText: 'Contrôler le projet' })
    await review.waitFor()
    assert.equal(await page.getByRole('option').filter({ hasText: 'Résumer le contexte' }).count(), 0)
    if (phone) await review.click()
    else await message.press('Enter')
    assert.equal(await message.inputValue(), '/review ')
    assert.equal(actions.filter(row => row.action === 'commands').length, commandCount + 1)
    await message.fill('Ready before the quotas')
    assert.ok(await button('machines.start').isEnabled(), 'a slow quota cannot hold up the first message')
    holdUsage = null
    gate.resolve()
    const glance = page.locator(phone ? '[data-account-glance]' : '.start-account').first()
    await glance.getByText(/87/).first().waitFor()
    const reading = Promise.withResolvers()
    if (!phone) holdUsage = reading.promise
    await choose('claude')
    if (!phone) {
      await page.locator('.start-account[data-choice="cli"]').focus()
      holdUsage = null
      reading.resolve()
    }
    await glance.getByText(/87/).first().waitFor()
    if (phone) {
      await glance.click()
      const card = page.locator('[data-draft-sheet="account"] [role=radio]').filter({ hasText: 'Production' })
      await card.getByText(/21/).first().waitFor()
      assert.ok(await card.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'the plan stays inside its account')
      await card.click()
      await page.waitForFunction(() => !history.state?.sg?.depth)
    } else {
      // Quotas appearing and account-specific catalogs loading must not unmount the
      // focused radio. A fast change of mind supersedes a slow catalog.
      const focused = value => page.locator('.start-account[data-choice="' + value + '"][aria-checked=true]:focus')
      await focused('cli').waitFor()
      const catalogGate = Promise.withResolvers()
      holdAccount = catalogGate.promise
      const pending = page.waitForRequest(request => request.url().endsWith('/api/machines/links/' + link.id)
        && request.postDataJSON()?.account === 'extra' && request.postDataJSON()?.action === 'settings')
      await page.keyboard.press('ArrowRight')
      await pending
      await focused('extra').waitFor()
      assert.ok(await button('machines.start').isDisabled())
      await page.keyboard.press('Home')
      await focused('cli').waitFor()
      holdAccount = null
      catalogGate.resolve()
      await button('machines.start').and(page.locator(':enabled')).waitFor()
      await page.keyboard.press('ArrowRight')
      await focused('extra').waitFor()
    }
    await page.waitForFunction(() => document.querySelector('[data-account-glance], .start-account[aria-checked=true]')?.textContent.includes('21'))
    assert.ok(await page.locator('[data-account-glance], .start-account[aria-checked=true]').first()
      .evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'even a long window fits its quota')
    await button('machines.start').and(page.locator(':enabled')).waitFor()
    assert.ok(actions.some(body => body.action === 'settings' && body.account === 'extra'))
    assert.equal(await message.inputValue(), 'Ready before the quotas')
    await shot(name + '-quotas')
    if (phone) {
      await page.locator('[data-draft-chip="model"]').press('Enter')
      await page.locator('[data-draft-sheet="model"]').waitFor()
      await page.keyboard.press('Escape')
      await page.locator('[data-draft-chip="model"]:focus').waitFor()
      await page.waitForFunction(() => !history.state?.sg?.depth)
    }
    await picker.click()
    await page.getByRole('dialog').getByRole('radio', { name: /^Studio/ }).click()
    await page.getByRole('slider').press('End')
    await shot(name + '-models')
    if (!phone) {
      await page.keyboard.press('Escape')
      await page.locator('[data-remote-settings] [data-settings-key]').click()
    }
    await shot(name + '-options')
    await page.getByRole('dialog').getByText(t('composer.setting.budget'), { exact: true }).click()
    await page.getByRole('radio', { name: t('composer.budget.amount', { amount: 5 }), exact: true }).click()
    if (!phone) await page.keyboard.press('Escape') // From the budget choices to the settings list.
    await closePicker()
    await choose('codex')
    await page.locator('[data-remote-settings] button').filter({ hasText: 'Base' }).first().waitFor()
    await choose('claude')
    await page.locator('[data-remote-settings] button').filter({ hasText: 'Studio' }).first().waitFor()
    // Dictation in a draft uses the client's recognition and preserves the
    // target model, account and worktree that were chosen around it.
    await message.fill('Start')
    await button('composer.dictate.start').click()
    await button('composer.dictate.stop').waitFor()
    await page.evaluate(({ name, phone }) => {
      const mic = window.recognition
      mic.hears(name)
      if (!phone) mic.hold = new Promise(resolve => { mic.release = resolve })
    }, { name, phone })
    await button('composer.dictate.stop').click()
    const silent = page.locator(`button[aria-label="${t('composer.dictate.start')}"][aria-busy=false]`)
    if (phone) await silent.waitFor()
    assert.equal(await message.inputValue(), 'Start ' + name)
    const pickPlace = async (chip, selector, name) => {
      if (phone) {
        await page.locator('[data-draft-chip="' + chip + '"]').click()
        await page.locator('[data-draft-sheet="' + chip + '"]').getByText(name, { exact: true }).click()
        await page.waitForFunction(() => !history.state?.sg?.depth)
      } else {
        await page.locator(selector).click()
        if (chip === 'topic') {
          // A late transcript should not claim focus back from the open list.
          await page.locator('[role="listbox"] [role="option"]:focus').waitFor()
          await page.evaluate(() => window.recognition.release())
          await silent.waitFor()
        }
        await page.getByText(name, { exact: true }).last().click()
      }
    }
    await pickPlace('topic', '[data-start-topic]', 'Impression')
    await pickPlace('worktree', '[data-start-tree]', 'release-branch')
    if (phone) {
      // A workspace panel makes the draft a flex item. Only its strip of choices can scroll sideways.
      const bounds = await button('machines.start').boundingBox()
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= viewport.width)
      assert.equal(await page.locator('[data-draft-screen]').evaluate(node => node.clientWidth), viewport.width)
    }
    await shot(name + '-new')
    const pickTopic = page.locator(phone ? '[data-draft-chip="topic"]' : '[data-start-topic]')
    await pickTopic.click()
    await page.getByText(t('shell.topics.newFor'), { exact: true }).last().click()
    const topicName = page.getByLabel(t('draft.topic.name'), { exact: true })
    await topicName.fill('Impression')
    await button('draft.topic.create').click()
    await page.getByText(t('machines.topics.duplicate')).waitFor()
    await topicName.fill('Livraison ' + name)
    await shot(name + '-topic')
    await button('draft.topic.create').click()
    await pickTopic.filter({ hasText: 'Livraison ' + name }).waitFor()
    if (phone) await page.waitForFunction(() => !history.state?.sg?.depth)
    assert.equal(await message.inputValue(), 'Start ' + name)
    const pickTree = page.locator(phone ? '[data-draft-chip="worktree"]' : '[data-start-tree]')
    await pickTree.click()
    await page.getByText(t('worktree.new'), { exact: true }).last().click()
    const branch = page.getByPlaceholder(t('worktree.branch.placeholder'))
    const base = page.getByPlaceholder('main', { exact: true })
    const countTrees = () => actions.filter(body => body.action === 'worktree').length
    const beforeTrees = countTrees()
    await branch.fill('../other')
    await button('worktree.create.action').click()
    await page.getByText(t('machines.trees.invalid')).waitFor()
    assert.equal(countTrees(), beforeTrees)
    await branch.fill('busy')
    await button('worktree.create.action').click()
    await page.getByText(t('machines.trees.failed')).waitFor()
    assert.equal(await branch.inputValue(), 'busy')
    await branch.fill('feat/' + name)
    assert.equal(await page.getByText(t('machines.trees.failed')).count(), 0)
    if (phone) await base.fill('release')
    await shot(name + '-worktree')
    await button('worktree.create.action').click()
    await pickTree.filter({ hasText: 'feat/' + name }).waitFor()
    if (phone) await page.waitForFunction(() => !history.state?.sg?.depth)
    assert.equal(countTrees(), beforeTrees + 2)
    assert.deepEqual(actions.find(body => body.action === 'worktree' && body.name === 'feat/' + name),
      { action: 'worktree', projectId: 'nimbus', name: 'feat/' + name, baseRef: phone ? 'release' : 'main' })
    assert.deepEqual(localTrees, [])
    if (phone) {
      await page.setViewportSize({ width: 667, height: 375 })
      const host = await page.getByText(t('machines.projectOn', { name: 'Nimbus', machine: link.name }), { exact: true }).first().boundingBox()
      const start = await button('machines.start').boundingBox()
      assert.ok(host && start && host.width >= 60 && host.y + host.height < start.y && start.y + start.height <= 375)
      await shot('phone-landscape')
      await page.setViewportSize(viewport)
    }
    await page.reload()
    await page.locator('[data-remote-settings] button').filter({ hasText: 'Studio' }).first().waitFor()
    assert.equal(await message.inputValue(), 'Start ' + name)
    const launches = sent.length
    lostLaunch = !phone
    await button('machines.start').click()
    await page.getByText('Peux-tu ouvrir la version Intel ?').waitFor()
    assert.equal(sent.length, launches + 1)
    if (!phone) assert.equal(actions.filter(request => request.action === 'receipt' && request.clientMessageId === sent.at(-1).clientMessageId).length, 1)
    assert.equal(sent.at(-1).action, 'launchIn')
    assert.equal(sent.at(-1).worktreeId, 'tree-' + name)
    assert.equal(sent.at(-1).topicId, topics.find(topic => topic.name === 'Livraison ' + name).id)
    assert.equal(sent.at(-1).projectId, 'nimbus')
    assert.equal(sent.at(-1).agent, 'claude')
    assert.deepEqual(sent.at(-1).changes, { account: 'extra', model: 'Studio', effort: 'high', maxBudgetUsd: 5 })
    offline = true
    if (phone) await page.reload()
    else await button('machines.refresh').first().click()
    await page.getByText(t('error.machine_denied')).first().waitFor()
    await page.getByText(row.title, { exact: true }).first().waitFor({ state: 'detached' })
    offline = false
    readonly = true
    await page.reload()
    await page.getByText('Peux-tu ouvrir la version Intel ?').waitFor()
    await page.locator('[data-remote-thread]').getByText(t('machines.authorized'), { exact: true }).waitFor()
    assert.equal(await message.count(), 0)
    await page.locator('[data-turn-activity]').getByText(t('machines.working', { name: link.name })).waitFor()
    await page.getByText(t('machines.queued', { name: link.name })).waitFor()
    await shot(name + '-readonly')
    if (!phone) {
      await page.keyboard.press('Control+Shift+o')
      assert.equal(new URL(page.url()).pathname, root + '/c/thread')
    }
    offline = true
    await page.getByText(t('error.machine_denied')).first().waitFor()
    await page.getByText('Peux-tu ouvrir la version Intel ?').waitFor({ state: 'detached' })
    assert.equal(await page.locator('[data-remote-thread]').getByText(row.title, { exact: true }).count(), 0)
    // The catalog normally refreshes only every 45 seconds. A refusal checks it straight away.
    if (phone) await back()
    await mark(phone).waitFor({ state: 'detached', timeout: 5000 })
    await slot.waitFor({ state: 'detached', timeout: 5000 })
    assert.equal(await page.locator('a[href="' + root + '/new"]').count(), 0)
    offline = false
    readonly = false

    previewNeedsTerminal = phone
    const https = link.origin
    link.origin = 'https://192.168.201.1:17319'
    lan = { address: '192.168.201.2', addresses: ['192.168.201.2'], active: true, requests: [pair] }
    await page.goto('/settings/machines')
    await button('machines.view').click()
    await page.getByRole('button', { name: /192\.168\.201\.1/ }).click()
    const repair = page.getByRole('textbox', { name: t('machines.host') })
    assert.equal(await repair.inputValue(), '192.168.201.1')
    await repair.fill('unreachable.local')
    await button('machines.testAddress').click()
    await page.getByText(t('error.machine_offline'), { exact: true }).waitFor()
    assert.equal(link.origin, 'https://192.168.201.1:17319')
    await repair.fill('studio.local')
    await button('machines.testAddress').click()
    await page.getByRole('button', { name: /192\.168\.201\.4/ }).waitFor()
    await shot(name + '-relocated')
    await page.keyboard.press('Escape')
    link.origin = https
    await button('machines.connect').click()
    await page.getByRole('combobox', { name: t('machines.nearby') }).click()
    if (name === 'desk') {
      await page.getByRole('option', { name: /studio/ }).click()
    } else {
      await page.getByRole('option', { name: t('machines.manual') }).click()
      await page.getByRole('textbox', { name: t('machines.host') }).fill('studio.local')
    }
    await button('machines.request').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText(pair.verification).waitFor()
    assert.equal(requests.at(-1).address, name === 'desk' ? pair.address : 'studio.local')
    assert.ok(await button('machines.finish').isDisabled())
    await shot(name + '-pair')
    const match = page.getByRole('checkbox', { name: t('machines.match') })
    await match.click()
    await button('machines.finish').click()
    await dialog.waitFor({ state: 'hidden' })
    await page.getByRole('tab', { name: t('machines.grants') }).click()
    await button('machines.verify').click()
    await dialog.getByText(pair.verification).waitFor()
    assert.ok(await button('machines.approve').isDisabled())
    const write = page.getByRole('checkbox', { name: t('machines.write') })
    const files = page.getByRole('checkbox', { name: t('machines.files.share') })
    assert.equal(await write.isChecked(), false)
    const right = key => dialog.getByRole('checkbox', { name: t('machines.workspace.' + key), exact: true })
    const preview = dialog.getByRole('checkbox', { name: t(phone ? 'machines.workspace.previewLinked' : 'panel.tab.preview'), exact: true })
    assert.equal(await files.isChecked(), false)
    assert.equal(await right('gitView').isChecked(), false)
    assert.equal(await right('entries').count(), 0)
    assert.equal(await right('terminalAccess').count(), 0)
    assert.equal(await preview.count(), 0)
    await match.click()
    await files.click()
    if (name === 'desk') {
      // Read access is not consent to edit files or make commits.
      await right('gitView').click()
      await write.click()
      assert.equal(await files.isChecked(), false)
      assert.equal(await right('gitEdit').isChecked(), false)
      assert.equal(await right('entries').count(), 0)
      assert.ok(await preview.isEnabled())
      await files.click()
      for (const option of [right('entries'), right('terminalAccess'), preview]) {
        assert.equal(await option.isChecked(), false)
        await option.click()
      }
      await files.click()
      assert.equal(await right('entries').count(), 0)
      await write.click()
      await write.click()
      assert.equal(await preview.isChecked(), false)
      assert.equal(await right('terminalAccess').isChecked(), false)
    } else {
      await write.click()
      assert.ok(await preview.isDisabled())
      const terminal = right('terminalAccess')
      await terminal.click()
      assert.equal(await preview.isChecked(), false)
      await preview.click()
      assert.equal(await preview.isChecked(), true)
      await shot(name + '-terminal-permissions')
      await terminal.click()
      assert.ok(await preview.isDisabled())
      assert.equal(await preview.isChecked(), false)
      await write.click()
      await files.click()
    }
    await shot(name + '-approve')
    await button('machines.approve').click()
    await dialog.waitFor({ state: 'hidden' })
    // The phone overlay leaves history asynchronously. Its pending back
    // navigation can cancel the full page load in the next scenario.
    await page.waitForFunction(() => !window.history.state?.sg?.depth)
    assert.deepEqual(approvals.at(-1), { projectId: null, label: pair.address, writable: name === 'desk', files: name !== 'desk' })
  }
  // Two installations can share project and conversation IDs after restoring a
  // backup. Filters, cached histories and a failed refresh must stay on their host.
  const other = { ...link, id: '00c34412-0bbe-4f2e-8daf-188df48dc913', name: 'studio', origin: 'https://studio.example.org', writable: false }
  const otherRow = { ...row, title: 'Relire le correctif sur le studio' }
  const otherMessage = 'Réponse du studio'
  links.push(other)
  await page.route('**/api/machines/links/' + other.id, route => {
    const body = route.request().postDataJSON()
    if (body.action === 'list') return route.fulfill({ json: {
      ...listing, sessions: body.projectId === null ? [] : [otherRow], writable: false, agents: [],
    } })
    assert.equal(body.action, 'thread')
    return route.fulfill({ json: {
      session: otherRow, messages: [{ role: 'assistant', text: otherMessage, seq: 1 }],
      writable: false, pending: false, before: null,
    } })
  })
  const otherRoot = '/machines/' + other.id + '/p/nimbus'
  await page.goto('/projects')
  await mark(true, otherRoot).waitFor()
  await mark(true).click()
  await slot.getByText(row.title).waitFor()
  await mark(true, otherRoot).click()
  await slot.getByText(otherRow.title).waitFor()
  assert.equal(await page.getByText(row.title, { exact: true }).count(), 0)
  await shot('phone-two-machines')
  await slot.getByRole('link').click()
  await page.getByText(otherMessage).waitFor()
  assert.equal(await page.getByText('Peux-tu ouvrir la version Intel ?').count(), 0)
  assert.equal(await page.locator('[data-remote-composer]').count(), 0)
  await page.setViewportSize({ width: 1440, height: 900 })
  await mark(false).click()
  await page.getByText('Peux-tu ouvrir la version Intel ?').waitFor()
  await shot('desk-two-machines')
  offline = true
  await page.reload()
  await page.getByText(t('error.machine_denied')).first().waitFor()
  await mark(false, otherRoot).click()
  await page.getByText(otherMessage).waitFor()
  assert.equal(await page.locator('[data-remote-composer]').count(), 0)
  assert.equal(sent.length, 4)
  offline = false
  // Saved controls remain usable without a catalog. A newer host revision never silently
  // replaces a prepared launch, and returning to the defaults keeps the text.
  noCatalog = true
  await page.goto(root + '/new')
  const chooseClaude = () => page.locator('[data-start-agents] [data-choice="claude"]').click()
  await chooseClaude()
  const composer = page.locator('[data-remote-thread] .start-column')
  await composer.getByText(t('composer.catalog.unavailable')).waitFor()
  const budget = composer.getByRole('button', { name: new RegExp(t('composer.setting.budget')) })
  await budget.click()
  await page.getByRole('radio', { name: t('composer.budget.amount', { amount: 5 }), exact: true }).click()
  await page.keyboard.press('Escape')
  await composer.getByRole('button', { name: t('machines.retry') }).click()
  await composer.getByRole('button', { name: /Base/ }).waitFor()
  assert.equal(noCatalog, false)
  await composer.getByRole('textbox').fill('Keep this draft')
  revision++
  await button('machines.start').click()
  await composer.getByText(t('machines.staleSettings')).waitFor()
  assert.ok(await button('machines.start').isDisabled())
  assert.equal(sent.length, 4)
  await button('machines.resetSettings').click()
  await composer.getByText(t('machines.staleSettings')).waitFor({ state: 'detached' })
  assert.equal(await composer.getByRole('textbox').inputValue(), 'Keep this draft')
  // The host still needs to confirm the fresh revision after the warning goes away.
  await button('machines.start').and(page.locator(':enabled')).waitFor()
  // An account can disappear between selecting it and loading its catalog.
  await composer.locator('[data-settings-key]').click()
  await page.getByRole('dialog').getByText(t('composer.setting.account'), { exact: true }).click()
  await page.getByRole('radio', { name: 'Studio account', exact: true }).click()
  await button('machines.resetSettings').click()
  await composer.getByRole('button', { name: /Base/ }).waitFor()
  await button('machines.start').and(page.locator(':enabled')).waitFor()
  assert.equal(await composer.getByRole('textbox').inputValue(), 'Keep this draft')
  // A mode-only ACP agent is named by its host and needs no model to expose its selector.
  await page.locator('[data-start-agents] [data-choice="' + added.agent + '"]').click()
  await composer.getByRole('button', { name: /^Mode.*Studio read/ }).click()
  await page.getByRole('radio', { name: 'Studio edit', exact: true }).click()
  await page.keyboard.press('Escape')
  await button('machines.start').click()
  await page.waitForURL('**/nimbus/c/thread')
  assert.equal(sent.at(-1).agent, added.agent)
  assert.deepEqual(sent.at(-1).changes, { mode: 'edit' })
  // A deleted worktree must not silently turn an edited launch into a project-root launch.
  await page.goto(root + '/new')
  await page.locator('[data-start-tree]').click()
  await page.getByText('release-branch', { exact: true }).last().click()
  await composer.getByRole('textbox').fill('Stay in the tree')
  trees = []
  const beforeGone = sent.length
  await button('machines.start').click()
  await button('machines.resetPlace').waitFor()
  assert.equal(sent.length, beforeGone)
  assert.ok(await button('machines.start').isDisabled())
  await button('machines.resetPlace').click()
  await button('machines.start').and(page.locator(':enabled')).waitFor()
  assert.equal(await composer.getByRole('textbox').inputValue(), 'Stay in the tree')

  // A linked discussion has a CLI, its own draft and quotas, without access to project workspaces.
  const personal = '/machines/' + link.id + '/discussions'
  const newDiscussion = page.locator('a[href="' + personal + '/new"]')
  await page.goto(personal)
  await page.waitForURL('**/discussions/c/thread')
  assert.equal(await newDiscussion.count(), 0, 'old host lists discussions without offering a launch')
  await page.keyboard.press('Control+Shift+o')
  assert.equal(new URL(page.url()).pathname, personal + '/c/thread')
  discussions = true
  for (const width of [1440, 375]) {
    const phone = width === 375
    await page.setViewportSize({ width, height: phone ? 812 : 900 })
    await page.goto(personal)
    await newDiscussion.waitFor()
    if (phone) await newDiscussion.click()
    else await page.keyboard.press('Control+Shift+o')
    await page.waitForURL('**/discussions/new')
    const field = page.locator('[data-remote-composer] [data-composer-input]')
    const note = 'Discussion ' + width
    await field.fill(note)
    await page.reload()
    await field.waitFor()
    assert.equal(await field.inputValue(), note)
    await page.locator(phone ? '[data-draft-chip="model"]' : '.start-column [data-model-key]').waitFor()
    if (!phone) await page.getByText(t('start.question.discussion')).waitFor()
    assert.equal(await page.locator('[data-start-tree], [data-start-topic], [data-draft-chip="worktree"], [data-draft-chip="topic"]').count(), 0)
    await shot('discussion-' + width)
    await button('machines.start').click()
    await page.waitForURL('**/discussions/c/thread')
    const posted = sent.at(-1)
    assert.equal(posted.text, note)
    assert.equal(posted.action, 'launchIn')
    assert.equal(posted.projectId, null)
    assert.equal(posted.worktreeId, null)
    assert.equal(posted.topicId, null)
  }
  discussions = false
  await page.setViewportSize({ width: 1440, height: 900 })

  // A host with settings but no draft capability gets only the operations it understands.
  oldComposer = true
  const older = actions.length
  await page.goto(root + '/new')
  await chooseClaude()
  await composer.locator('[data-model-key]').waitFor()
  assert.equal(await composer.locator('.start-account').count(), 0)
  assert.equal(await composer.locator('[data-start-tree]').count(), 0)
  assert.ok(!actions.slice(older).some(body => ['draft', 'usage'].includes(body.action)))
  oldComposer = false

  // Hosts predating settings must still allow a plain launch and never see a configuration.
  legacy = true
  await page.goto(root + '/new')
  await chooseClaude()
  assert.equal(await composer.locator('[data-remote-settings]').count(), 0)
  await composer.getByRole('textbox').fill('Legacy')
  await button('machines.start').click()
  await page.waitForURL('**/nimbus/c/thread')
  assert.equal(sent.at(-1).action, 'start')
  assert.ok(!('changes' in sent.at(-1)))
  legacy = false
  await page.goto('/settings/machines')
  await toggle.waitFor()
  if (await toggle.isChecked()) {
    const saved = page.waitForResponse(r => r.url().endsWith('/api/me/settings') && r.request().method() === 'PATCH')
    await toggle.click()
    assert.ok((await saved).ok())
  }
  await mark(false).waitFor({ state: 'detached' })
  await button('machines.view').first().click()
  await page.getByRole('dialog').getByRole('link', { name: 'Nimbus' }).click()
  await page.getByText('Peux-tu ouvrir la version Intel ?').waitFor()
  assert.equal(new URL(page.url()).pathname, root + '/c/thread')
  assert.deepEqual(stack.errors, [])
  console.log('machines: OK')
} catch (error) {
  console.error(stack.errors, (await page.locator('body').innerText()).slice(-660))
  if (shots) await page.screenshot({ path: join(shots, 'failure.png') })
  throw error
} finally {
  await stack.stop()
}
