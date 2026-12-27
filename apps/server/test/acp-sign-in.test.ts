import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { basename, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import type { InitializeResponse } from '@agentclientprotocol/sdk'
import { mcpServers } from '@sillage/db'
import type { AcpAgentDto, AcpAgentListDto, AcpCheckDto, AcpLaunch, AcpSignInDto } from '@sillage/protocol'
import { callbackTarget, relayCallback, returnsToLoopback } from '../src/acp-agents/callback-relay.js'
import { AcpSignIns, addressIn, codeIn, signInCommand, signInTerminal } from '../src/acp-agents/sign-in.js'
import type { AcpAdapter, AcpStartReport } from '../src/agents/acp/generic/adapter.js'
import { validateAntigravityCallback } from '../src/antigravity-accounts/login.js'
import { signInMethods } from '../src/agents/acp/generic/handshake.js'
import { TerminalScreen } from '../src/terminals/screen.js'
import { acpRoutes, FIXTURE, GOOSE } from './acp-routes-support.js'
import { captureProcessLogs } from './log-support.js'
import { goneWithin, killAfter, running } from './process-support.js'

const AGENT = `/api/acp-agents/${GOOSE}`
const SIGN_IN = `${AGENT}/sign-in`

/** An agent that opens nothing until someone signs in, then for good. */
const LOCKED = { signIn: { error: { code: -32000, message: 'Authentication required' }, variable: 'NEVER_SET', kept: true } }
const offers = (...authMethods: object[]) => ({ initialize: { authMethods } })
const TERMINAL = offers({ id: 'login', name: 'Log in', type: 'terminal', args: ['login', '--device'] })
const OWN = offers({ id: 'browser', name: 'Log in' })

async function harness(t: TestContext) {
  const logged = captureProcessLogs(t, 'trace')
  const h = await acpRoutes(t)
  const attempt = async () => (await h.call<AcpSignInDto | null>('GET', SIGN_IN)).body
  const start = async (body: object) => {
    const { status, text, body: attempt } = await h.call<AcpSignInDto>('POST', SIGN_IN, body)
    assert.equal(status, 201, text)
    return attempt
  }
  /** As the window that shows `seen` does, the attempt going on by default. */
  const end = async (seen?: AcpSignInDto) => {
    const { startedAt } = seen ?? (await attempt())!
    assert.equal((await h.call('DELETE', `${SIGN_IN}?startedAt=${startedAt}`)).status, 204)
  }
  /** The attempt, once it is as expected. */
  const once = async (met: (attempt: AcpSignInDto) => unknown, what: string) => {
    const deadline = Date.now() + 20_000
    for (;;) {
      const now = await attempt()
      if (now && met(now)) return now
      assert.ok(Date.now() < deadline, `${what} did not happen: ${JSON.stringify(now)}`)
      await delay(20)
    }
  }
  const over = () => once(({ phase }) => phase === 'done' || phase === 'failed', 'the end of the sign-in')
  const shows = (words: string) => once(({ screen }) => screen?.rows.join('').includes(words), words)
  const type = async (data: string) => assert.equal((await h.call('POST', `${SIGN_IN}/input`, { data })).status, 204)
  const state = async () => (await h.call<AcpAgentListDto>('GET', '/api/acp-agents')).body.agents[0]!.state
  const started = () => h.trace().flatMap(({ launch }) => (launch ? [launch] : []))
  /** Says `where` the words of a sign-in went, which should be nowhere but to whoever asked for them. */
  const leaks = (...words: string[]) => {
    const written = { log: JSON.stringify([h.lines, logged]), database: h.stored() }
    return Object.entries(written).flatMap(([where, text]) => words.filter((word) => text.includes(word)).map((word) => `${word} in the ${where}`))
  }
  const folders = () => readdir(join(h.root, '.check')).then((names) => names.filter((name) => name !== GOOSE))
  return { ...h, attempt, start, end, once, over, shows, type, state, started, leaks, folders }
}

test('each form of a terminal sign-in has its own command line', (t) => {
  const launch = { command: process.execPath, args: ['/opt/goose/cli.mjs', '--acp'] }
  const commandOf = (method: object) => {
    const { forms: [form] } = signInMethods({ protocolVersion: 1, authMethods: [{ id: 'login', name: 'Log in', ...method }] } as InitializeResponse)
    return signInCommand(launch, form!, process.env)
  }
  const standard = { type: 'terminal', args: ['--login'] }
  const older = (command: string) => ({ _meta: { 'terminal-auth': { type: 'terminal', label: 'Log in', command, args: ['login'] } } })
  assert.deepEqual(commandOf(standard), { command: process.execPath, args: [...launch.args, '--login'] })
  assert.deepEqual(commandOf(older(process.execPath)), { command: process.execPath, args: ['login'] }, 'the whole command, without that of the agent')
  assert.deepEqual(commandOf({ ...standard, ...older('/opt/goose/main.mjs') }), { command: process.execPath, args: [...launch.args, '--login'] }, 'both, as kimi sends them')
  assert.deepEqual(signInCommand(launch, null, process.env), launch, 'that of the administrator, whose arguments are already in place')

  const { platform } = process
  t.after(() => { Object.defineProperty(process, 'platform', { value: platform }) })
  Object.defineProperty(process, 'platform', { value: 'win32' })
  for (const script of ['C:\\goose\\main.mjs', 'C:\\goose\\main.js', 'C:\\goose\\MAIN.CJS']) {
    assert.deepEqual(commandOf(older(script)), { command: process.execPath, args: [script, 'login'] })
  }
})

test('the address to open is told from the others, and the code from what looks like one', () => {
  const authorize = 'https://example.test/start?state=s1&redirect_uri=http%3A%2F%2F127.0.0.1%3A4567%2Fcallback'
  for (const [words, address] of [
    [`Docs: https://login.example.test/docs\nOpen ${authorize}.\nListening on http://127.0.0.1:4567/callback`, authorize],
    ['Open https://example.test/device, or read https://example.test/docs', 'https://example.test/device'],
    ['Open https://login.example.test/first\nExpired. Open https://login.example.test/second', 'https://login.example.test/second'],
    ['(see <https://example.test/a>) or "https://example.test/b";', 'https://example.test/b'],
    ['Open http://localhost:4567/start in your browser!', 'http://localhost:4567/start'],
    ['http://[ and https:// lead nowhere', null],
  ] as const) assert.equal(addressIn(words), address, words)

  for (const [words, code] of [
    ['Enter WDJB-MJHT.', 'WDJB-MJHT'],
    ['Enter WDJB-MJHT. Expired: enter ABCD-12345.', 'ABCD-12345'],
    ['Your code is 123456', '123456'],
    ['Code: AB12CD34', 'AB12CD34'],
    ['In 2025-2026, session 3F2A-9C1B-77DE-1234', null],
    ['Enter the code REQUIRED on that page', null],
    ['Open https://example.test/device?user_code=WDJB-MJHT', null],
  ] as const) assert.equal(codeIn(words), code, words)
})

test('a terminal sign-in shows its screen, its address and its code to an administrator, takes what is typed, and is proven by a check', async (t) => {
  const h = await harness(t)
  const address = 'https://login.example.test/device?client=goose&scope=sessions'
  const scenario = { ...LOCKED, ...TERMINAL, env: ['GOOSE_API_KEY', 'NODE_ENV'], login: { args: ['login', '--device'], screen: `Open ${address} and enter WDJB-MJHT.\n\x1b]8;;https://example.test/docs\x07Docs\x1b]8;;\x07\n\x1b[1mWord:\x1b[0m `, code: 'open sesame' } }
  const launch = await h.launch(scenario, { env: { GOOSE_API_KEY: '{{secret.ACP_GOOSE_API_KEY}}' } })
  await h.add({ ...launch, args: [...launch.args, '--acp'] }, { secrets: { ACP_GOOSE_API_KEY: 'typed-value' } })
  assert.deepEqual([await h.state(), await h.attempt()], ['sign_in_required', null])

  const begun = await h.start({ methodId: 'login', columns: 40, rows: 6 })
  assert.deepEqual([begun.methodId, begun.phase, begun.proven, begun.error, begun.expiresAt - begun.startedAt], ['login', 'running', false, null, 15 * 60_000])
  const shown = await h.shows('Word:')
  // Too long for a row, as on a phone.
  assert.ok(shown.screen!.rows.every((row) => !row.includes(address)))
  assert.deepEqual([shown.url, shown.code, shown.callback, shown.screen!.columns, shown.screen!.rows.length], [address, 'WDJB-MJHT', false, 40, 6])
  const program = h.started().at(-1)!
  assert.deepEqual([program.args, program.env], [['--acp', 'login', '--device'], { GOOSE_API_KEY: 'typed-value', NODE_ENV: null }])
  assert.deepEqual(await h.folders(), [basename(program.cwd)], 'an empty folder of its own')

  assert.equal((await h.call('POST', `${SIGN_IN}/input`, { columns: 100, rows: 12 })).status, 204)
  const wide = await h.once(({ screen }) => screen?.columns === 100, 'the new size')
  assert.deepEqual([wide.screen!.rows.length, wide.url], [12, address])

  // Refused, what is typed is not written down either.
  assert.equal((await h.refusal('POST', `${SIGN_IN}/input`, { data: 'open sesame\r', columns: 80 })).refused, '400 validation_failed')
  await h.type('open sesame\r')
  const done = await h.over()
  assert.deepEqual([done.phase, done.proven, done.error, done.url, done.code, done.callback], ['done', true, null, null, null, false])
  assert.deepEqual([await h.state(), h.released], ['ready', [GOOSE]], 'an idle session would keep the former credentials')
  assert.deepEqual([await goneWithin(program.pid), await h.folders()], [true, []])
  assert.deepEqual(h.leaks('sesame', 'login.example.test', 'WDJB-MJHT', 'Word:', 'typed-value'), [])
})

test('the older form runs its own command, with its variables, in place of the agent’s', async (t) => {
  const h = await harness(t)
  const file = join(h.dir, 'scenario.json')
  const older = { command: FIXTURE, args: [file, 'sign-in'], env: { GOOSE_FLOW: 'device' } }
  const launch = await h.launch({
    ...LOCKED, ...offers({ id: 'login', name: 'Log in', _meta: { 'terminal-auth': older } }), env: ['GOOSE_FLOW'], login: { args: ['sign-in'], screen: 'Word: ', code: 'yes' },
  })
  await h.add({ ...launch, args: [...launch.args, '--acp'] })
  await h.start({ methodId: 'login' })
  assert.equal((await h.shows('Word:')).screen!.columns, 80)
  const { args, env } = h.started().at(-1)!
  assert.deepEqual([args, env], [['sign-in'], { GOOSE_FLOW: 'device' }])
  await h.type('yes\r')
  assert.deepEqual([(await h.over()).proven, h.started().at(-1)!.args], [true, ['--acp']])
})

test('a terminal sign-in that fails says why, and leaves its last screen', async (t) => {
  const h = await harness(t)
  const launch = await h.launch({ ...LOCKED, ...TERMINAL, login: { args: ['login', '--device'], screen: 'Word: ', code: 'right' } })
  await h.add(launch)
  await h.start({ methodId: 'login' })
  await h.shows('Word:')
  const starts = h.starts()
  await h.type('wrong\r')
  const failed = await h.over()
  assert.deepEqual([failed.phase, failed.error, failed.screen!.rows[0]], ['failed', 'The sign-in command stopped with code 1.', 'Word: wrong'])
  assert.deepEqual([h.starts(), await h.state()], [starts, 'sign_in_required'], 'nothing to check')

  const run = async (script: string) => {
    await h.call('PATCH', AGENT, { launch: { ...launch, signInArgs: ['-e', script] } })
    await h.agents.check(GOOSE)
    await h.start({ methodId: '' })
    return h.over()
  }
  assert.equal((await run("process.kill(process.pid, 'SIGTERM')")).error, 'The sign-in command was stopped by signal 15.')
  // A program that asks its terminal something waits for the answer.
  const asked = await run("process.stdin.setRawMode(true).once('data', (answer) => { process.stdout.write(JSON.stringify(String(answer))); process.exit(2) }); process.stdout.write('\\x1b[6n')")
  assert.equal(asked.screen!.rows[0], '"\\u001b[1;1R"')
  // It left as if all went well, and nobody signed in.
  const quiet = await run("process.stdout.write('Bye')")
  assert.deepEqual([quiet.phase, quiet.error, quiet.screen!.rows[0]], ['failed', 'The agent still asks for a sign-in.', 'Bye'])
  // The last words count most, and a loaded server is still reading when they are written.
  const { write } = TerminalScreen.prototype
  const slow = t.mock.method(TerminalScreen.prototype, 'write', function (this: TerminalScreen, data: string, parsed?: () => void) {
    setTimeout(() => write.call(this, data, parsed), 2)
  })
  assert.equal((await run("process.stdout.write('line\\n'.repeat(20_000) + 'last words'); process.exitCode = 1")).screen!.rows.at(-1), 'last words')
  slow.mock.restore()

  await h.call('PATCH', AGENT, { launch: { ...launch, command: 'sillage-test-no-such-agent', signInArgs: [] } })
  await h.agents.check(GOOSE)
  await h.start({ methodId: '' })
  assert.match((await h.over()).error!, /^sillage-test-no-such-agent was not found on the PATH/)
  assert.deepEqual(await h.folders(), [])
})

test('one sign-in at a time, and none outlives its agent nor the server', async (t) => {
  const h = await harness(t)
  await h.add(await h.launch({ ...LOCKED, ...TERMINAL, login: { args: ['login', '--device'], screen: 'Word: ', code: 'right' } }))
  const begin = async () => {
    await h.start({ methodId: 'login' })
    await h.shows('Word:')
    return h.started().at(-1)!.pid
  }
  const first = await begin()
  const starts = h.starts()
  assert.equal((await h.refusal('POST', SIGN_IN, { methodId: 'login' })).refused, '409 agent_sign_in_running')
  assert.equal((await h.refusal('DELETE', AGENT)).refused, '409 agent_busy')
  assert.deepEqual([running(first), await h.state()], [true, 'sign_in_required'])

  const former = (await h.attempt())!
  await h.end()
  assert.deepEqual([running(first), await h.attempt()], [false, null])
  // Nothing left to cancel.
  await h.end(former)

  const second = await begin()
  assert.equal(h.starts(), starts + 1, 'one that was cancelled is not checked')
  // A window left open elsewhere closes the attempt it shows, not the one begun since.
  await h.end(former)
  assert.deepEqual([running(second), (await h.attempt())!.phase], [true, 'running'])
  assert.equal((await h.call('DELETE', SIGN_IN)).status, 400, 'which one is to be said')
  await h.call('PATCH', AGENT, { enabled: false })
  assert.equal((await h.refusal('POST', SIGN_IN, { methodId: 'login' })).refused, '409 agent_disabled')
  assert.equal(await goneWithin(second, 5_000), true)
  while (h.agents.signInsOf(GOOSE).isOpen(GOOSE)) await delay(20)
  await h.call('PATCH', AGENT, { enabled: true })

  // A removal waits for the idle sessions to leave: one may begin to sign in meanwhile.
  await h.agents.check(GOOSE)
  const removal = h.agents.remove(GOOSE)
  h.agents.startSignIn(GOOSE, { methodId: 'login' })
  await assert.rejects(removal, { code: 'agent_busy' })
  await h.end()

  // Over, it is in nobody's way.
  await begin()
  await h.type('wrong\r')
  await h.over()
  assert.equal((await h.call('DELETE', AGENT)).status, 204)
  assert.equal((await h.refusal('GET', SIGN_IN)).refused, '409 agent_removed')

  const { launch } = (await h.call<{ agent: AcpAgentDto }>('POST', `${AGENT}/restore`, { source: 'command', name: 'Goose', launch: await h.launch({ ...LOCKED, ...TERMINAL, login: { args: ['login', '--device'], screen: 'Word: ', code: 'right' } }) })).body.agent
  assert.equal(launch.signInArgs, null)
  await h.agents.check(GOOSE)
  assert.equal(await h.attempt(), null, 'forgotten with the agent')
  const last = await begin()
  await h.agents.close()
  assert.deepEqual([running(last), await h.folders()], [false, []])
  assert.equal((await h.call('POST', SIGN_IN, { methodId: 'login' })).status, 500, 'nothing starts any more')
})

test('a program that ignores the end of its terminal, and never stops writing, is ended with what it started', { skip: process.platform === 'win32' }, async (t) => {
  const h = await harness(t)
  const pids = join(h.dir, 'pids')
  // How many pieces the emulator took, and the most it was given at once.
  let [taken, waiting, most] = [0, 0, 0]
  const { write } = TerminalScreen.prototype
  t.mock.method(TerminalScreen.prototype, 'write', function (this: TerminalScreen, data: string, parsed?: () => void) {
    most = Math.max(most, ++waiting)
    write.call(this, data, () => {
      waiting--
      taken++
      parsed?.()
    })
  })
  // Nothing takes the emulator longer than to clear its screen.
  const script = `
    process.on('SIGHUP', () => {})
    const child = require('node:child_process').spawn(process.execPath, ['-e', "process.on('SIGHUP', () => {}); setTimeout(() => {}, 60_000)"], { stdio: 'ignore' })
    require('node:fs').writeFileSync(${JSON.stringify(pids)}, process.pid + ' ' + child.pid)
    const flood = () => {
      process.stdout.write('flood' + '\\x1b[2J'.repeat(2_000))
      setImmediate(flood)
    }
    flood()
    setTimeout(() => process.exit(), 60_000)`
  await h.add(await h.launch(LOCKED, { signInArgs: ['-e', script] }))
  await h.start({ methodId: '' })
  await h.once(() => taken > 20, 'the flood')
  const [parent, child] = (await readFile(pids, 'utf8')).split(' ').map(Number) as [number, number]
  killAfter(t, parent, child)
  assert.equal(most, 1, 'it waits to be read, rather than fill the memory of the server')
  await h.end()
  assert.deepEqual([running(parent), running(child), await h.folders()], [false, false, []])
})

test('a program that asks its terminal without reading does not fill the server with answers', { skip: process.platform === 'win32' }, async (t) => {
  const h = await harness(t)
  await h.add(await h.launch(LOCKED, { signInArgs: [fileURLToPath(new URL('./fixtures/asks-without-reading.mjs', import.meta.url)), '60000'] }))
  await h.start({ methodId: '' })
  const shown = (await h.over()).screen!.rows.join('')
  const answers = Number(shown.match(/answers: (\d+)\./)?.[1])
  assert.ok(answers > 1_000 && answers < 40_000, shown)
})

test('an address is only handed back to a port of this machine, and what is answered there is not followed', async (t) => {
  const auth = (back: string, state = 's1') => `https://auth.example.test/authorize?state=${state}&redirect_uri=${encodeURIComponent(back)}`
  const relayed = (origin: string, pasted = `${origin}/callback?state=s1&code=c1`, state?: string) => {
    const address = auth(`${origin}/callback`, state)
    return [returnsToLoopback(address), callbackTarget(address, pasted)?.href ?? null]
  }
  const here = 'http://127.0.0.1:4567'
  for (const origin of [here, 'http://localhost:4567', 'http://[::1]:4567']) assert.deepEqual(relayed(origin), [true, `${origin}/callback?state=s1&code=c1`])
  const denied = `${here}/callback?state=s1&error=access_denied`
  assert.deepEqual(relayed(here, denied), [true, denied], 'the program is told of a refusal too')

  for (const origin of ['http://10.0.0.5:4567', 'http://auth.example.test:4567', 'http://127.0.0.1.example.test:4567', 'https://127.0.0.1:4567', 'http://127.0.0.1']) {
    assert.deepEqual(relayed(origin), [false, null], origin)
  }
  assert.deepEqual(relayed(here, `${here}/callback?state=&code=c1`, ''), [false, null], 'nothing tells this return from another')
  assert.deepEqual(relayed(here, 'http://:word@127.0.0.1:4567/callback?state=s1&code=c1'), [true, null])

  const asked: string[] = []
  const listen = async (name: string, location?: string) => {
    const server = createServer((_, response) => {
      asked.push(name)
      response.writeHead(location ? 302 : 200, location ? { location } : {}).end()
    }).listen(0, '127.0.0.1')
    t.after(() => server.close())
    await once(server, 'listening')
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  }
  const elsewhere = await listen('elsewhere')
  assert.deepEqual([await relayCallback(new URL(await listen('program', elsewhere))), asked], [true, ['program']])
})

test('a sign-in through the agent hands back the address the browser ended on, and no other', async (t) => {
  const h = await harness(t)
  await h.add(await h.launch({ ...LOCKED, ...OWN, replies: { authenticate: { before: [{ browser: { address: 'https://auth.example.test/authorize?user_code=ABCD-1234' } }] } } }))
  await h.start({ methodId: 'browser' })
  const { url, callback, screen, code } = await h.once((attempt) => attempt.url, 'the address')
  assert.deepEqual([callback, screen, code, new URL(url!).origin], [true, null, null, 'https://auth.example.test'])
  const { pid } = h.started().at(-1)!
  const back = `${new URL(url!).searchParams.get('redirect_uri')}?state=state-${pid}`
  const { port } = new URL(back)
  const hand = (pasted: string) => h.refusal('POST', `${SIGN_IN}/callback`, { url: pasted }).then(({ refused }) => refused)
  const asked = () => h.trace().flatMap(({ browser }) => browser ?? [])

  for (const pasted of [
    `${back}&code=private-code`.replace(port, String(Number(port) - 1)), `${back}&code=private-code`.replace('127.0.0.1', 'localhost'),
    `${back}&code=private-code`.replace('http:', 'https:'), `${back}&code=private-code`.replace('/callback', '/admin'),
    `${back}&code=private-code`.replace('state=state', 'state=other'), `${back.split('?')[0]}?code=private-code`, back,
    `${back}&code=private-code`.replace('http://', 'http://user:word@'), `${back}&code=private-code#top`, 'private-code', '',
  ]) assert.equal(await hand(pasted), '400 sign_in_callback_invalid', pasted)
  assert.deepEqual(asked(), [])
  assert.equal(await hand(`${back}&code=refused`), '400 sign_in_callback_invalid', 'the agent takes it or not')
  assert.equal((await h.refusal('POST', `${SIGN_IN}/callback`, { url: `${back}&code=private-code`, extra: 1 })).refused, '400 validation_failed')

  assert.equal((await h.call('POST', `${SIGN_IN}/callback`, { url: ` ${back}&code=private-code\n` })).status, 204)
  assert.deepEqual([(await h.over()).proven, await h.state(), await goneWithin(pid)], [true, 'ready', true])
  assert.equal(await hand(`${back}&code=private-code`), '400 sign_in_callback_invalid', 'nobody waits for it any more')
  assert.deepEqual(asked(), ['refused', 'private-code'].map((code) => `/callback?state=state-${pid}&code=${code}`))
  assert.deepEqual(h.leaks('private-code', 'auth.example.test'), [])
})

test('a sign-in through the agent may give its address in a question, and what it answers proves nothing', async (t) => {
  const h = await harness(t)
  const elicit = 'Enter the code ABCD-1234 on that page.'
  const form = { ask: { method: 'elicitation/create', params: { mode: 'form', message: 'Your key', requestedSchema: { type: 'object', properties: { key: { type: 'string' } } } } } }
  const scenario = { ...LOCKED, ...OWN, env: ['GOOSE_API_KEY'] }
  const played = (authenticate: object, signIn = {}) => h.launch({ ...scenario, signIn: { ...LOCKED.signIn, ...signIn }, replies: { authenticate } }, { env: { GOOSE_API_KEY: '{{secret.ACP_GOOSE_API_KEY}}' } })
  // Its key looks like a code.
  const key = 'WXYZ-9876'
  await h.add(await played({ before: [form, { browser: { address: `https://auth.example.test/authorize?key=${key}`, elicit: `${elicit} Your key is ${key}.` } }] }, { kept: false }), { secrets: { ACP_GOOSE_API_KEY: key } })
  await h.start({ methodId: 'browser' })
  const { url, code } = await h.once((attempt) => attempt.url && h.trace().filter(({ answer }) => answer).length > 1, 'the address')
  const { searchParams } = new URL(url!)
  assert.equal(searchParams.get('key'), '{{secret.ACP_GOOSE_API_KEY}}')
  assert.deepEqual([code, h.trace().flatMap(({ answer }) => answer ?? [])], ['ABCD-1234', [{ action: 'cancel' }, { action: 'accept' }]])
  assert.equal((await h.call('POST', `${SIGN_IN}/callback`, { url: `${searchParams.get('redirect_uri')}?state=${searchParams.get('state')}&code=x` })).status, 204)
  const empty = await h.over()
  assert.deepEqual([empty.phase, empty.error], ['failed', 'The agent still asks for a sign-in.'])

  for (const [authenticate, error] of [
    [{ error: { code: -32603, message: `The key ${key} is not valid` } }, /^The key \{\{secret\.ACP_GOOSE_API_KEY\}\} is not valid$/],
    [{ before: [{ stderr: `No keyring for ${key}\n` }, { wait: 50 }, { exit: 3 }] }, /^\S+ stopped \(code 3\)\.\nNo keyring for \{\{secret\.ACP_GOOSE_API_KEY\}\}$/],
  ] as const) {
    await played(authenticate)
    const starts = h.starts()
    await h.start({ methodId: 'browser' })
    const failed = await h.over()
    assert.match(failed.error!, error)
    assert.deepEqual([failed.phase, h.starts(), await goneWithin(h.started().at(-1)!.pid)], ['failed', starts + 1, true])
  }

  // Beside its frames, on its output as on its stderr.
  for (const pipe of ['line', 'stderr']) {
    await played({ before: [{ [pipe]: `Open \x1b[4mhttps://auth.example.test/${pipe}?key=${key}&a=1\x1b[0m and enter \x1b[1mABCD-1234\x1b[0m\n` }], silent: true })
    await h.start({ methodId: 'browser' })
    const { url, code } = await h.once((attempt) => attempt.url, 'the address')
    assert.deepEqual([decodeURI(url!), code], [`https://auth.example.test/${pipe}?key={{secret.ACP_GOOSE_API_KEY}}&a=1`, 'ABCD-1234'])
    await h.end()
  }
  assert.deepEqual(h.leaks('auth.example.test', 'ABCD-1234', key), [])

  // It would wait for its browser for ever.
  await played({ silent: true })
  const starts = h.starts()
  await h.start({ methodId: 'browser' })
  await h.once(() => h.starts() > starts && h.trace().at(-1)!.received?.method === 'authenticate', 'the request')
  await h.agents.close()
  assert.equal(running(h.started().at(-1)!.pid), false)
})

test('a key typed for a variable is a secret of the agent’s own, whatever else has that name', async (t) => {
  const h = await harness(t)
  const keyed = { signIn: { ...LOCKED.signIn, variable: 'OPENAI_API_KEY' }, env: ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'OPENAI_ORG'] }
  const vars = [{ name: 'OPENAI_API_KEY' }, { name: 'OPENAI_BASE_URL', secret: false, optional: true }, { name: 'OPENAI_ORG', secret: false, optional: true }]
  await h.add(await h.launch({ ...keyed, ...offers({ id: 'key', name: 'API key', type: 'env_var', vars }) }, { env: { OPENAI_ORG: 'former' } }))
  h.secrets.put('OPENAI_API_KEY', 'of-the-server')
  h.db.insert(mcpServers).values({
    id: 'mcp', name: 'tracker', ownerId: 'admin', transport: JSON.stringify({ type: 'http', url: 'https://example.test', headers: { Authorization: '{{secret.OPENAI_API_KEY}}' } }), createdAt: 1, updatedAt: 1,
  } as typeof mcpServers.$inferInsert).run()

  const before = h.stored()
  const refused = async (values?: object) => (await h.refusal('POST', SIGN_IN, { methodId: 'key', ...(values ? { values } : {}) })).refused
  assert.deepEqual([await refused(), await refused({ OPENAI_API_KEY: '' }), await refused({ OPENAI_API_KEY: 'a\0b' })], Array(3).fill('400 validation_failed'))
  assert.deepEqual([h.stored(), await h.attempt()], [before, null])

  const begun = await h.start({ methodId: 'key', values: { OPENAI_API_KEY: 'first-value', OPENAI_BASE_URL: 'https://models.example.test', OPENAI_ORG: '', UNKNOWN: 'other-value' } })
  assert.deepEqual([begun.phase, begun.screen, await refused({ OPENAI_API_KEY: 'other-value' })], ['checking', null, '409 agent_sign_in_running'])
  const done = await h.over()
  assert.deepEqual([done.phase, done.proven, await h.state()], ['done', true, 'ready'])
  const env = { OPENAI_API_KEY: '{{secret.ACP_GOOSE_OPENAI_API_KEY}}', OPENAI_BASE_URL: 'https://models.example.test', OPENAI_ORG: 'former' }
  assert.deepEqual(h.agents.list()[0]!.launch!.env, env)
  assert.deepEqual(h.started().at(-1)!.env, { ...env, OPENAI_API_KEY: 'first-value' })
  assert.deepEqual(['OPENAI_API_KEY', 'ACP_GOOSE_OPENAI_API_KEY'].map((name) => h.secrets.resolve(name)), ['of-the-server', 'first-value'])

  // Another key, for the same agent, and one where none was expected.
  await h.start({ methodId: 'key', values: { OPENAI_API_KEY: 'second-value', OPENAI_ORG: 'sk-live-0123456789abcdef' } })
  const again = await h.over()
  assert.deepEqual([again.phase, again.proven, h.started().at(-1)!.env.OPENAI_API_KEY], ['done', false, 'second-value'], 'it already opened sessions')
  assert.equal(h.agents.list()[0]!.launch!.env.OPENAI_ORG, '{{secret.ACP_GOOSE_OPENAI_ORG}}')

  // Something else came to use it.
  await h.call('POST', '/api/acp-agents', { source: 'command', name: 'Kimi', launch: { ...h.agents.list()[0]!.launch!, env: { KEY: env.OPENAI_API_KEY } } })
  await h.agents.check('acp-kimi')
  assert.deepEqual(await h.refusal('POST', SIGN_IN, { methodId: 'key', values: { OPENAI_API_KEY: 'third-value' } }), { refused: '409 agent_secret_exists', params: { names: 'ACP_GOOSE_OPENAI_API_KEY', usedBy: 'Goose, Kimi' } })
  assert.equal(h.secrets.resolve('ACP_GOOSE_OPENAI_API_KEY'), 'second-value')
  await h.start({ methodId: 'key', values: { OPENAI_API_KEY: 'third-value' }, replaceSecrets: ['ACP_GOOSE_OPENAI_API_KEY'] })
  assert.deepEqual([(await h.over()).phase, h.secrets.resolve('ACP_GOOSE_OPENAI_API_KEY')], ['done', 'third-value'], 'someone agreed to it')
  assert.deepEqual(h.leaks('first-value', 'second-value', 'third-value', 'other-value', 'sk-live-0123456789abcdef'), [])
})

