import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { disabledAgents, paste, sentAndKept, startStack, translator } from './checks/harness.mjs'
import { chooseDraftAgent, draftAgent, openAs, scriptedAgents, sheetsClosed } from './checks/scripted-agents.mjs'
import { agentPages } from './checks/settings-pages.mjs'

/**
 * Settings › Other agents (docs/ACP-AGENTS.md), against the scripted agent: an administrator
 * adds it with a secret, checks it, talks to it, reads why it stopped working, edits it, turns it
 * off, removes it and brings it back. On a computer in French and dark, then on a phone in English
 * and light; a member reads the same agent's page without what is between administrators. Then what
 * goes wrong or happens twice: a refusal, a double click, a turn that starts or an agent that goes
 * meanwhile. Last, its whole life on Server and on Desktop, in both languages and at both widths:
 * added, signed in through a dropped connection, a session begun outside Sillage taken over, turned
 * off, removed, and its conversation read again. No agent may be left running at the end.
 */
const shots = process.env.SILLAGE_UI_SHOTS
if (shots) mkdirSync(shots, { recursive: true })
const PASSWORD = 'acp-agents-check'
const SECRET = 'fixture-secret-value'

const MODE = { id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: 'ask', options: [{ value: 'ask', name: 'Ask' }, { value: 'write', name: 'Write' }] }
const kit = scriptedAgents('sillage-acp-agents-', { env: ['FIXTURE_TOKEN'], session: { configOptions: [MODE] } })

