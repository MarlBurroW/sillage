import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { disabledAgents, paste, sentAndKept, startStack, translator } from './checks/harness.mjs'

/**
 * Settings › Other agents (docs/ACP-AGENTS.md, lot 14), against the scripted agent: an administrator
 * adds it with a secret, checks it, talks to it, reads why it stopped working, edits it, turns it
 * off, removes it and brings it back. On a computer in French and dark, then on a phone in English
 * and light; a member reads the same agent's page without what is between administrators. Then what
 * goes wrong or happens twice: a refusal, a double click, a turn that starts or an agent that goes
 * meanwhile. No agent may be left running at the end.
 */
const shots = process.env.SILLAGE_UI_SHOTS
if (shots) mkdirSync(shots, { recursive: true })
const PASSWORD = 'acp-agents-check'
const SECRET = 'fixture-secret-value'

const kit = mkdtempSync(join(tmpdir(), 'sillage-acp-agents-'))
const script = join(kit, 'acp-agent.mjs')
cpSync(join(import.meta.dirname, '../apps/server/test/fixtures/acp-agent.mjs'), script)

const MODE = { id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: 'ask', options: [{ value: 'ask', name: 'Ask' }, { value: 'write', name: 'Write' }] }

/** One scripted agent: what it does next, and what it received. */
function scripted(name) {
  const folder = join(kit, name)
  mkdirSync(folder)
  const scenario = join(folder, 'scenario.json')
  const answers = (what = {}) => writeFileSync(scenario, JSON.stringify({ env: ['FIXTURE_TOKEN'], session: { configOptions: [MODE] }, ...what }))
  answers()
  const trace = join(folder, 'trace.jsonl')
  writeFileSync(trace, '')
  const launches = () => readFileSync(trace, 'utf8').split('\n').slice(0, -1).flatMap((line) => JSON.parse(line).launch ?? [])
  return { name, args: [script, scenario], answers, launches }
}