test('a wrong key leaves the way to type another, wherever it stops the agent', async (t) => {
  const h = await harness(t)
  const keyed = { signIn: { ...LOCKED.signIn, variable: 'GOOSE_API_KEY' }, ...offers({ id: 'key', name: 'API key', type: 'env_var', vars: [{ name: 'GOOSE_API_KEY' }] }) }
  const refusing = { ...keyed, replies: { 'session/new': { error: { code: -32603, message: 'Invalid API key' } } } }
  const launch = await h.launch(keyed)
  await h.add(launch)
  const type = async (scenario: object, value: string) => {
    await h.launch(scenario)
    await h.start({ methodId: 'key', values: { GOOSE_API_KEY: value } })
    const { phase, proven, error } = await h.over()
    return { phase, proven, error, state: await h.state() }
  }
  const wrong = { phase: 'failed', proven: false, state: 'check_failed' }
  assert.deepEqual(await type({ stderr: 'Bad key\n', exit: 3 }, 'first'), { ...wrong, error: `${basename(process.execPath)} stopped (code 3).` })
  assert.deepEqual(await type(refusing, 'second'), { ...wrong, error: 'Invalid API key' })
  assert.deepEqual(await type(keyed, 'third'), { phase: 'done', proven: true, error: null, state: 'ready' })

  // It said what it offers before it failed, however its definition changed.
  await h.launch(refusing)
  await h.call('PATCH', AGENT, { launch: { ...launch, args: [...launch.args, '--acp'] } })
  await h.agents.check(GOOSE)
  assert.deepEqual(h.agents.list()[0]!.handshake!.authMethods.map(({ id }) => id), ['key'])
})