const TOURS = [
  { name: 'Atelier', locale: 'fr', theme: 'dark', viewport: { width: 1440, height: 900 } },
  { name: 'Workshop', locale: 'en', theme: 'light', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
]
const agents = [...TOURS.map(({ name }) => name), 'Banc'].map((name) => kit.scripted(name))
const LIVES = [
  { name: 'Quai', locale: 'fr', theme: 'dark', viewport: { width: 1440, height: 900 } },
  { name: 'Ponton', locale: 'fr', theme: 'light', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  { name: 'Harbour', locale: 'en', theme: 'light', viewport: { width: 1440, height: 900 } },
  { name: 'Jetty', locale: 'en', theme: 'dark', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
]

/** An agent from its addition to its removal, as an administrator of `stack` lives it. */
async function life(stack, tour) {
  const t = translator(tour.locale)
  const name = `${tour.name}-${stack.profile}`
  const agent = kit.scripted(name)
  const { context, page, shot } = await openAs(stack, { ...tour, name }, 'admin', { password: PASSWORD, shots })
  const { request } = context
  const dialog = page.getByRole('dialog')
  const button = (name, within = page) => within.getByRole('button', { name: t(name), exact: true })
  const said = (name, values) => page.getByText(t(name, values), { exact: true })
  const { add, ready, asked } = agentPages(page, t, tour.isMobile)
  /** Of the thread: the outline of a long one repeats its replies. */
  const reads = (words) => page.getByText(words, { exact: true }).first().waitFor()
  const sockets = new Set()
  await page.routeWebSocket('**/api/ws', (socket) => {
    socket.connectToServer()
    sockets.add(socket)
  })

  // Two projects, whose sessions the agent lists whichever is asked for.
  const [own, other] = await Promise.all(['own', 'other'].map(async (folder) => {
    const workspacePath = join(stack.data, `${name}-${folder}`)
    mkdirSync(workspacePath)
    const response = await request.post('/api/projects', { data: { name: `${name} ${folder}`, workspacePath } })
    assert.ok(response.ok(), await response.text())
    return response.json()
  }))
  const text = (sessionUpdate, words) => ({ update: { sessionUpdate, content: { type: 'text', text: words } } })
  agent.answers({
    signIn: { error: { code: -32000, message: 'Authentication required' }, kept: true },
    login: { args: ['login'], screen: 'Word: ', code: 'open sesame' },
    initialize: {
      authMethods: [{ id: 'login', name: 'Fixture account', type: 'terminal', args: ['login'] }],
      agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } },
    },
    replies: {
      'session/list': { result: { sessions: [
        { sessionId: 'outside_1', cwd: own.workspacePath, title: 'Begun in a terminal', updatedAt: '2026-12-20T10:00:00Z' },
        { sessionId: 'outside_2', cwd: other.workspacePath, title: 'Of another project' },
        { sessionId: 'outside_3', cwd: own.workspacePath, title: 'Without a date' },
      ] } },
      'session/load': { before: [
        text('user_message_chunk', 'What did we decide?\n\n<sillage-context>\nAttached files\n</sillage-context>'),
        text('agent_message_chunk', 'To take the ferry.'),
      ] },
    },
  })

  // Added, and checked: it wants a sign-in.
  await page.goto('/settings/other-agents')
  await add('add')
  await dialog.getByLabel(t('mcp.name.label'), { exact: true }).fill(name)
  await dialog.getByLabel(t('mcp.command.label'), { exact: true }).fill(process.execPath)
  for (const [position, value] of agent.args.entries()) {
    await button('mcp.args.add', dialog).click()
    await dialog.getByLabel(t('mcp.args.placeholder'), { exact: true }).nth(position).fill(value)
  }
  await button('acp.form.add.action', dialog).click()
  const key = `acp-${name.toLowerCase()}`
  await page.waitForURL(`**/settings/${key}`)
  await said('acp.state.signIn').first().waitFor()

  // Signed in, though the page loses its socket, then the network, in the middle.
  await button('acp.signIn.action').click()
  await button('acp.signIn.action', dialog).click()
  const screen = dialog.getByRole('region', { name: t('acp.signIn.screen') }).getByText('Word:')
  await screen.waitFor()
  const former = [...sockets]
  assert.ok(former.length > 0)
  await context.setOffline(true)
  await Promise.all(former.map((socket) => socket.close({ code: 1001 })))
  await delay(1_500)
  await context.setOffline(false)
  await dialog.getByLabel(t('acp.signIn.answer'), { exact: true }).fill('open sesame')
  await button('acp.signIn.enter', dialog).click()
  // On a computer the window closes by itself and leaves its last word in a corner.
  await (tour.isMobile ? dialog : page).getByText(t('acp.signIn.done'), { exact: true }).first().waitFor()
  if (tour.isMobile) await button('common.close', dialog).last().click()
  await dialog.waitFor({ state: 'detached' })
  await ready(name)
  // On a phone it gives back the step it took in the history a beat later: a page opened meanwhile would be given up.
  await page.waitForFunction(() => !history.state?.sg?.depth)

  // A session begun outside Sillage goes on here. That of the other project is not offered.
  await page.goto(`/p/${own.id}/c/new?agent=${key}`)
  await draftAgent(page, name).waitFor()
  if (tour.isMobile) {
    await page.locator('[data-draft-chip=agent]').tap()
    await page.locator('[data-draft-past]').tap()
  } else await page.locator('main [data-start-resume]').click()
  const outside = page.getByRole('button', { name: /^Begun in a terminal/ })
  await outside.waitFor()
  assert.equal(await page.getByText('Of another project').count(), 0)
  const dated = async (row) => /\d/.test(await row.innerText())
  assert.deepEqual([await dated(outside), await dated(page.getByRole('button', { name: /^Without a date/ }))], [true, false])
  await shot('sessions')
  await outside.click()
  await reads('What did we decide?')
  await reads('To take the ferry.')
  assert.equal(await page.getByText('Attached files').count(), 0)
  assert.ok(sockets.size > former.length, 'the page is connected again')
  const conversation = new URL(page.url()).pathname
  await page.locator('textarea').fill('Good')
  await page.locator('textarea').press('Enter')
  await reads('Fixture reply.')
  await shot('session-taken-over')
  const loaded = agent.traced().flatMap(({ received }) => (received?.method === 'session/load' ? [received.params.sessionId] : []))
  assert.deepEqual(loaded, ['outside_1', 'outside_1'], 'read once, then reopened for the message')

  // Its last start failed: asked for its sessions it would fail again, under the warning that says so.
  agent.answers({ exit: 3 })
  await page.goto(`/settings/${key}`)
  await button('acp.check.action').click()
  await said('acp.check.failed.start').waitFor()
  const listings = []
  page.on('request', (request) => { if (request.url().includes('/agent-sessions/')) listings.push(request.url()) })
  await page.goto(`/p/${own.id}/c/new?agent=${key}`)
  await said('error.acp_start_failed', { agent: name }).waitFor()
  await page.waitForLoadState('networkidle')
  assert.deepEqual(listings, [])

  // Turned off, then removed: the conversation stays.
  await page.goto(`/settings/${key}`)
  await page.getByRole('switch', { name: t('acp.offer.label', { agent: name }), exact: true }).click()
  await said('cliUpdates.disabled').first().waitFor()
  await button('acp.remove.action').click()
  await button('acp.remove.action', asked()).click()
  await page.waitForURL('**/settings/other-agents')
  await page.goto(conversation)
  await page.getByText(t('error.agent_removed', { agent: name })).waitFor()
  for (const words of ['What did we decide?', 'To take the ferry.', 'Good', 'Fixture reply.']) await reads(words)
  await shot('conversation-kept')
  await context.close()
}

const config = disabledAgents('claude', 'codex', 'opencode', 'grok', 'copilot', 'antigravity')
let left = []
let desktop
// Visiting every agent page repeatedly on a phone otherwise pins several GB of Vite modules.
const stack = await startStack({ web: 'build', config, env: { FIXTURE_SERVER_TOKEN: 'server-value' } })
try {
  const sent = async (method, path, data, request = stack.context.request) => {
    const response = await request[method](path, { data })
    assert.ok(response.ok(), await response.text())
  }
  // What another agent, or a hand, may have stored before: one secret under the name the form makes,
  // and one an MCP server uses.
  await sent('put', '/api/secrets', { name: 'SHARED_KEY', value: 'shared-value' })
  await sent('post', '/api/mcp/servers', { name: 'tracker', transport: { type: 'http', url: 'https://tracker.example/mcp', headers: { Authorization: 'Bearer {{secret.SHARED_KEY}}' } } })

  const open = (tour, role) => openAs(stack, tour, role, { password: PASSWORD, shots })

  for (const [index, tour] of TOURS.entries()) {
    const t = translator(tour.locale)
    const agent = agents[index]
    const key = `acp-${tour.name.toLowerCase()}`
    const secret = `ACP_${tour.name.toUpperCase()}_FIXTURE_TOKEN`
    const { context, page, shot } = await open(tour, 'admin')
    const dialog = page.getByRole('dialog')
    const button = (name, within = page) => within.getByRole('button', { name: t(name), exact: true })
    const said = (name, values) => page.getByText(t(name, values), { exact: true })
    const { add, ready, asked } = agentPages(page, t, tour.isMobile)
    /** The definition as one types it, the environment apart. */
    const describe = async () => {
      await dialog.getByLabel(t('mcp.command.label'), { exact: true }).fill(process.execPath)
      for (const [position, value] of agent.args.entries()) {
        await button('mcp.args.add', dialog).click()
        await dialog.getByLabel(t('mcp.args.placeholder'), { exact: true }).nth(position).fill(value)
      }
    }

    // Added with a secret, after a check of what is still in the form.
    await sent('put', '/api/secrets', { name: secret, value: 'left-over' })
    await page.goto('/settings/other-agents')
    await (index === 0 ? said('acp.list.empty.title') : page.getByText(process.execPath)).waitFor()
    await shot('list-before')
    await add('add')
    await dialog.getByLabel(t('mcp.name.label'), { exact: true }).fill(tour.name)
    await describe()
    await button('mcp.env.add', dialog).click()
    await dialog.getByLabel(t('mcp.env.name'), { exact: true }).fill('FIXTURE_TOKEN')
    const value = dialog.getByLabel(t('mcp.value.placeholder'), { exact: true })
    assert.equal(await value.getAttribute('type'), 'password', 'the name alone says that it is a secret')
    await value.fill(SECRET)
    await shot('add')
    await button('acp.check.action', dialog).click()
    await said('acp.check.ready').waitFor()
    await shot('add-checked')
    // A name already stored is not taken over in passing.
    await button('acp.form.add.action', dialog).click()
    await dialog.getByText(t('error.agent_secret_exists', { names: secret })).waitFor()
    await shot('add-secret-exists')
    await button('acp.form.replaceSecret', dialog).click()
    await page.waitForURL(`**/settings/${key}`)
    await ready(tour.name)
    await page.getByText('Scripted agent').waitFor()
    await shot('page')
    assert.ok(agent.launches().length >= 2, 'the check of the form, then the one of what was saved')
    assert.ok(agent.launches().every(({ env }) => env.FIXTURE_TOKEN === SECRET), 'the secret reached the agent, typed then stored')

    // A stored secret says that it is there, never what it is.
    await button('mcp.action.edit').click()
    await said('acp.env.saved').waitFor()
    assert.ok(!(await page.content()).includes(SECRET), 'the value never comes back')
    await shot('edit')
    await button('mcpInstall.secret.replace', dialog).click()
    await dialog.getByLabel(t('acp.env.newValue'), { exact: true }).fill(`${SECRET}-2`)
    // One chosen in the list keeps its value; replacing it says who else has it.
    await button('mcp.env.add', dialog).click()
    await dialog.getByLabel(t('mcp.env.name'), { exact: true }).last().fill('SHARED')
    await dialog.getByRole('combobox', { name: t('acp.env.kind') }).last().click()
    await shot('edit-kinds')
    await page.getByRole('option', { name: 'SHARED_KEY' }).click()
    await said('acp.env.saved').waitFor()
    await button('mcpInstall.secret.replace', dialog).click()
    await said('acp.env.shared', { users: 'tracker' }).waitFor()
    await shot('edit-shared')
    await button('mcpInstall.secret.keep', dialog).last().click()
    await button('common.save', dialog).click()
    await dialog.waitFor({ state: 'detached' })
    await ready(tour.name)
    assert.equal(agent.launches().at(-1).env.FIXTURE_TOKEN, `${SECRET}-2`)
    assert.ok((await (await context.request.get('/api/secrets')).json()).secrets.some(({ name }) => name === secret))

    // Offered with the others, and it answers.
    const talk = async (text) => {
      await page.goto(`/discussions/new?agent=${key}`)
      // The field is there first; a message sent before the agents are known is refused.
      await draftAgent(page, tour.name).waitFor()
      const composer = page.locator('textarea')
      await composer.fill(text)
      await composer.press('Enter')
    }
    await page.goto('/discussions/new')
    await chooseDraftAgent(page, tour.name)
    await page.waitForFunction(() => !document.querySelector('textarea').disabled)
    await talk('Hello')
    await page.getByText('Fixture reply.', { exact: true }).waitFor()
    await shot('conversation')
    const conversation = new URL(page.url()).pathname
    await page.goto(`/settings/${key}?section=defaults`)
    await page.getByRole('combobox', { name: t('composer.setting.mode') }).waitFor()
    await shot('defaults')

    // The conversation says what a member may read; its link, why.
    agent.answers({ exit: 3, stderr: 'fixture: no such profile\n' })
    await talk('Anyone there?')
    await page.getByText(t('error.acp_start_failed', { agent: tour.name })).waitFor()
    await page.getByRole('link', { name: t('acp.error.cause') }).click()
    await page.waitForURL(`**/settings/${key}`)
    await said('acp.check.failed.start').waitFor()
    // Beside the version and in the header, which reads what everyone does. On a computer the line of the check
    // says it in words.
    await said('acp.state.failed').nth(tour.isMobile ? 1 : 0).waitFor()
    if (!tour.isMobile) await said('acp.stands.failed', { label: tour.name }).waitFor()
    await said('acp.check.output').click()
    await page.getByText('fixture: no such profile').waitFor()
    await shot('failed')

    // The other outcomes, asked again from the page.
    agent.answers({ signIn: { error: { code: -32000, message: 'Authentication required' } } })
    await button('acp.check.action').click()
    await (tour.isMobile ? said('acp.check.signIn') : said('acp.stands.signIn', { label: tour.name })).waitFor()
    await shot('sign-in')
    agent.answers({ initialize: { protocolVersion: 2 } })
    await button('acp.check.action').click()
    await said('acp.check.protocol.other').waitFor()
    await shot('protocol')
    agent.answers()
    await button('acp.check.action').click()
    await ready(tour.name)

    // Turned off, nobody is offered it.
    const offered = page.getByRole('switch', { name: t('acp.offer.label', { agent: tour.name }), exact: true })
    await offered.click()
    await said('cliUpdates.disabled').first().waitFor()
    assert.equal(await button('acp.check.action').count(), 0, 'a check would be refused')
    await shot('off')
    await page.goto(`/discussions/new?agent=${key}`)
    await page.getByText(t('error.agent_disabled', { agent: tour.name })).waitFor()
    await page.goto(`/settings/${key}`)
    await offered.click()
    await ready(tour.name)

    // Everyone has its page; the rest is between administrators.
    const member = await open(tour, 'member')
    await member.page.goto(`/settings/${key}`)
    await member.page.getByText(t('cliDefaults.group.title'), { exact: true }).waitFor()
    assert.equal(await member.page.getByRole('tab').count(), 0)
    assert.ok(!(await member.page.content()).includes(process.execPath), 'a member reads no command')
    await member.shot('page')
    await member.page.goto('/settings/other-agents')
    await member.page.getByText(t(tour.isMobile ? 'secrets.adminOnly.title' : 'cliUpdates.adminOnly.short'), { exact: true }).waitFor()
    await member.context.close()

    // Removed, its conversation stays; restored, it answers there again.
    await button('acp.remove.action').click()
    await asked().and(page.getByLabel(t('acp.remove.confirm', { agent: tour.name }))).waitFor()
    await shot('remove')
    await button('acp.remove.action', asked()).click()
    await page.waitForURL('**/settings/other-agents')
    assert.ok(!(await (await context.request.get('/api/secrets')).json()).secrets.some(({ name }) => name === secret), 'its secret went with it')
    await page.goto(conversation)
    await page.getByText(t('error.agent_removed', { agent: tour.name })).waitFor()
    await page.goto('/settings/other-agents')
    // Followed by how many it holds, once the list is read.
    const removedTab = (selected) => page.getByRole('tab', { name: new RegExp(`^${t('acp.list.removed')}`), selected })
    await removedTab(false).click()
    await removedTab(true).waitFor()
    await shot('removed')
    await page.getByRole('listitem').filter({ hasText: tour.name }).getByRole('button', { name: t('acp.list.restore'), exact: true }).click()
    await page.getByRole('dialog', { name: t('acp.form.restore', { agent: tour.name }) }).waitFor()
    await shot('restore')
    await button('common.cancel', dialog).click()
    // Typed again instead, its name says that it was there, and with what.
    await add('add')
    await dialog.getByLabel(t('mcp.name.label'), { exact: true }).fill(tour.name)
    await describe()
    await button('acp.form.add.action', dialog).click()
    await dialog.getByText(t('acp.list.uses', { conversations: 2, tokens: 0, schedules: 0 })).waitFor()
    await shot('restorable')
    await button('acp.list.restore', dialog).click()
    await page.waitForURL(`**/settings/${key}`)
    await ready(tour.name)
    await page.goto(conversation)
    await page.locator('textarea').fill('Still there?')
    await page.locator('textarea').press('Enter')
    await page.getByText('Fixture reply.', { exact: true }).nth(1).waitFor()
    await page.goto('/settings/other-agents')
    await page.getByText(process.execPath).nth(index).waitFor()
    await shot('list')
    await context.close()
  }

  {
    const tour = { ...TOURS[0], name: 'Banc' }
    const t = translator(tour.locale)
    const agent = agents.at(-1)
    const { context, page, shot } = await open(tour, 'admin')
    const { request } = context
    const dialog = page.getByRole('dialog')
    const button = (name, within = page) => within.getByRole('button', { name: t(name), exact: true })
    const said = (name, values) => page.getByText(t(name, values), { exact: true })
    const field = (name) => dialog.getByLabel(t(name), { exact: true })
    const list = async () => (await (await request.get('/api/acp-agents')).json()).agents
    const own = async (key = 'acp-banc') => (await list()).find((agent) => agent.key === key)
    const saved = () => dialog.waitFor({ state: 'detached' })
    const { add, ready: stands, asked } = agentPages(page, t, false)
    /** Ready, and no check going on, which would hold a removal. */
    const ready = async () => {
      await stands((await list()).find(({ key }) => page.url().includes(`/settings/${key}`)).name)
      await said('acp.check.pending').waitFor({ state: 'detached' })
    }
    const follows = async (first, second) => first.evaluate((node, next) => Boolean(node.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING), await second.elementHandle())

    // What a form does not show, or nobody touched, is saved as it was.
    const args = [...agent.args, '--prompt', '', ' ', 'tail  ']
    await sent('post', '/api/acp-agents', { source: 'command', name: 'Banc', launch: { command: process.execPath, args, env: {}, passEnv: [], githubToken: false, signInArgs: ['configure'] } }, request)
    await page.goto('/settings/acp-banc')
    await ready()
    await button('acp.withheld.choose').click()
    await dialog.getByRole('checkbox', { name: 'FIXTURE_SERVER_TOKEN', exact: true }).check()
    await button('common.save', dialog).click()
    await saved()
    await page.getByRole('switch', { name: t('acp.github.label', { agent: 'Banc' }), exact: true }).click()
    await page.getByRole('switch', { name: t('acp.github.label', { agent: 'Banc' }), exact: true, checked: true }).waitFor()
    await button('mcp.action.edit').click()
    await field('mcp.name.label').fill('Établi')
    // Enter saves, and takes no argument out.
    await field('mcp.args.placeholder').first().press('Enter')
    await saved()
    const { name, launch } = await own()
    assert.deepEqual({ name, launch }, { name: 'Établi', launch: { command: process.execPath, args, env: {}, passEnv: ['FIXTURE_SERVER_TOKEN'], githubToken: true, signInArgs: ['configure'] } })

    // A refusal is beside what it is about, and gone with what it was about.
    await button('mcp.action.edit').click()
    await button('mcp.args.add', dialog).click()
    await field('mcp.args.placeholder').last().fill('--api-key=abcdef')
    await button('common.save', dialog).click()
    const refusal = (code, values) => dialog.getByText(t(`error.${code}`, values), { exact: true })
    await refusal('agent_secret_in_args').waitFor()
    assert.deepEqual([await follows(field('mcp.args.placeholder').last(), refusal('agent_secret_in_args')), await follows(refusal('agent_secret_in_args'), button('mcp.env.add', dialog))], [true, true])
    await button('mcp.row.remove', dialog).last().click()
    assert.equal(await refusal('agent_secret_in_args').count(), 0)
    await button('mcp.env.add', dialog).click()
    await field('mcp.env.name').fill('FIXTURE_TOKEN')
    await dialog.getByRole('combobox', { name: t('acp.env.kind') }).click()
    await page.getByRole('option', { name: t('acp.env.plain'), exact: true }).click()
    await field('mcp.value.placeholder').fill('abcdef')
    await button('common.save', dialog).click()
    await refusal('agent_secret_in_clear', { name: 'FIXTURE_TOKEN' }).waitFor()
    assert.equal(await follows(button('mcp.env.add', dialog), refusal('agent_secret_in_clear', { name: 'FIXTURE_TOKEN' })), true)
    // What the browser itself refuses says why too.
    const reason = (field) => field.evaluate((node) => (node.validity.patternMismatch ? node.title : null))
    await field('mcp.value.placeholder').fill('Bearer {{secret.SHARED_KEY}}')
    await field('mcp.env.name').fill('1A')
    await field('mcp.command.label').fill('  ')
    assert.deepEqual([await reason(field('mcp.value.placeholder')), await reason(field('mcp.env.name')), await reason(field('mcp.command.label'))], [t('acp.env.valueRule'), t('acp.env.nameRule'), t('acp.form.blank')])
    await field('mcp.value.placeholder').fill('{{secret.SHARED_KEY}}')
    assert.equal(await reason(field('mcp.value.placeholder')), null)
    await field('mcp.command.label').fill(process.execPath)
    await field('mcp.env.name').fill('FIXTURE_TOKEN')

    // A value of several lines keeps them, and nothing of it stays in the page once it is saved.
    await field('mcp.value.placeholder').fill('')
    await dialog.getByRole('combobox', { name: t('acp.env.kind') }).click()
    await page.getByRole('option', { name: t('acp.env.secret'), exact: true }).click()
    // A synthetic paste can run while the menu still has to return focus to its trigger.
    await field('mcp.value.placeholder').click()
    await paste(field('mcp.value.placeholder'), 'first-line\r\nsecond-line\r\n')
    await page.waitForFunction(() => document.activeElement.tagName === 'TEXTAREA')
    await button('acp.check.action', dialog).click()
    await said('acp.check.ready').waitFor()
    await shot('lines')
    await field('mcp.name.label').fill('Banc')
    assert.equal(await said('acp.check.ready').count(), 0, 'it was about what the form no longer says')
    await button('common.save', dialog).click()
    await saved()
    await ready()
    assert.equal(agent.launches().at(-1).env.FIXTURE_TOKEN, 'first-line\nsecond-line\n')
    for (let tries = 0; (await sentAndKept(page)).includes('second-line'); tries++) {
      assert.ok(tries < 50, 'the page still holds the secret')
      await delay(200)
    }

    // A turn that starts while the removal is asked holds it, and no longer once it is over.
    await button('acp.remove.action').click()
    await button('acp.remove.action', asked()).waitFor()
    const talk = await context.newPage()
    await talk.goto('/discussions/new?agent=acp-banc')
    await draftAgent(talk, 'Banc').waitFor()
    await talk.locator('textarea').fill(`fixture:${JSON.stringify({ steps: [{ wait: 600_000 }] })}`)
    await talk.locator('textarea').press('Enter')
    for (let tries = 0; (await own()).runningTurns === 0; tries++) {
      assert.ok(tries < 100, 'the turn did not start')
      await delay(200)
    }
    const remove = button('acp.remove.action', asked())
    const held = asked().getByText(t('error.agent_busy', { agent: 'Banc', turns: 1 }), { exact: true })
    await remove.click()
    await held.waitFor()
    assert.equal(await remove.isDisabled(), true)
    await shot('remove-held')
    // The server can already be running the turn while the draft is still at /discussions/new.
    await talk.waitForURL(/\/discussions\/[0-9a-f-]{36}$/)
    await sent('post', `/api${new URL(talk.url()).pathname.replace('discussions', 'conversations')}/interrupt`, undefined, request)
    await page.waitForFunction((name) => ![...document.querySelectorAll('[role=dialog] button')].find((node) => node.textContent === name).matches(':disabled, [aria-disabled=true]'), t('acp.remove.action'))
    assert.deepEqual([await held.count(), await asked().getByRole('alert').count()], [0, 0], 'nothing holds it any more')
    await button('common.cancel', asked()).click()
    await talk.close()

    // Turned off during a check: that is what was asked, not a failure.
    agent.answers({ replies: { initialize: { wait: 3_000 } } })
    const checked = page.waitForResponse((response) => response.url().endsWith('/acp-banc/check'))
    await button('acp.check.action').click()
    await said('acp.check.pending').waitFor()
    const offered = page.getByRole('switch', { name: t('acp.offer.label', { agent: 'Banc' }), exact: true })
    await offered.click()
    assert.equal((await checked).status(), 409)
    await said('cliUpdates.disabled').first().waitFor()
    await said('acp.check.pending').waitFor({ state: 'detached' })
    assert.equal(await page.getByRole('alert').count(), 0)
    // Nor once it is on again.
    agent.answers()
    await offered.click()
    await ready()
    assert.equal(await page.getByRole('alert').count(), 0)
    // While it is off, its defaults say why there are none, and ask it nothing.
    await offered.click()
    await said('cliUpdates.disabled').first().waitFor()
    const requested = []
    page.on('request', (request) => { if (request.url().includes('/api/agents/acp-banc/')) requested.push(request.url()) })
    await page.goto('/settings/acp-banc?section=defaults')
    await said('error.agent_disabled', { agent: 'Banc' }).waitFor()
    // A computer has one state in place of the empty group.
    await said('acp.defaults.none.title').waitFor()
    await shot('defaults-off')
    assert.deepEqual(requested, [])
    await page.goto('/settings/acp-banc')
    await offered.click()
    await ready()

    // Added as another one, twice in a row: one more all the same.
    await button('acp.remove.action').click()
    await remove.click()
    await page.waitForURL('**/settings/other-agents')
    await add('add')
    await field('mcp.name.label').fill('Banc')
    await field('mcp.command.label').fill(process.execPath)
    for (const [position, value] of agent.args.entries()) {
      await button('mcp.args.add', dialog).click()
      await field('mcp.args.placeholder').nth(position).fill(value)
    }
    await button('acp.form.add.action', dialog).click()
    await button('acp.form.asNew', dialog).dblclick()
    await page.waitForURL('**/settings/acp-banc-2')
    // The page left behind shows the state of the others.
    await page.getByRole('heading', { name: 'Banc', exact: true }).waitFor()
    await ready()
    assert.deepEqual((await list()).map(({ key }) => key).filter((key) => key.startsWith('acp-banc')), ['acp-banc-2'])

    // The longest name in one word, on a phone.
    await page.setViewportSize({ width: 390, height: 844 })
    const long = 'M'.repeat(60)
    await sent('patch', '/api/acp-agents/acp-banc-2', { name: long }, request)
    await page.reload()
    await page.getByRole('heading', { name: long }).waitFor()
    await shot('long-name')
    const inside = async (node) => {
      const { x, width } = await node.boundingBox()
      return x >= 0 && x + width <= 390
    }
    await button('mcp.action.edit').click()
    assert.deepEqual([await inside(dialog.getByRole('heading')), await inside(button('common.close', dialog))], [true, true])
    await shot('long-name-form')
    await button('common.cancel', dialog).click()
    assert.equal(await inside(page.getByRole('heading', { name: long })), true)
    await sent('patch', '/api/acp-agents/acp-banc-2', { name: 'Banc' }, request)

    // Removed by somebody else: the page says so when one comes back to it.
    await sent('delete', '/api/acp-agents/acp-banc-2', undefined, request)
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
    // Without a conversation, nothing is left of it.
    await page.getByText(t('error.agent_not_found', { agent: 'acp-banc-2' })).waitFor()
    await context.close()
  }

  for (const tour of LIVES) await life(stack, tour)
  assert.deepEqual(stack.errors, [])
  await stack.stop()

  desktop = await startStack({ config, profile: 'desktop' })
  for (const tour of LIVES) await life(desktop, tour)
  assert.deepEqual(desktop.errors, [])
} finally {
  await stack.stop()
  await desktop?.stop()
  left = kit.remove()
}
assert.deepEqual(left, [], 'no agent outlives the server')
console.log('other agents: added, checked, signed in, used, explained, edited, turned off, removed and restored, on Server and on Desktop')
