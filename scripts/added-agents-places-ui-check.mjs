import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { staticCapabilities } from '../packages/protocol/dist/index.js'
import { disabledAgents, mountComponent, startStack, translator } from './checks/harness.mjs'
import { sheetsClosed } from './checks/scripted-agents.mjs'
import { fingerOn } from './checks/touch.mjs'

/**
 * Agents an administrator adds (docs/ACP-AGENTS.md), in every place outside the composer that
 * names or offers an agent: threads, filters, schedules, board, benchmarks, consumption, API keys and
 * projects. One that was removed or turned off keeps its name there and is asked nothing, and no page
 * shows a raw key. On a computer in French and light, then on a phone in English and dark.
 */
const Database = createRequire(join(import.meta.dirname, '../apps/server/package.json'))('better-sqlite3')
const shots = process.env.SILLAGE_UI_SHOTS
if (shots) mkdirSync(shots, { recursive: true })

const PASSES = [
  { name: 'desktop', locale: 'fr', theme: 'light' },
  { name: 'phone', locale: 'en', theme: 'dark', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
]
const LONG = 'Agent of the platform team for reviews of very long branches'
assert.equal(LONG.length, 60)

const MODE = {
  id: 'mode', role: 'mode', source: 'config', name: 'Mode', description: null, type: 'select', current: 'Auto',
  choices: ['Auto', 'Plan'].map((value) => ({ value, name: value, description: null, group: null })),
}
const CLAUDE = { agent: 'claude', model: '', effort: 'high', permissionMode: 'auto' }
const described = (label, state) => ({ label, vendor: null, description: null, mark: null, source: 'command', state, abilities: null })

const stack = await startStack({ config: disabledAgents('claude', 'codex', 'opencode', 'grok', 'copilot', 'antigravity') })
const database = new Database(join(stack.data, 'data/sillage.db'))
try {
  const now = Date.now()
  const user = database.prepare("SELECT id FROM users WHERE username = 'alex'").get().id
  const project = database.prepare("SELECT id FROM projects WHERE name = 'Nimbus'").get().id
  const addAgent = database.prepare("INSERT INTO acp_agents (key, name, source, enabled, launch, created_at, updated_at, removed_at) VALUES (?, ?, 'command', ?, '{}', 1, 1, ?)")
  addAgent.run('acp-goose', 'Goose', 1, null)
  addAgent.run('acp-long', LONG, 1, null)
  addAgent.run('acp-vibe', 'Vibe', 0, null)
  addAgent.run('acp-kimi', 'Kimi', 0, 2)

  const addConversation = database.prepare(`INSERT INTO conversations (id, project_id, user_id, title, agent, config, status, last_seq, last_notable_seq, position, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'idle', ?, ?, -100, 1, ?)`)
  const addEvent = database.prepare('INSERT INTO events (conversation_id, seq, ts, type, payload) VALUES (?, ?, ?, ?, ?)')
  const said = (role, text) => ({ type: 'message.completed', messageId: `${role}-${text.length}`, role, blocks: [{ type: 'text', text }], parentToolCallId: null })
  const failed = (code, message) => ({ type: 'error', code, message, recoverable: true })
  const answered = { type: 'turn.completed', stopReason: 'completed', costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 }
  const converse = (id, agent, title, events) => {
    addConversation.run(id, project, user, title, agent, JSON.stringify({ agent }), events.length, events.length, now)
    events.forEach((event, index) => addEvent.run(id, index + 1, now - 1000, event.type, JSON.stringify(event)))
  }
  converse('goose', 'acp-goose', 'With Goose', [
    said('user', 'Hello'), failed('acp_start_failed', 'Goose could not start. Try again, or ask an administrator.'),
    said('user', 'Again'), failed('acp_turn_failed', 'Goose could not answer: 429 Too many requests'), answered,
  ])
  converse('kimi', 'acp-kimi', 'With Kimi', [
    said('user', '<sillage-session-message kind="message" from="goose" title="With Goose" agent="acp-goose" message="m">\nAre you there?\n</sillage-session-message>'),
    said('assistant', 'Yes'), answered,
  ])

  // Created for a built-in CLI, since no route takes an agent that is gone, then handed to it.
  const seeding = await stack.newContext()
  const tasks = {}
  for (const [kind, cadence] of Object.entries({ timed: { kind: 'interval', minutes: 60 }, webhook: { kind: 'webhook' } })) {
    const response = await seeding.request.post(`/api/projects/${project}/schedules`, { data: { name: `Automation ${kind}`, prompt: 'x', agent: 'claude', config: CLAUDE, cadence, enabled: false } })
    assert.ok(response.ok(), await response.text())
    tasks[kind] = (await response.json()).id
    database.prepare('UPDATE scheduled_tasks SET agent = ?, config = ? WHERE id = ?').run('acp-kimi', '{"agent":"acp-kimi"}', tasks[kind])
  }
  await seeding.close()
  database.prepare('INSERT INTO board_links (project_id, repo, user_id, session_agent, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)').run(project, 'acme/nimbus', user, 'acp-kimi')
  database.prepare(`INSERT INTO benchmarks (id, user_id, name, prompt, variants, max_duration_minutes, created_at, updated_at) VALUES ('bench', ?, 'Duel', 'x', ?, 10, 1, ?)`)
    .run(user, JSON.stringify([{ agent: 'acp-kimi' }, { agent: 'acp-goose' }, CLAUDE].map((config, index) => ({ id: `v${index}`, label: 'default', config }))), now)
  const addRun = database.prepare(`INSERT INTO benchmark_runs (id, benchmark_id, variant_id, repetition, status, started_at, finished_at) VALUES (?, 'bench', ?, 1, 'succeeded', 1, 2)`)
  for (const id of ['v0', 'v1', 'v2']) addRun.run(`run-${id}`, id)
  const rule = (agent) => ({ agent, models: null, efforts: null, maxBudgetUsd: null })
  database.prepare(`INSERT INTO api_tokens (id, token_hash, hint, label, user_id, scopes, project_ids, agent, config, execution_policy, created_at) VALUES ('token', 'x', 'sk', 'Client', ?, '["tasks:write"]', '[]', 'claude', ?, ?, 1)`)
    .run(user, JSON.stringify(CLAUDE), JSON.stringify({ agents: ['claude', 'acp-kimi'].map(rule) }))

  for (const { name: pass, locale, theme, ...options } of PASSES) {
    const t = translator(locale)
    const phone = options.hasTouch === true
    const context = await stack.newContext({ locale, ...options })
    // The theme of the pass before was kept with the account, and would come back over this one's.
    database.prepare("UPDATE user_settings SET data = json_remove(data, '$.appearance')").run()
    await context.addInitScript((theme) => { if (window === window.top) localStorage.setItem('sillage.theme', theme) }, theme)
    const asked = []
    // As `/api/agents` describes them; every other route answers from the rows above.
    await context.route('**/api/agents', async (route) => {
      const response = await route.fetch()
      const list = await response.json()
      const six = list.agents.filter(({ agent }) => !agent.startsWith('acp-'))
      const added = (agent, label, state) => ({ ...six[0], agent, enabled: state !== 'disabled', installed: state !== 'disabled', installable: false, capabilities: staticCapabilities(agent), reason: null, preferredVersion: null, custom: described(label, state) })
      await route.fulfill({ response, json: {
        ...list, agents: [...six, added('acp-long', LONG, 'ready'), added('acp-goose', 'Goose', 'ready'), added('acp-vibe', 'Vibe', 'disabled')],
        retired: [{ agent: 'acp-kimi', label: 'Kimi', vendor: null, mark: null }],
      } })
    })
    await context.route(/\/api\/agents\/acp-\w+\/models/, (route) => {
      asked.push(route.request().url().match(/acp-\w+/)[0])
      return route.fulfill({ json: { models: [], modes: [], account: null, outputStyles: [], fastMode: null, agents: [], options: [MODE], fetchedAt: 1 } })
    })
    await context.route(/\/api\/agents\/acp-\w+\/usage/, (route) => {
      const agent = route.request().url().match(/acp-\w+/)[0]
      asked.push(agent)
      return route.fulfill({ json: { agent, plan: null, limitsAvailable: false, windows: [], credits: null, fetchedAt: Date.now() } })
    })
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.on('pageerror', (error) => stack.errors.push(`${pass}: ${error.message}`))
    const text = (value, root = page) => root.getByText(value, { exact: true }).first()

    /** Everything a page says, but for the filters it writes: they hold keys, and are read as such. */
    const rendered = () => page.evaluate(() => {
      const code = new Set([...document.querySelectorAll('code, .wall-query-overlay')].map((node) => node.textContent))
      const named = [...document.querySelectorAll('[aria-label],[title],[alt],[placeholder]')].flatMap((node) => ['aria-label', 'title', 'alt', 'placeholder'].map((name) => node.getAttribute(name) ?? ''))
      return [...document.body.innerText.split('\n').filter((line) => ![...code].some((written) => written && line.includes(written))), ...named].filter((line) => /\bacp-/.test(line))
    })
    /** What was just opened: no raw key, no sideways scroll, and a picture of it. */
    const look = async (name) => {
      assert.deepEqual(await rendered(), [], `${pass}, ${name}: a raw key shows`)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${pass}, ${name}: scrolls sideways`)
      const outside = await page.locator('[role="menu"], [role="dialog"]').evaluateAll((opened) => opened.filter((node) => node.getBoundingClientRect().left < 0 || node.getBoundingClientRect().right > innerWidth).length)
      assert.equal(outside, 0, `${pass}, ${name}: opens past the edge of the screen`)
      if (shots) await page.screenshot({ path: join(shots, `${pass}-${locale}-${theme}-${name}.png`), animations: 'disabled' })
    }
    const open = async (path) => { await page.goto(path); await page.locator('#root > *').first().waitFor() }

    // --- Threads ---
    await open(`/p/${project}/c/goose`)
    await text(t('error.acp_start_failed', { agent: 'Goose' })).waitFor()
    await text(t('error.acp_turn_failed', { agent: 'Goose', message: '429 Too many requests' })).waitFor()
    const cause = page.getByRole('link', { name: t('acp.error.cause'), exact: true })
    assert.deepEqual([await cause.count(), await cause.getAttribute('href')], [1, '/settings/acp-goose'])
    await look('thread')

    // A phone has them in the sheet of the session.
    if (phone) await page.locator('[data-session-line] [data-toolbar-more]').tap()
    await (phone ? page.locator('[data-session-skills]') : page.getByRole('button', { name: t('composer.skills.title'), exact: true })).click()
    // A computer says it behind the mark of the title.
    if (!phone) await page.locator('[data-info]').and(page.getByRole('button', { name: t('composer.skills.configured'), exact: true })).click()
    await text(t('acp.skills.pickedOnly', { agent: 'Goose' })).waitFor()
    assert.equal(await page.getByText(t('composer.skills.configuredHint')).count(), 0, 'nothing says the agent finds the library')
    await look('skills')

    await open(`/p/${project}/c/kimi`)
    await page.getByText('· Goose', { exact: true }).waitFor()
    await look('peer-message')
    const source = await (await context.request.get('/api/conversations/kimi')).json()

    // --- Account usage, whose limits no added agent gives ---
    const usage = async (agent, sentence) => {
      await mountComponent(page, 'src/components/chat/UsagePanel.tsx', { agent, open: true }, { callbacks: ['onOpenChange'], locale, theme })
      await text(sentence, page.getByRole('dialog')).waitFor()
      return page.getByRole('button', { name: t('usage.refresh'), exact: true }).isEnabled()
    }
    assert.equal(await usage('acp-goose', t('acp.usage.notReported', { agent: 'Goose' })), true)
    await look('usage')
    assert.equal(await usage('acp-kimi', t('error.agent_removed', { agent: 'Kimi' })), false, 'an agent that is gone has nothing to read again')
    await look('usage-removed')

    // --- A filter saved before its agent was removed ---
    const view = { id: 'saved', name: 'Saved', preset: null, query: 'cli:acp-kimi', layout: 'auto', pinned: [] }
    assert.ok((await context.request.patch('/api/me/settings', { data: { sessionViews: [view] } })).ok())
    await open('/wall?view=saved')
    // A phone starts with the list of the view, and keeps the wall behind its grid button.
    if (phone) {
      await page.locator('main').getByText('With Kimi', { exact: true }).waitFor()
      await look('activity-list')
      await page.locator('[data-activity-wall]').tap()
    }
    await page.locator('.wall-tile').filter({ hasText: 'With Kimi' }).waitFor()
    await page.getByRole('button', { name: new RegExp(`${t('wall.filter.cli')}\\s*Kimi`) }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Kimi' }).and(page.locator('[aria-checked="true"]')).waitFor()
    assert.equal(await page.getByRole('menuitemcheckbox', { name: 'Vibe' }).count(), 0, 'nothing new to find with an agent that is off')
    await look('wall-filter')
    // Its conversation, whose lists the window reads while it grows out of the card; a page of its own on a phone.
    await page.keyboard.press('Escape')
    if (phone) await sheetsClosed(page)
    await page.locator('.wall-tile-title').filter({ hasText: 'With Kimi' }).click()
    await text(t('error.agent_removed', { agent: 'Kimi' }), page.locator(phone ? 'main' : '.wall-session-frame')).waitFor()
    await look('wall-session')

    // --- Consumption ---
    await open('/consumption?period=7d')
    const table = page.locator('[data-consumption-breakdown="agents"]')
    for (const name of ['Goose', 'Kimi']) {
      const row = table.getByRole('row').filter({ hasText: name })
      await row.getByText(t('acp.consumption.notReported')).waitFor()
      assert.doesNotMatch(await row.innerText(), /\d/, 'unknown is not zero')
    }
    await table.scrollIntoViewIfNeeded()
    await look('consumption')

    // --- Schedules and automations ---
    const removed = t('error.agent_removed', { agent: 'Kimi' })
    await open(`/p/${project}/schedules/${tasks.webhook}?view=configuration&section=agent`)
    await text(removed).waitFor()
    await text(removed).scrollIntoViewIfNeeded()
    await look('automation')
    await mountComponent(page, 'src/components/schedule/ScheduleDialog.tsx', {
      project: (await (await context.request.get('/api/projects')).json()).find(({ id }) => id === project),
      task: (await (await context.request.get('/api/schedules')).json()).find(({ id }) => id === tasks.timed),
    }, { callbacks: ['onClose'], locale, theme })
    await page.getByRole('tab', { name: t('schedule.form.section.agent'), exact: true }).click()
    await text(removed).waitFor()
    await look('schedule-dialog')

    // --- Board ---
    await open(`/p/${project}/board`)
    // The options of the board hold its link on a phone.
    if (phone) await page.getByRole('button', { name: t('board.options'), exact: true }).tap()
    await page.getByRole('button', { name: /acme\/nimbus/ }).click()
    const board = page.getByRole('dialog')
    await board.getByRole('tab', { name: t('board.github.tab.maintenance') }).click()
    const chosen = board.getByRole('combobox', { name: t('draft.cli.legend'), exact: true })
    assert.deepEqual([await text('Kimi', chosen).count(), await chosen.getByLabel('Kimi', { exact: true }).count()], [1, 1], 'its name and its mark')
    await text(removed, board).scrollIntoViewIfNeeded()
    await look('board-link')
    await chosen.click()
    assert.equal(await page.getByRole('option', { name: 'Kimi', exact: true }).getAttribute('aria-disabled'), 'true', 'nobody can choose it again')
    await page.getByRole('option', { name: 'Goose', exact: true }).click()
    await board.getByRole('combobox', { name: 'Mode', exact: true }).waitFor()
    await look('board-link-added')

    await open(`/p/${project}/board`)
    const tile = page.locator(phone ? '.phone-pager > :not([inert]) [data-card-tile]' : '[data-card-tile]').first()
    await tile.waitFor()
    const number = Number(await tile.getAttribute('data-card-tile'))
    if (phone) {
      await (await fingerOn(page)).hold(tile)
      await page.getByRole('menuitem', { name: t('board.card.launch'), exact: true }).tap()
    } else {
      await tile.hover()
      await tile.getByRole('button', { name: t('board.launch.title', { number }), exact: true }).click()
    }
    const launch = page.getByRole('dialog', { name: t('board.launch.title', { number }), exact: true })
    // Tiles on a phone, a list to open on a computer.
    if (!phone) await launch.getByRole('combobox').first().click()
    const offered = (name) => phone ? launch.getByRole('radio', { name, exact: true }) : page.getByRole('option', { name, exact: true })
    await offered('Goose').waitFor()
    assert.equal(await offered('Vibe').count(), 0, 'nobody is offered an agent that is off')
    await offered('Goose').click()
    await (phone ? launch.getByText('Auto', { exact: true }) : launch.getByRole('combobox').first().filter({ hasText: 'Goose' })).waitFor()
    await look('card-launch')

    // --- Benchmarks ---
    await open('/benchmarks/bench')
    await text('Kimi').waitFor()
    await look('benchmark')
    await open('/benchmarks/new?from=bench')
    await page.getByText(removed).first().waitFor()
    await look('new-benchmark')
    await page.getByRole('button', { name: t('benchmark.lineup.addModels'), exact: true }).click()
    await page.locator('[data-add-models]').getByRole('radio', { name: LONG }).click()
    await text(t('acp.benchmark.noModels', { agent: LONG })).waitFor()
    await look('add-models')

    // --- API keys ---
    await open('/settings/api')
    await page.getByRole('button', { name: t('apiTokens.new'), exact: true }).click()
    const others = page.getByRole('group', { name: t('acp.agents.others'), exact: true })
    assert.deepEqual([await others.getByRole('checkbox').count(), await others.getByRole('checkbox', { checked: true }).count()], [2, 0])
    await others.getByRole('checkbox', { name: /Goose/ }).check()
    await others.scrollIntoViewIfNeeded()
    await look('api-key')
    // Its modes answer to nobody: choosing it takes the scope that says so.
    const autonomous = page.getByRole('checkbox', { name: new RegExp(t('apiTokens.scopeLabel.autonomous')) })
    assert.equal(await autonomous.isChecked(), false)
    // What serves once in a while waits under one line on a computer.
    if (!phone) await page.getByRole('dialog').getByRole('button', { name: t('apiKeys.more') }).click()
    await page.getByRole('dialog').getByRole('combobox', { name: t('apiTokens.agent.label'), exact: true }).click()
    await page.getByRole('option', { name: 'Goose', exact: true }).click()
    assert.equal(await autonomous.isChecked(), true)

    // --- Project defaults ---
    await open(`/p/${project}?section=agents`)
    if (phone) {
      await page.getByRole('radio', { name: 'Goose' }).click()
      await page.getByRole('radio', { name: new RegExp(t('project.defaults.source.project')) }).click()
    } else {
      await page.getByRole('combobox', { name: t('draft.cli.legend'), exact: true }).click()
      await page.getByRole('option', { name: 'Goose', exact: true }).click()
      await page.getByRole('radio', { name: t('project.defaults.start.project'), exact: true }).click()
    }
    await page.getByRole('radiogroup', { name: 'Mode', exact: true }).or(page.getByRole('combobox', { name: 'Mode', exact: true })).first().waitFor()
    await look('project-defaults')

    // --- Handoff and guided review ---
    await mountComponent(page, 'src/components/chat/HandoffDialog.tsx', { open: true, source }, { callbacks: ['onOpenChange'], locale, theme })
    const handoff = page.getByRole('dialog')
    await handoff.getByRole('radio', { name: LONG }).click()
    await handoff.getByRole('button', { name: t('conversation.handoff.action', { agent: LONG }), exact: true }).waitFor()
    // What runs over the left edge scrolls nowhere: the width alone would not tell.
    assert.equal(await handoff.evaluate((node) => node.scrollWidth <= node.clientWidth && [...node.querySelectorAll('button')].every((button) => button.getBoundingClientRect().left >= node.getBoundingClientRect().left)), true, 'the long name stays in the window')
    await look('handoff')
    if (!phone) {
      // Out first: a click keeps the tooltip of what it pressed away until the pointer comes back.
      await page.mouse.move(0, 0)
      await handoff.getByRole('radio', { name: LONG }).getByText(LONG).hover()
      await page.getByRole('tooltip', { name: LONG }).waitFor()
    }
    await mountComponent(page, 'src/components/chat/ReviewDialog.tsx', { source, target: { kind: 'worktree', base: null } }, { callbacks: ['onClose'], locale, theme })
    const review = page.getByRole('dialog')
    // Said once the list of agents came: only then would an added one show.
    await text(t('agent.unavailable.disabled'), review).waitFor()
    assert.equal(await review.getByRole('radiogroup').first().getByRole('radio').count(), 6, 'an added agent could write while it reads')
    await look('review')

    assert.deepEqual([...new Set(asked)].sort(), ['acp-goose', 'acp-long'], 'nothing is asked of an agent that is off or gone')
    await context.unrouteAll({ behavior: 'ignoreErrors' })
    await context.close()
  }

  assert.deepEqual(stack.errors, [])
  console.log('added agents: named everywhere, removed ones included, and no raw key')
} finally {
  database.close()
  await stack.stop()
}
