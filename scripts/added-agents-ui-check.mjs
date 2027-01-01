import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { disabledAgents, mountComponent, startStack, t } from './checks/harness.mjs'

/**
 * Agents an administrator adds (docs/ACP-AGENTS.md), in the draft and in conversations: named
 * wherever they show as soon as the server described them, warned about or refused, their mode in
 * sight of whoever writes, and the options of the conversation's own session rather than those of the
 * last check. As an administrator on a computer, then as a member who is not technical on a phone.
 */
const Database = createRequire(join(import.meta.dirname, '../apps/server/package.json'))('better-sqlite3')
const MEMBER = { username: 'sam', password: 'added-agents-check' }
const shots = process.env.SILLAGE_UI_SHOTS
if (shots) mkdirSync(shots, { recursive: true })

const option = (id, role, name, ...choices) => ({
  id, role, source: 'config', name, description: null, type: 'select', current: choices[0], choices: choices.map((value) => ({ value, name: value, description: null, group: null })),
})
const CHECKED = [option('model', 'model', 'Model', 'K3', 'K4'), option('mode', 'mode', 'Mode', 'Auto', 'Plan')]
// The ID of an option is the agent's own text.
const QUOTED = option('say "more"', 'other', 'Verbosity', 'Short', 'Long')
const IN_SESSION = [option('mode', 'mode', 'Mode', 'Review', 'Edit'), QUOTED]
const described = (label, state) => ({ label, vendor: null, description: null, mark: null, source: 'command', state, abilities: null })

