import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { disabledAgents, paste, sentAndKept, startStack, translator } from './checks/harness.mjs'
import { draftAgent, openAs, scriptedAgents, sheetsClosed } from './checks/scripted-agents.mjs'
import { agentPages } from './checks/settings-pages.mjs'

/**
 * The sign-in of an added agent (docs/ACP-AGENTS.md), against the scripted agent, by each of its
 * methods: at its terminal, left and found again; through a page whose return address is pasted back; with
 * a key, wrong then right; with a command an administrator gives. On a computer in French and dark, then on
 * a phone in English and light, without a shortcut nor a hidden gesture. No agent may be left running.
 */
const shots = process.env.SILLAGE_UI_SHOTS
if (shots) mkdirSync(shots, { recursive: true })
const ACCOUNTS = { password: 'acp-sign-in-check', shots }
const KEY = 'fixture-key-value'

/** Opens nothing until someone signs in, then for good. */
const LOCKED = { signIn: { error: { code: -32000, message: 'Authentication required' }, variable: 'FIXTURE_API_KEY', kept: true } }
const offers = (...authMethods) => ({ ...LOCKED, initialize: { authMethods } })
const DEVICE = 'https://login.example.test/device?client=fixture'
const TERMINAL = {
  ...offers({ id: 'login', name: 'Fixture account', description: `Open the device-code login flow in a terminal, for https://login.example.test/${'organization'.repeat(8)}`, type: 'terminal', args: ['login'] }),
  login: { args: ['login'], screen: `Open ${DEVICE}\r\nand enter WDJB-MJHT.\r\n\r\nWord: `, code: 'open sesame' },
}
const BROWSER = {
  ...offers({ id: 'browser', name: 'Fixture account' }),
  replies: { authenticate: { before: [{ browser: { address: 'https://login.example.test/authorize' } }] } },
}
const VARIABLES = offers({
  id: 'key', name: 'Fixture API key', type: 'env_var', link: 'https://login.example.test/keys',
  vars: [{ name: 'FIXTURE_API_KEY', label: 'API key' }, { name: 'FIXTURE_BASE_URL', secret: false, optional: true }],
})
/** Says each piece it reads, and its width. It leaves at the first Enter. */
const ECHO = [
  "const say = () => process.stdout.write('columns: ' + process.stdout.columns + '\\r\\n')",
  'say()',
  "process.stdout.on('resize', say)",
  "process.stdin.setRawMode(true).on('data', (piece) => { process.stdout.write('piece: ' + encodeURIComponent(piece) + '\\r\\n'); if (String(piece) === '\\r') process.exit(4) })",
].join('; ')