test('the command of an administrator signs in to an agent that offers nothing usable', async (t) => {
  const h = await harness(t)
  const launch = await h.launch({ ...LOCKED, login: { args: ['configure'], screen: 'Provider: ', code: 'local' } })
  await h.add({ ...launch, args: [...launch.args, 'acp'] })
  const unknown = { refused: '400 validation_failed', params: { detail: 'methodId: This agent does not offer it.' } }
  assert.deepEqual([await h.refusal('POST', SIGN_IN, { methodId: '' }), await h.refusal('POST', SIGN_IN, { methodId: 'login' })], [unknown, unknown])

  await h.call('PATCH', AGENT, { launch: { ...launch, args: [...launch.args, 'acp'], signInArgs: [...launch.args, 'configure'] } })
  await h.agents.check(GOOSE)
  await h.start({ methodId: '' })
  await h.shows('Provider:')
  assert.deepEqual(h.started().at(-1)!.args, ['configure'], 'in place of the arguments of the agent')
  await h.type('local\r')
  assert.deepEqual([(await h.over()).proven, h.started().at(-1)!.args], [true, ['acp']])
})

test('an agent that opened sessions before proves nothing by opening one more', async (t) => {
  const h = await harness(t)
  await h.add(await h.launch({ ...TERMINAL, login: { args: ['login', '--device'], screen: 'Word: ', code: 'right' } }))
  const signIn = async () => {
    await h.start({ methodId: 'login' })
    await h.shows('Word:')
    await h.type('right\r')
    const { phase, proven, error } = await h.over()
    return { phase, proven, error }
  }
  /** A session said what the agent refused for want of a sign-in: to open, or a message once open. */
  const refused = (answer: AcpStartReport['answer']) => (h.agents.adapter(GOOSE) as AcpAdapter).host.recordStart({ answer, failure: { at: 1, code: 'acp_sign_in_required', stage: 'session', message: 'No key', stderr: '' } })
  const answers = { phase: 'done', error: null }
  assert.deepEqual(await signIn(), { ...answers, proven: false })
  // As glm-acp-agent does.
  refused(null)
  assert.deepEqual([await h.state(), await signIn()], ['sign_in_required', { ...answers, proven: false }])
  const { agent, capabilities } = h.agents.list()[0]!.handshake!
  refused({ agent, capabilities: capabilities! })
  assert.deepEqual([await h.state(), await signIn()], ['sign_in_required', { ...answers, proven: true }])
  assert.deepEqual(await signIn(), { ...answers, proven: false })
})