const stack = await startStack({ config: disabledAgents('claude', 'codex', 'opencode', 'grok', 'copilot', 'antigravity') })
const database = new Database(join(stack.data, 'data/sillage.db'))
try {
  /** What `/api/agents` and the models of its agents answer on a server that has added some. */
  const serve = async (context) => {
    const asked = []
    let release
    let held = Promise.resolve()
    await context.route('**/api/agents', async (route) => {
      await held
      const response = await route.fetch()
      const list = await response.json()
      const [{ capabilities, ...six }] = list.agents
      const goose = { ...six, agent: 'acp-goose', enabled: true, installed: true, installable: false, reason: null, preferredVersion: null, capabilities, custom: described('Goose', 'sign_in_required') }
      await route.fulfill({ response, json: { ...list, agents: [...list.agents, goose], retired: [{ agent: 'acp-kimi', label: 'Kimi', vendor: null, mark: null }] } })
    })
    await context.route(/\/api\/agents\/acp-\w+\/models/, (route) => {
      const agent = route.request().url().match(/acp-\w+/)[0]
      asked.push(agent)
      return agent === 'acp-goose'
        ? route.fulfill({ json: { models: [], modes: [], account: null, outputStyles: [], fastMode: null, agents: [], options: CHECKED, fetchedAt: 1 } })
        : route.fulfill({ status: 409, json: { error: { code: 'agent_removed', message: 'Kimi was removed.', params: { agent: 'Kimi' } } } })
    })
    return { asked, hold: () => { held = new Promise((resolve) => { release = resolve }) }, release: () => release() }
  }
  const { context, page } = stack
  assert.ok((await context.request.post('/api/users', { data: { ...MEMBER, displayName: 'Sam', isAdmin: false } })).ok())

  const users = Object.fromEntries(database.prepare('SELECT username, id FROM users').all().map(({ username, id }) => [username, id]))
  const insert = database.prepare(`INSERT INTO conversations (id, project_id, user_id, title, agent, config, status, last_seq, last_notable_seq, position, created_at, updated_at)
    VALUES (?, NULL, ?, ?, ?, ?, 'idle', 1, 1, -100, 1, ?)`)
  const report = database.prepare('INSERT INTO events (conversation_id, seq, ts, type, payload) VALUES (?, 1, 1, ?, ?)')
  for (const [username, userId] of Object.entries(users)) {
    for (const [agent, title] of [['acp-goose', 'With Goose'], ['acp-kimi', 'With Kimi']]) {
      const id = `${username}-${agent}`
      insert.run(id, userId, title, agent, JSON.stringify({ agent }), Date.now())
      const event = agent === 'acp-goose' ? { type: 'agent_options.updated', options: IN_SESSION } : { type: 'message.completed', messageId: 'm', role: 'user', blocks: [{ type: 'text', text: 'Hello' }], parentToolCallId: null }
      report.run(id, event.type, JSON.stringify(event))
    }
  }

  const said = {
    warning: t('error.acp_sign_in_required', { agent: 'Goose' }),
    removed: t('error.agent_removed', { agent: 'Kimi' }),
    unreadable: t('composer.catalog.unavailable'),
  }
  const mode = (value) => t('composer.settings.quick', { setting: t('composer.setting.mode'), value: t('acp.option.agentChoiceNow', { value }) })
  const text = (page, value) => page.getByText(value, { exact: true })
  const chip = (page, value) => page.getByRole('button', { name: mode(value), exact: true })
  const shot = async (page, name) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`), animations: 'disabled' }) }

  /** The two drafts and the two conversations, whoever looks. */
  const tour = async (page, username, asked, tiles) => {
    await page.goto('/discussions/new?agent=acp-goose')
    // Beside the way to sign in on a desk, nobody has to be asked for it.
    await text(page, tiles && username === 'alex' ? t('start.agent.signedOut', { agent: 'Goose' }) : said.warning).waitFor()
    // Only an administrator is led to the sign-in.
    assert.equal(await page.getByRole('link', { name: t('acp.signIn.action'), exact: true }).count(), username === 'alex' ? 1 : 0)
    await chip(page, 'Auto').waitFor()
    assert.equal(await page.getByRole('radio', { name: 'Goose' }).count(), tiles ? 1 : 0)
    await shot(page, `${username}-draft`)
    await page.goto('/discussions/new?agent=acp-kimi')
    await text(page, said.removed).waitFor()
    assert.equal(await page.locator('textarea').isDisabled(), true)
    await shot(page, `${username}-draft-removed`)

    await page.goto(`/discussions/${username}-acp-goose`)
    // A phone's composer is one line until one writes: the mode stands beside the field from then on.
    if (!tiles) await page.locator('textarea').tap()
    await chip(page, 'Review').waitFor()
    assert.equal(await text(page, said.removed).count(), 0)
    await shot(page, `${username}-conversation`)
    await page.goto(`/discussions/${username}-acp-kimi`)
    await text(page, said.removed).waitFor()
    assert.equal(await page.locator('textarea').isDisabled(), false, 'the server decides, and what is typed is not lost')
    assert.equal(await text(page, said.unreadable).count(), 0)
    assert.deepEqual([...new Set(asked)], ['acp-goose'], 'nothing is asked of an agent that is gone')
    await shot(page, `${username}-conversation-removed`)
  }

  page.setDefaultTimeout(30_000)
  const admin = await serve(context)
  await tour(page, 'alex', admin.asked, true)

  // Every option in the full panel: the row one comes back to is found whatever its ID, and the mode,
  // always in the composer, has nothing to pin.
  await page.goto('/discussions/alex-acp-goose')
  await page.getByRole('button', { name: t('composer.settings.label', { summary: '' }) }).click()
  const panel = page.getByRole('dialog')
  const row = (key) => panel.locator('[data-setting-row]').and(panel.locator(`:has-text("${key}")`))
  for (const [setting, pins] of [['Verbosity', 1], [t('composer.setting.mode'), 0]]) {
    await row(setting).click()
    await panel.getByRole('radio').first().waitFor()
    assert.equal(await panel.locator('button[aria-pressed]').count(), pins, `${setting}: a pin or none`)
    await shot(page, `alex-panel-${pins}`)
    await panel.getByRole('button', { name: t('composer.settings.back'), exact: true }).click()
    await row(setting).waitFor()
    assert.ok(await row(setting).evaluate((node) => node === document.activeElement), `${setting}: back on its row`)
  }

  // The names alone draw a component again: nothing else changes on this page once it is mounted.
  await mountComponent(page, 'src/routes/draft/desk-parts.tsx', { draft: { agents: ['acp-goose'], agent: 'acp-goose', lastUsed: {} } }, { export: 'AgentPills' })
  await page.getByRole('radio', { name: 'acp-goose', exact: true }).waitFor()
  await page.evaluate(async (agent) => (await import('/src/lib/agent-identities.ts')).rememberAgents({ agents: [agent] }), { agent: 'acp-goose', enabled: true, custom: described('Goose', 'ready') })
  await page.getByRole('radio', { name: 'Goose', exact: true }).waitFor()

  // A member on a page that asks for no agent: the names come when the server has described them.
  const reading = await stack.newContext({ signIn: false })
  await stack.signIn(reading, MEMBER)
  const { onboarding } = await (await reading.request.get('/api/me/settings')).json()
  assert.ok((await reading.request.patch('/api/me/settings', {
    data: { onboarding: { ...onboarding, pending: false, answers: { ...onboarding.answers, profile: 'nonTechnical' } } },
  })).ok())
  const member = await serve(reading)
  member.hold()
  const reader = await reading.newPage()
  reader.setDefaultTimeout(30_000)
  reader.on('pageerror', (error) => stack.errors.push(error.message))
  await reader.goto('/wall?show=unread')
  // The unread list and its open thread can carry the same icon as the card.
  const cards = (name) => reader.getByRole('img', { name, exact: true }).and(reader.locator('article.wall-tile .wall-tile-cli'))
  await cards('acp-goose').waitFor()
  member.release()
  for (const name of ['Goose', 'Kimi']) await cards(name).waitFor()
  await shot(reader, 'sam-wall')

  const phone = await stack.newContext({ signIn: false, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  await stack.signIn(phone, MEMBER)
  const { asked } = await serve(phone)
  const mobile = await phone.newPage()
  mobile.setDefaultTimeout(30_000)
  mobile.on('pageerror', (error) => stack.errors.push(error.message))
  // Opened straight on a page without the bar at the bottom, and which asks for no agent itself: what names them is read all the same.
  const named = mobile.waitForResponse((response) => new URL(response.url()).pathname === '/api/agents')
  await mobile.goto('/decisions')
  await named
  assert.equal(await mobile.locator('[data-bottom-bar]').count(), 0)
  await tour(mobile, 'sam', asked, false)

  // A long model beside the mode, for whoever chooses both: the model is cut, and the mode is read whole.
  insert.run('alex-long', users.alex, 'With a long model', 'acp-goose', JSON.stringify({ agent: 'acp-goose' }), Date.now())
  report.run('alex-long', 'agent_options.updated', JSON.stringify({
    type: 'agent_options.updated', options: [option('model', 'model', 'Model', 'Kimi K3 Turbo Preview with thinking'), option('mode', 'mode', 'Mode', 'Edit')],
  }))
  const chooser = await stack.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  await serve(chooser)
  const both = await chooser.newPage()
  both.setDefaultTimeout(30_000)
  both.on('pageerror', (error) => stack.errors.push(error.message))
  await both.goto('/discussions/alex-long')
  await both.locator('textarea').tap()
  await chip(both, 'Edit').waitFor()
  const cut = await both.locator('.composer-chip').evaluateAll((chips) => chips.map((chip) => {
    const text = chip.querySelector('.truncate')
    return text.scrollWidth > text.clientWidth
  }))
  assert.deepEqual(cut, [true, false])
  await shot(both, 'alex-long-model')
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scroll')

  assert.deepEqual(stack.errors, [])
  console.log('added agents: named, warned about, refused and set where they show')
} finally {
  database.close()
  await stack.stop()
}