const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const TOURS = [
  { name: 'Atelier', locale: 'fr', theme: 'dark', viewport: { width: 1440, height: 900 } },
  { name: 'Workshop', locale: 'en', theme: 'light', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
]
const agents = [...TOURS.map(({ name }) => scripted(name)), scripted('Banc')]

let left = []
const stack = await startStack({
  config: disabledAgents('claude', 'codex', 'opencode', 'grok', 'copilot', 'antigravity'),
  env: { FIXTURE_SERVER_TOKEN: 'server-value' },
})
try {
  const sent = async (method, path, data, request = stack.context.request) => {
    const response = await request[method](path, { data })
    assert.ok(response.ok(), await response.text())
  }
  // What another agent, or a hand, may have stored before: one secret under the name the form makes,
  // and one an MCP server uses.
  await sent('put', '/api/secrets', { name: 'SHARED_KEY', value: 'shared-value' })
  await sent('post', '/api/mcp/servers', { name: 'tracker', transport: { type: 'http', url: 'https://tracker.example/mcp', headers: { Authorization: 'Bearer {{secret.SHARED_KEY}}' } } })

  /** Someone of their own for each tour: the theme is kept with the account. */
  const open = async ({ locale, theme, name, ...options }, role) => {
    const credentials = { username: `${name.toLowerCase()}-${role}`, password: PASSWORD }
    await sent('post', '/api/users', { ...credentials, displayName: 'Sam', isAdmin: role === 'admin' })
    const context = await stack.newContext({ locale, signIn: false, ...options })
    await context.addInitScript((theme) => { if (window === window.top) localStorage.setItem('sillage.theme', theme) }, theme)
    await stack.signIn(context, credentials)
    const { onboarding } = await (await context.request.get('/api/me/settings')).json()
    await sent('patch', '/api/me/settings', { onboarding: { ...onboarding, pending: false } }, context.request)
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.on('pageerror', (error) => stack.errors.push(error.message))
    const shot = async (what) => {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${name} ${what}: no sideways scroll`)
      if (shots) await page.screenshot({ path: join(shots, `${name}-${role}-${what}.png`), animations: 'disabled' })
    }
    return { context, page, shot }
  }

  for (const [index, tour] of TOURS.entries()) {
    const t = translator(tour.locale)
    const agent = agents[index]
    const key = `acp-${tour.name.toLowerCase()}`
    const secret = `ACP_${tour.name.toUpperCase()}_FIXTURE_TOKEN`
    const { context, page, shot } = await open(tour, 'admin')
    const dialog = page.getByRole('dialog')
    const button = (name, within = page) => within.getByRole('button', { name: t(name), exact: true })
    const said = (name, values) => page.getByText(t(name, values), { exact: true })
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
    await button('acp.list.add').click()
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
    await said('acp.state.ready').first().waitFor()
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
    await said('acp.state.ready').first().waitFor()
    assert.equal(agent.launches().at(-1).env.FIXTURE_TOKEN, `${SECRET}-2`)
    assert.ok((await (await context.request.get('/api/secrets')).json()).secrets.some(({ name }) => name === secret))

    // Offered with the others, and it answers.
    const talk = async (text) => {
      await page.goto(`/discussions/new?agent=${key}`)
      // The field is there first; a message sent before the agents are known is refused.
      await page.getByRole('radio', { name: tour.name, checked: true }).waitFor()
      const composer = page.locator('textarea')
      await composer.fill(text)
      await composer.press('Enter')
    }
    await page.goto('/discussions/new')
    await page.getByRole('radio', { name: tour.name }).click()
    await page.waitForFunction(() => !document.querySelector('textarea').disabled)
    await talk('Hello')
    await page.getByText('Fixture reply.', { exact: true }).waitFor()
    await shot('conversation')
    await page.goto(`/settings/${key}?section=defaults`)
    await page.getByRole('combobox', { name: t('composer.setting.mode') }).waitFor()
    await shot('defaults')
    await page.goBack()
    const conversation = new URL(page.url()).pathname

    // The conversation says what a member may read; its link, why.
    agent.answers({ exit: 3, stderr: 'fixture: no such profile\n' })
    await talk('Anyone there?')
    await page.getByText(t('error.acp_start_failed', { agent: tour.name })).waitFor()
    await page.getByRole('link', { name: t('acp.error.cause') }).click()
    await page.waitForURL(`**/settings/${key}`)
    await said('acp.check.failed.start').waitFor()
    // Beside the version and in the header, which reads what everyone does.
    await said('acp.state.failed').nth(1).waitFor()
    await said('acp.check.output').click()
    await page.getByText('fixture: no such profile').waitFor()
    await shot('failed')

    // The other outcomes, asked again from the page.
    agent.answers({ signIn: { error: { code: -32000, message: 'Authentication required' } } })
    await button('acp.check.action').click()
    await said('acp.check.signIn').waitFor()
    await shot('sign-in')
    agent.answers({ initialize: { protocolVersion: 2 } })
    await button('acp.check.action').click()
    await said('acp.check.protocol.other').waitFor()
    await shot('protocol')
    agent.answers()
    await button('acp.check.action').click()
    await said('acp.state.ready').first().waitFor()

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
    await said('acp.state.ready').first().waitFor()

    // Everyone has its page; the rest is between administrators.
    const member = await open(tour, 'member')
    await member.page.goto(`/settings/${key}`)
    await member.page.getByText(t('cliDefaults.group.title'), { exact: true }).waitFor()
    assert.equal(await member.page.getByRole('tab').count(), 0)
    assert.ok(!(await member.page.content()).includes(process.execPath), 'a member reads no command')
    await member.shot('page')
    await member.page.goto('/settings/other-agents')
    await member.page.getByText(t('secrets.adminOnly.title'), { exact: true }).waitFor()
    await member.context.close()

    // Removed, its conversation stays; restored, it answers there again.
    await button('acp.remove.action').click()
    await page.getByRole('dialog', { name: t('acp.remove.confirm', { agent: tour.name }) }).waitFor()
    await shot('remove')
    await button('acp.remove.action', dialog).click()
    await page.waitForURL('**/settings/other-agents')
    assert.ok(!(await (await context.request.get('/api/secrets')).json()).secrets.some(({ name }) => name === secret), 'its secret went with it')
    await page.goto(conversation)
    await page.getByText(t('error.agent_removed', { agent: tour.name })).waitFor()
    await page.goto('/settings/other-agents')
    await page.getByRole('tab', { name: t('acp.list.removed'), exact: true, selected: false }).click()
    await page.getByRole('tab', { name: t('acp.list.removed'), exact: true, selected: true }).waitFor()
    await shot('removed')
    await page.getByRole('listitem').filter({ hasText: tour.name }).getByRole('button', { name: t('acp.list.restore'), exact: true }).click()
    await page.getByRole('dialog', { name: t('acp.form.restore', { agent: tour.name }) }).waitFor()
    await shot('restore')
    await button('common.cancel', dialog).click()
    // Typed again instead, its name says that it was there, and with what.
    await button('acp.list.add').click()
    await dialog.getByLabel(t('mcp.name.label'), { exact: true }).fill(tour.name)
    await describe()
    await button('acp.form.add.action', dialog).click()
    await dialog.getByText(t('acp.list.uses', { conversations: 2, tokens: 0, schedules: 0 })).waitFor()
    await shot('restorable')
    await button('acp.list.restore', dialog).click()
    await page.waitForURL(`**/settings/${key}`)
    await said('acp.state.ready').first().waitFor()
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
    /** Ready, and no check going on, which would hold a removal. */
    const ready = async () => {
      await said('acp.state.ready').first().waitFor()
      await said('acp.check.pending').waitFor({ state: 'detached' })
    }
    const follows = async (first, second) => first.evaluate((node, next) => Boolean(node.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING), await second.elementHandle())

    // What a form does not show, or nobody touched, is saved as it was.
    const args = [...agent.args, '--prompt', '', ' ', 'tail  ']
    await sent('post', '/api/acp-agents', { source: 'command', name: 'Banc', launch: { command: process.execPath, args, env: {}, passEnv: [], githubToken: false, signInArgs: ['configure'] } }, request)
    await page.goto('/settings/acp-banc')
    await ready()
    await button('acp.withheld.choose').click()
    await dialog.getByLabel('FIXTURE_SERVER_TOKEN', { exact: true }).check()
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
    await button('acp.remove.action', dialog).waitFor()
    const talk = await context.newPage()
    await talk.goto('/discussions/new?agent=acp-banc')
    await talk.getByRole('radio', { name: 'Banc', checked: true }).waitFor()
    await talk.locator('textarea').fill(`fixture:${JSON.stringify({ steps: [{ wait: 600_000 }] })}`)
    await talk.locator('textarea').press('Enter')
    for (let tries = 0; (await own()).runningTurns === 0; tries++) {
      assert.ok(tries < 100, 'the turn did not start')
      await delay(200)
    }
    const remove = button('acp.remove.action', dialog)
    await remove.click()
    await dialog.getByText(t('error.agent_busy', { agent: 'Banc', turns: 1 }), { exact: true }).waitFor()
    assert.equal(await remove.isDisabled(), true)
    await shot('remove-held')
    await sent('post', `/api${new URL(talk.url()).pathname.replace('discussions', 'conversations')}/interrupt`, undefined, request)
    await page.waitForFunction((name) => ![...document.querySelectorAll('[role=dialog] button')].find((node) => node.textContent === name).disabled, t('acp.remove.action'))
    assert.equal(await dialog.getByRole('alert').count(), 0, 'nothing holds it any more')
    await button('common.cancel', dialog).click()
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
    const asked = []
    page.on('request', (request) => { if (request.url().includes('/api/agents/acp-banc/')) asked.push(request.url()) })
    await page.goto('/settings/acp-banc?section=defaults')
    await said('error.agent_disabled', { agent: 'Banc' }).waitFor()
    await said('cliDefaults.group.title').waitFor()
    await shot('defaults-off')
    assert.deepEqual(asked, [])
    await page.goto('/settings/acp-banc')
    await offered.click()
    await ready()

    // Added as another one, twice in a row: one more all the same.
    await button('acp.remove.action').click()
    await remove.click()
    await page.waitForURL('**/settings/other-agents')
    await button('acp.list.add').click()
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

  assert.deepEqual(stack.errors, [])
} finally {
  await stack.stop()
  left = agents.flatMap(({ launches }) => launches()).filter(({ pid }) => alive(pid))
  rmSync(kit, { recursive: true, force: true })
}
assert.deepEqual(left, [], 'no agent outlives the server')
console.log('other agents: added, checked, used, explained, edited, turned off, removed and restored')