test('a definition that changed during its sign-in is not proven by it', async (t) => {
  const h = await harness(t)
  const launch = await h.launch({ ...LOCKED, ...TERMINAL, login: { args: ['login', '--device'], screen: 'Word: ', code: 'right' } })
  await h.add(launch)
  await h.start({ methodId: 'login' })
  await h.shows('Word:')
  // Another agent, for all one knows, and it opens sessions.
  await h.call('PATCH', AGENT, { launch: { ...launch, env: { GOOSE_FLOW: 'other' } } })
  await h.type('right\r')
  const { phase, proven } = await h.over()
  assert.deepEqual([phase, proven, await h.state()], ['done', false, 'ready'])
})

test('the check of a sign-in starts after it, whatever another one was about to say', async (t) => {
  const h = await harness(t)
  await h.add(await h.launch({ ...LOCKED, ...TERMINAL, login: { args: ['login', '--device'], screen: 'Word: ', code: 'right' }, replies: { initialize: { wait: 1_000 } } }))
  await h.start({ methodId: 'login' })
  await h.shows('Word:')
  const starts = h.starts()
  const former = h.call<AcpCheckDto>('POST', `${AGENT}/check`)
  while (h.starts() === starts) await delay(20)
  await h.type('right\r')
  assert.equal((await former).body.outcome, 'sign_in')
  assert.deepEqual([(await h.over()).phase, h.starts()], ['done', starts + 2])
})