const TOURS = [
  { name: 'Atelier', locale: 'fr', theme: 'dark', viewport: { width: 1440, height: 900 } },
  { name: 'Workshop', locale: 'en', theme: 'light', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
]
const kit = scriptedAgents('sillage-acp-sign-in-', { env: ['FIXTURE_API_KEY', 'FIXTURE_BASE_URL'] })

let left = []
const stack = await startStack({ config: disabledAgents('claude', 'codex', 'opencode', 'grok', 'copilot', 'antigravity') })
try {
  for (const tour of TOURS) {
    const t = translator(tour.locale)
    const { context, page: first, newPage, shot } = await openAs(stack, tour, 'admin', ACCOUNTS)
    const { request } = context
    let page = first
    const dialog = () => page.getByRole('dialog')
    const button = (name, within = page) => within.getByRole('button', { name: t(name), exact: true })
    const said = (name, values) => page.getByText(t(name, values), { exact: true })
    const field = (name) => dialog().getByLabel(name, { exact: true })
    const phone = tour.isMobile === true
    const sent = async (method, path, data) => {
      const response = await request[method](path, { data })
      assert.ok(response.ok(), await response.text())
      return response.status() === 204 ? null : response.json()
    }
    /** A new agent of this scenario, on its page once it has refused to open. */
    const locked = async (name, scenario) => {
      const agent = kit.scripted(`${tour.name}${name}`)
      agent.answers(scenario)
      const { agent: { key } } = await sent('post', '/api/acp-agents', { source: 'command', name: agent.name, launch: { command: process.execPath, args: agent.args } })
      await page.goto(`/settings/${key}`)
      await said('acp.state.signIn').first().waitFor()
      return { ...agent, key }
    }
    const begin = async () => {
      await button('acp.signIn.action').click()
      await dialog().waitFor()
    }
    const go = () => button('acp.signIn.action', dialog()).click()
    /**
     * How it ended, read, then closed: the page says the same, and the window that comes next starts again.
     * On a computer the window closes by itself and leaves its last word in a corner.
     */
    const finish = async (standing) => {
      await page.evaluate(() => {
        const methods = () => document.querySelector('[role=dialog] [role=radio]') !== null
        let shown = methods()
        window.methodsBack = 0
        new MutationObserver(() => {
          const now = methods()
          if (now && !shown) window.methodsBack++
          shown = now
        }).observe(document.body, { childList: true, subtree: true })
      })
      await (phone ? dialog() : page).getByText(t(standing), { exact: true }).first().waitFor()
      if (phone) await button('common.close', dialog()).last().click()
      await dialog().waitFor({ state: 'detached' })
      await sheetsClosed(page)
      assert.equal(await page.evaluate(() => window.methodsBack), 0, 'the window goes as it is, without a blink of the methods')
      await agentPages(page, t, phone).ready((await sent('get', '/api/acp-agents')).agents.find(({ key }) => page.url().includes(`/settings/${key}`)).name)
      await said(standing).waitFor({ state: 'detached' })
    }
    const screen = () => dialog().getByRole('region', { name: t('acp.signIn.screen') })
    const shows = (words) => screen().getByText(words).waitFor()
    /** Why it stopped, with the last words of the program: folded under it on a computer. */
    const stoppedWith = async (code) => {
      const error = `The sign-in command stopped with code ${code}.`
      if (phone) {
        await dialog().getByText(error, { exact: true }).waitFor()
        return screen().textContent()
      }
      await dialog().getByRole('button', { name: t('signIn.output'), exact: true }).click()
      const words = await dialog().getByLabel(t('signIn.output'), { exact: true }).textContent()
      assert.ok(words.startsWith(error), words)
      return words
    }
    /** The sentence under the name of a line goes on below it, and leaves the icon on its line. */
    const iconOnItsLine = async (words) => {
      const [icon, name] = await page.locator('li', { hasText: words }).evaluate((row) => [row.querySelector('svg'), [...row.querySelectorAll('span')].find((node) => node.childElementCount === 0 && node.textContent)].map((node) => {
        const { top, bottom } = node.getBoundingClientRect()
        return { top, bottom }
      }))
      assert.ok(icon.top < name.bottom && name.top < icon.bottom, `the icon stands at ${icon.top}, its name at ${name.top}`)
    }
    /** Until the page holds these words nowhere: neither in what it sent, nor in what it read. */
    const forgets = async (words) => {
      for (let tries = 0; (await sentAndKept(page)).includes(words); tries++) {
        assert.ok(tries < 50, `the page still holds ${words}`)
        await delay(200)
      }
    }

    // At its terminal.
    const terminal = await locked('Terminal', TERMINAL)
    await shot('row')
    await begin()
    assert.deepEqual(await dialog().getByRole('radio').evaluateAll((nodes) => nodes.flatMap((node) => [...node.querySelectorAll('.block')]).filter((line) => line.scrollWidth > line.clientWidth).length), 0, 'a long word goes to the next line')
    await shot('methods')
    await go()
    await shows('Word:')
    const open = dialog().getByRole('link', { name: t('acp.signIn.open'), exact: true })
    assert.deepEqual([await open.getAttribute('href'), await open.getAttribute('target')], [DEVICE, '_blank'])
    await dialog().locator('code').getByText('WDJB-MJHT', { exact: true }).waitFor()
    // Before the screen, where nobody has to select them.
    assert.equal(await open.evaluate((node, screen) => Boolean(node.compareDocumentPosition(screen) & Node.DOCUMENT_POSITION_FOLLOWING), await screen().elementHandle()), true)
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await button('acp.signIn.copyCode', dialog()).click()
    await said('common.copied').waitFor()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'WDJB-MJHT')
    // Over plain HTTP the browser has no clipboard API. When it can copy nothing, the button says so.
    await page.evaluate(async () => {
      await navigator.clipboard.writeText('Before')
      Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
    })
    await button('acp.signIn.copyCode', dialog()).click()
    await said('common.copied').waitFor()
    await button('acp.signIn.copyCode', dialog()).waitFor()
    await page.evaluate(() => { document.execCommand = () => false })
    await button('acp.signIn.copyCode', dialog()).click()
    await said('code.copy.failed').waitFor()
    assert.equal(await page.evaluate(() => {
      delete document.execCommand
      delete navigator.clipboard
      return navigator.clipboard.readText()
    }), 'WDJB-MJHT')
    await shot('terminal')
    const { pid } = terminal.launches().at(-1)

    // The window closed, the attempt goes on; so does it with the page gone, as when a phone leaves for its browser.
    await page.keyboard.press('Escape')
    await dialog().waitFor({ state: 'detached' })
    await said('acp.signIn.running').waitFor()
    await iconOnItsLine(t('acp.signIn.running'))
    await shot('left')
    // A screen may show what was typed: it goes with the page of the agent.
    assert.ok((await sentAndKept(page)).includes('Word:'))
    await page.getByRole('tab', { name: t('cliSettings.tab.defaults'), exact: true }).click()
    await forgets('Word:')
    await page.getByRole('tab', { name: t('cliSettings.tab.general'), exact: true }).click()
    await button('acp.signIn.resume').click()
    await shows('Word:')
    const address = page.url()
    await page.close()
    page = await newPage()
    // The connection drops when it comes back, more times than a request is tried again.
    let drops = 3
    await page.route('**/api/acp-agents/*/sign-in', (route) => (drops-- > 0 ? route.abort() : route.continue()))
    await page.goto(address)
    await shows('Word:')
    assert.ok(drops < 0)
    await page.unroute('**/api/acp-agents/*/sign-in')
    // Without a network for a while: nothing is lost, and what ended meanwhile is read when it is back.
    await context.setOffline(true)
    await delay(1_500)
    assert.equal(await screen().count(), 1)
    await context.setOffline(false)
    await field(t('acp.signIn.answer')).fill('open sesame')
    await button('acp.signIn.enter', dialog()).click()
    await finish('acp.signIn.done')
    assert.deepEqual([terminal.launches().filter((launch) => launch.pid === pid).length, terminal.launches().at(-2).pid], [1, pid], 'one attempt, then its check')

    // Ready from the start, nothing proves what follows.
    await begin()
    await go()
    await shows('Word:')
    await field(t('acp.signIn.answer')).fill('open sesame')
    await field(t('acp.signIn.answer')).press('Enter')
    if (phone) {
      await dialog().getByText(t('acp.signIn.saved'), { exact: true }).waitFor()
      await shot('saved', page)
      await iconOnItsLine(t('acp.signIn.saved'))
    }
    await finish('acp.signIn.saved')

    // One that fails says why, and starts again from its method.
    await begin()
    await go()
    await shows('Word:')
    await field(t('acp.signIn.answer')).fill('wrong')
    await button('acp.signIn.enter', dialog()).click()
    await dialog().getByText(t('acp.signIn.failed')).waitFor()
    assert.match(await stoppedWith(1), /Word: wrong/)
    await shot('failed', page)
    // Begun again from elsewhere since: that one is shown, and goes on.
    const { startedAt } = await sent('post', `/api/acp-agents/${terminal.key}/sign-in`, { methodId: 'login' })
    await button('acp.signIn.retry', dialog()).click()
    await shows(/^Word:$/m)
    assert.equal((await sent('get', `/api/acp-agents/${terminal.key}/sign-in`)).startedAt, startedAt)
    // What was asked before a Stop, and answered after it, brings nothing back.
    const asked = Promise.withResolvers()
    const stopped = Promise.withResolvers()
    await page.route('**/api/acp-agents/*/sign-in', async (route) => {
      const response = await route.fetch()
      asked.resolve()
      await stopped.promise
      await route.fulfill({ response }).catch(() => {})
    }, { times: 1 })
    await asked.promise
    await button('acp.signIn.stop', dialog()).click()
    await dialog().getByRole('radio', { name: 'Fixture account', checked: true }).waitFor()
    stopped.resolve()
    await delay(500)
    assert.equal(await dialog().getByRole('radio').count(), 2)
    // Begun from elsewhere meanwhile: that one is shown rather than refused.
    await sent('post', `/api/acp-agents/${terminal.key}/sign-in`, { methodId: 'login' })
    await go()
    await shows('Word:')
    await button('acp.signIn.stop', dialog()).click()
    await dialog().getByRole('radio').first().waitFor()
    assert.equal(await sent('get', `/api/acp-agents/${terminal.key}/sign-in`), null)
    await button('common.cancel', dialog()).click()
    await sheetsClosed(page)

    // Through a page of its own. A new conversation leads there, and the one it refused.
    const browser = await locked('Browser', BROWSER)
    await page.goto(`/discussions/new?agent=${browser.key}`)
    await draftAgent(page, browser.name).waitFor()
    const signIn = page.getByRole('link', { name: t('acp.signIn.action'), exact: true })
    assert.equal(await signIn.getAttribute('href'), `/settings/${browser.key}?sign-in=1`)
    await page.locator('textarea').fill('Hello')
    await page.locator('textarea').press('Enter')
    await page.waitForURL((url) => !url.pathname.endsWith('/new'))
    await page.getByText(t('error.acp_sign_in_required', { agent: browser.name }), { exact: true }).last().waitFor()
    await signIn.click()
    await page.waitForURL(`**/settings/${browser.key}?sign-in=1`)
    await go()
    const authorize = new URL(await dialog().getByRole('link', { name: t('acp.signIn.open'), exact: true }).getAttribute('href'))
    const back = `${authorize.searchParams.get('redirect_uri')}?code=c1&state=`
    await shot('return', page)
    assert.equal(await screen().count(), 0, 'nothing to type in')
    const returned = dialog().getByRole('textbox', { name: t('acp.signIn.callback'), exact: true })
    await returned.fill(`${back}other`)
    await button('acp.signIn.callback.action', dialog()).click()
    await dialog().getByText(t('error.sign_in_callback_invalid'), { exact: true }).waitFor()
    await shot('return-refused', page)
    await returned.fill(`${back}${authorize.searchParams.get('state')}`)
    assert.equal(await dialog().getByRole('alert').count(), 0)
    await button('acp.signIn.callback.action', dialog()).click()
    await finish('acp.signIn.done')

    // With a key. One that something else uses is not replaced without a word.
    const keyed = await locked('Key', VARIABLES)
    const secret = `ACP_${keyed.name.toUpperCase()}_FIXTURE_API_KEY`
    await sent('put', '/api/secrets', { name: secret, value: 'left-over' })
    await sent('post', '/api/mcp/servers', { name: `tracker-${tour.name}`, transport: { type: 'http', url: 'https://tracker.example/mcp', headers: { Authorization: `{{secret.${secret}}}` } } })
    await begin()
    assert.equal(await dialog().getByRole('link', { name: t('acp.signIn.link') }).getAttribute('href'), 'https://login.example.test/keys')
    if (phone) await button('common.save', dialog()).click()
    else {
      // The foot of the window says what is missing.
      assert.equal(await button('common.save', dialog()).isDisabled(), true)
      await dialog().getByText(t('acp.signIn.missing', { name: 'API key' }), { exact: true }).waitFor()
    }
    assert.equal(await field('API key').evaluate((node) => node.validity.valueMissing), true)
    await paste(field('API key'), `${KEY}-1\nsecond line`)
    assert.deepEqual(await field('API key').evaluate((node) => [node.tagName, getComputedStyle(node).webkitTextSecurity]), ['TEXTAREA', 'disc'])
    await field(t('acp.signIn.optional', { name: 'FIXTURE_BASE_URL' })).fill('https://models.example.test')
    await shot('key', page)
    await button('common.save', dialog()).click()
    await dialog().getByText(t('acp.signIn.secretExists', { names: secret })).waitFor()
    await dialog().getByText(t('secrets.usedBy', { servers: `tracker-${tour.name}` }), { exact: true }).waitFor()
    await shot('key-taken', page)
    keyed.answers({ ...VARIABLES, stderr: 'fixture: bad key\n', exit: 3 })
    await button('acp.form.replaceSecret', dialog()).click()
    await dialog().getByText(t('acp.signIn.failed')).waitFor()
    assert.deepEqual(keyed.launches().at(-1).env, { FIXTURE_API_KEY: `${KEY}-1\nsecond line`, FIXTURE_BASE_URL: 'https://models.example.test' })
    // The way to type another stays, and nothing of the former is there.
    await button('acp.signIn.retry', dialog()).click()
    keyed.answers(VARIABLES)
    assert.deepEqual([await field('API key').inputValue(), await field('API key').getAttribute('type')], ['', 'password'])
    assert.equal(await field(t('acp.signIn.optional', { name: 'FIXTURE_BASE_URL' })).getAttribute('placeholder'), t('acp.signIn.keep'))
    await field('API key').fill(`${KEY}-2`)
    await field('API key').press('Enter')
    // Still in use elsewhere: asked again.
    await button('acp.form.replaceSecret', dialog()).click()
    // It opens sessions now, which it refused, and would with any key: only a message tries it.
    await finish('acp.signIn.saved')
    assert.deepEqual(keyed.launches().at(-1).env, { FIXTURE_API_KEY: `${KEY}-2`, FIXTURE_BASE_URL: 'https://models.example.test' })
    await forgets(KEY)

    // With a command that only its documentation tells.
    const configured = await locked('Command', { ...LOCKED, login: { args: ['configure'], screen: 'Provider: ', code: 'local' } })
    await begin()
    assert.deepEqual(await dialog().getByRole('radio').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-checked'))), ['true'])
    const argument = () => field(t('mcp.args.placeholder'))
    const savedArgs = async () => (await sent('get', '/api/acp-agents')).agents.find(({ key }) => key === configured.key).launch.signInArgs
    // The row there to begin with is no argument until something is typed in it.
    assert.equal(await argument().count(), 1)
    await go()
    await screen().waitFor()
    assert.deepEqual(await savedArgs(), [])
    await button('acp.signIn.stop', dialog()).click()
    await dialog().getByRole('radio').waitFor()
    for (const [index, value] of [...configured.args, 'configure'].entries()) {
      await button('mcp.args.add', dialog()).click()
      await argument().nth(index).fill(value)
    }
    await shot('command', page)
    await go()
    await shows('Provider:')
    await field(t('acp.signIn.answer')).fill('local')
    await button('acp.signIn.enter', dialog()).click()
    await finish('acp.signIn.done')
    assert.deepEqual(configured.launches().at(-1).args, [], 'the agent keeps its own arguments')
    assert.deepEqual(await savedArgs(), [...configured.args, 'configure'])

    // Its keys reach the program as they are, the answer apart from the Enter that follows it, and the terminal has the size of the view.
    await begin()
    assert.equal(await argument().last().inputValue(), 'configure', 'it is kept for the next time')
    for (let count = await argument().count(); count > 2; count--) await button('mcp.row.remove', dialog()).last().click()
    await argument().first().fill('-e')
    await argument().last().fill(ECHO)
    await go()
    await shows(/^columns: \d+$/m)
    const columns = Number((await screen().textContent()).match(/columns: (\d+)/)[1])
    assert.ok(tour.isMobile ? columns >= 40 && columns < 60 : columns >= 80, `${columns} columns`)
    assert.equal(await screen().evaluate((node) => node.scrollWidth <= node.clientWidth), true)
    const answer = field(t('acp.signIn.answer'))
    await answer.focus()
    for (const key of ['terminal.keys.down', 'terminal.view.key.escape', 'acp.signIn.key.space', 'acp.signIn.key.backspace']) {
      await button(key, dialog())[tour.hasTouch ? 'tap' : 'click']()
      assert.equal(await answer.evaluate((node) => node === document.activeElement), true, 'the keyboard of a phone stays')
    }
    await answer.press('ArrowUp')
    await answer.fill('sk-0123456789abcdef')
    assert.equal(await answer.getAttribute('type'), 'password', 'a key is not shown while it is typed')
    await answer.fill('two words')
    await shot('keys', page)
    await page.setViewportSize({ ...tour.viewport, width: tour.viewport.width === 390 ? 360 : 640 })
    await screen().getByText(/columns: \d+[^]*columns: \d+/).waitFor()
    await page.setViewportSize(tour.viewport)
    await screen().getByText(/columns: \d+[^]*columns: \d+[^]*columns: \d+/).waitFor()
    // Lost on the way, it is still there to send again, and its Enter did not go alone.
    await page.route('**/sign-in/input', (route) => route.abort())
    await answer.press('Enter')
    await dialog().getByRole('alert').waitFor()
    assert.equal(await answer.inputValue(), 'two words')
    await page.unroute('**/sign-in/input')
    await answer.press('Enter')
    const pieces = (await stoppedWith(4)).split('\n').filter((row) => row.startsWith('piece: ')).map((row) => decodeURIComponent(row.slice('piece: '.length)))
    assert.deepEqual(pieces, ['\x1b[B', '\x1b', ' ', '\x7f', '\x1b[A', 'two words', '\r'])
    await button('common.close', dialog()).last().click()

    // Turned off, nobody signs in to it.
    await page.getByRole('switch', { name: t('acp.offer.label', { agent: configured.name }), exact: true }).click()
    await said('acp.signIn.title').waitFor({ state: 'detached' })
    await context.close()
  }
  assert.deepEqual(stack.errors, [])
} finally {
  await stack.stop()
  left = kit.remove()
}
assert.deepEqual(left, [], 'no agent outlives the server')
console.log('sign-in of an added agent: at its terminal, through a page, with a key, with a command, left and found again')