test('a secret of the agent is not shown by its terminal, cut by the end of a row or not', async (t) => {
  const h = await harness(t)
  const script = "process.stdout.write('key '.repeat(5) + process.env.GOOSE_API_KEY + '\\n\\x1b]8;;https://login.example.test/?key=' + process.env.GOOSE_API_KEY + '&client=goose\\x07here\\x1b]8;;\\x07 ' + process.env.GOOSE_API_KEY); setTimeout(() => {}, 60_000)"
  await h.add(await h.launch(LOCKED, { env: { GOOSE_API_KEY: '{{secret.ACP_GOOSE_API_KEY}}' }, signInArgs: ['-e', script] }), { secrets: { ACP_GOOSE_API_KEY: 'typed-value-0123456789' } })
  await h.start({ methodId: '', columns: 30, rows: 8 })
  const { screen, url } = await h.shows('here')
  const hidden = '{{secret.ACP_GOOSE_API_KEY}}'
  assert.ok(screen!.rows.every((row) => row.length <= 30))
  assert.equal(screen!.rows.join(''), `${'key '.repeat(5)}${hidden}here ${hidden}`)
  assert.equal(decodeURI(url!), `https://login.example.test/?key=${hidden}&client=goose`)
  await h.end()

  const drawn = async (written: string) => {
    const [launch] = h.agents.list().map(({ launch }) => launch!)
    await h.call('PATCH', AGENT, { launch: { ...launch, signInArgs: ['-e', `const key = process.env.GOOSE_API_KEY; process.stdout.write(${written} + '\\r\\nend'); setTimeout(() => {}, 60_000)`] } })
    await h.start({ methodId: '', columns: 30, rows: 5 })
    const { screen, url } = await h.shows('end')
    await h.end()
    return { text: screen!.rows.join(''), url }
  }
  // Cut by the program itself, after characters of two columns.
  assert.equal((await drawn("'\u5bc6\u94a5 ' + 'x'.repeat(13) + key.slice(0, 12) + '\\r\\n' + key.slice(12)")).text, `\u5bc6\u94a5 ${'x'.repeat(13)}${hidden}end`)
  // Begun above the view, like the address above a picture of it.
  const scrolled = await drawn("'https://login.example.test/device\\r\\n' + 'x'.repeat(20) + key + '\\r\\n#\\r\\n#\\r\\n#'")
  assert.equal(scrolled.url, 'https://login.example.test/device')
  assert.equal(scrolled.text, `${hidden.slice(10)}###end`)
  // Wholly above it, a line that takes more rows without its secret stays there.
  assert.equal((await drawn("'x'.repeat(7) + key + '\\r\\n#\\r\\n#\\r\\n#\\r\\n#'")).text, '####end')
})

test('a sign-in nobody finishes ends by itself, then is forgotten', async (t) => {
  const h = await harness(t)
  const [file, told] = [join(h.dir, 'pid'), join(h.dir, 'told')]
  const launch: AcpLaunch = await h.launch({})
  const signIns = new AcpSignIns((run) => run(h.dir), 1_000)
  t.after(() => signIns.close())
  let checks = 0
  signIns.start(GOOSE, {
    methodId: '', refused: 1,
    program: signInTerminal({ ...launch, args: ['-e', `
      const { writeFileSync } = require('node:fs')
      process.on('SIGHUP', () => { writeFileSync(${JSON.stringify(told)}, ''); process.exit() })
      writeFileSync(${JSON.stringify(file)}, String(process.pid)); process.stdout.write('Word: '); setTimeout(() => {}, 60_000)`], registryEnv: {}, secrets: {} }, null, {}),
    check: async () => { checks++; throw new Error('nothing to check') },
  })
  const reaches = async (met: () => boolean) => { for (const deadline = Date.now() + 10_000; !met(); await delay(20)) assert.ok(Date.now() < deadline) }
  await reaches(() => signIns.get(GOOSE)!.phase === 'failed')
  const { error, screen } = signIns.get(GOOSE)!
  assert.deepEqual([error, screen!.rows[0], checks, signIns.isOpen(GOOSE)], ['Nobody finished the sign-in in time.', 'Word: ', 0, false])
  assert.deepEqual([running(Number(await readFile(file, 'utf8'))), existsSync(told) || process.platform === 'win32'], [false, true], 'it could end its own way')
  await reaches(() => signIns.get(GOOSE) === null)

  // The end of the former one is not that of the next.
  let stop!: (reason: Error) => void
  const answer = new Promise<AcpCheckDto>((_, reject) => { stop = reject })
  const typed = { methodId: '', refused: 1, program: null }
  signIns.start(GOOSE, { ...typed, check: async () => { throw new Error('refused') } })
  await reaches(() => signIns.get(GOOSE)!.phase === 'failed')
  signIns.start(GOOSE, { ...typed, check: () => answer })
  await delay(1_200)
  assert.equal(signIns.get(GOOSE)!.phase, 'checking')
  stop(new Error('stopped'))
})

test('the relay they share leaves the sign-in of Antigravity as strict as it was', () => {
  const google = (redirect: string) => `https://accounts.google.com/o/oauth2/auth?state=s1&redirect_uri=${encodeURIComponent(redirect)}`
  const back = 'http://127.0.0.1:4567/callback'
  const pasted = `${back}?state=s1&code=c1`
  assert.equal(validateAntigravityCallback(google(back), pasted).href, pasted)
  for (const [auth, callback] of [
    [google(back).replace('accounts.google.com', 'accounts.example.test'), pasted],
    [google(back.replace('127.0.0.1', 'localhost')), pasted.replace('127.0.0.1', 'localhost')],
    [google(back.replace(':4567', '')), pasted.replace(':4567', '')],
    [google(back), pasted.replace('s1', 's2')],
  ] as const) assert.throws(() => validateAntigravityCallback(auth, callback), { message: 'This callback does not belong to the pending Google sign-in.' })
})
