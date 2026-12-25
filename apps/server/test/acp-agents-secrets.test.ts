import assert from 'node:assert/strict'
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { mcpServers } from '@sillage/db'
import { acpSecretName, type AcpAgentDto, type AcpCheckDto, type AcpLaunch, type SecretListDto } from '@sillage/protocol'
import { acpRoutes, GOOSE } from './acp-routes-support.js'

const PLAIN = { command: process.execPath, args: ['--acp'] }
const refer = (secret: string) => `{{secret.${secret}}}`

/** An MCP server and an agent that use secrets of their own. */
async function harness(t: TestContext) {
  const h = await acpRoutes(t)
  h.secrets.put('SHARED', 'shared-value')
  h.db.insert(mcpServers).values({
    id: 'mcp', name: 'tracker', ownerId: 'admin', transport: JSON.stringify({ type: 'http', url: 'https://example.test', headers: { Authorization: `Bearer ${refer('SHARED')}` } }), createdAt: 1, updatedAt: 1,
  } as typeof mcpServers.$inferInsert).run()
  const env = { GOOSE_API_KEY: refer('ACP_GOOSE_API_KEY') }
  const launch = await h.launch({ env: Object.keys(env) }, { env })
  await h.add(launch, { secrets: { ACP_GOOSE_API_KEY: 'first-value' } })
  /** What the agent received at its last start. */
  const received = () => h.trace().findLast((entry) => entry.launch)!.launch!.env.GOOSE_API_KEY
  return { ...h, launch, received }
}

test('a stored secret is replaced only by a request that names it, whatever uses it', async (t) => {
  const h = await harness(t)
  assert.equal(h.received(), 'first-value')
  const { secrets } = (await h.call<SecretListDto>('GET', '/api/secrets')).body
  assert.deepEqual(secrets.map(({ name, usedBy }) => [name, usedBy]), [['ACP_GOOSE_API_KEY', ['Goose']], ['SHARED', ['tracker']]])

  const before = h.stored()
  const typed = { NEW: 'new-value', SHARED: 'other-value', ACP_GOOSE_API_KEY: 'second-value' }
  const kimi = { source: 'command', name: 'Kimi', launch: h.launch }
  const names = (...taken: string[]) => ({ refused: '409 agent_secret_exists', params: { names: taken.join(', '), usedBy: taken.map((name) => name === 'SHARED' ? 'tracker' : 'Goose').join(', ') } })
  assert.deepEqual(await h.refusal('POST', '/api/acp-agents', { ...kimi, secrets: typed }), names('SHARED', 'ACP_GOOSE_API_KEY'))
  assert.deepEqual(await h.refusal('POST', '/api/acp-agents', { ...kimi, secrets: typed, replaceSecrets: ['ACP_GOOSE_API_KEY'] }), names('SHARED'))
  assert.deepEqual(await h.refusal('PATCH', `/api/acp-agents/${GOOSE}`, { name: 'Other', secrets: typed, replaceSecrets: ['SHARED'] }), names('ACP_GOOSE_API_KEY'))
  // Nor does any other refusal leave one behind.
  assert.equal((await h.refusal('PATCH', `/api/acp-agents/${GOOSE}`, { launch: { ...h.launch, args: ['--token', 'x'] }, secrets: { NEW: 'x' } })).refused, '400 agent_secret_in_args')
  assert.equal(h.stored(), before)

  const starts = h.starts()
  const replaced = await h.call<{ agent: AcpAgentDto }>('PATCH', `/api/acp-agents/${GOOSE}`, { secrets: { ACP_GOOSE_API_KEY: 'second-value', NEW: 'new-value' }, replaceSecrets: ['ACP_GOOSE_API_KEY'] })
  assert.equal(replaced.status, 200, replaced.text)
  assert.doesNotMatch(replaced.text, /-value/)
  await h.agents.check(GOOSE)
  assert.deepEqual([h.received(), h.starts(), h.secrets.resolve('NEW'), h.secrets.resolve('SHARED')], ['second-value', starts + 1, 'new-value', 'shared-value'])

  // With another definition too: it starts once, as both now are.
  await h.call('PATCH', `/api/acp-agents/${GOOSE}`, { launch: { ...h.launch, passEnv: ['HOME'] }, secrets: { ACP_GOOSE_API_KEY: 'third-value' }, replaceSecrets: ['ACP_GOOSE_API_KEY'] })
  await h.agents.check(GOOSE)
  await delay(50)
  assert.deepEqual([h.received(), h.starts()], ['third-value', starts + 2])

  // What the former definition answers with the new value is not taken for the answer of this one.
  await h.call('PATCH', `/api/acp-agents/${GOOSE}`, { launch: { ...h.launch, command: 'sillage-test-no-such-agent' }, secrets: { ACP_GOOSE_API_KEY: 'last-value' }, replaceSecrets: ['ACP_GOOSE_API_KEY'] })
  await h.agents.check(GOOSE)
  assert.equal(h.agents.list()[0]!.handshake!.outcome, 'failed')

  // Restored, the agent gives its secret again, by the same rule.
  await h.call('DELETE', `/api/acp-agents/${GOOSE}`)
  assert.equal(h.secrets.has('ACP_GOOSE_API_KEY'), false)
  const again = { source: 'command', name: 'Goose', launch: h.launch }
  assert.deepEqual(await h.refusal('POST', `/api/acp-agents/${GOOSE}/restore`, { ...again, secrets: { SHARED: 'x' } }), names('SHARED'))
  assert.equal((await h.call('POST', `/api/acp-agents/${GOOSE}/restore`, { ...again, secrets: { ACP_GOOSE_API_KEY: 'fourth-value' } })).status, 201)
  await h.agents.check(GOOSE)
  assert.equal(h.received(), 'fourth-value')
})

test('the secret made for a variable goes with its agent, however long its name', async (t) => {
  const h = await acpRoutes(t)
  // Two that start alike past what the name of a secret may hold.
  const long = 'A_PROVIDER_WITH_A_NAME_THAT_TAKES_A_WHOLE_LINE_OF_THE_FORM_API_KEY'
  const variables = ['GOOSE_API_KEY', long, `${long}_2`]
  const names = variables.map((variable) => acpSecretName(GOOSE, variable))
  assert.equal(names[0], 'ACP_GOOSE_GOOSE_API_KEY')
  assert.equal(new Set(names).size, 3)

  const env = Object.fromEntries(variables.map((variable, index) => [variable, refer(names[index]!)]))
  await h.add(await h.launch({}, { env }), { secrets: Object.fromEntries(names.map((name) => [name, 'x'])) })
  h.secrets.put('MINE', 'x')
  assert.deepEqual(names.map((name) => h.secrets.has(name)), [true, true, true])
  assert.equal((await h.call('DELETE', `/api/acp-agents/${GOOSE}`)).status, 204)
  assert.deepEqual([...names, 'MINE'].map((name) => h.secrets.has(name)), [false, false, false, true])
})

test('a secret written in clear is refused wherever a definition is given, and what only looks like one is not', async (t) => {
  const h = await harness(t)
  const file = join(h.dir, 'key.json')
  await writeFile(file, '{}')
  await h.call('POST', '/api/acp-agents', { source: 'command', name: 'Old', launch: h.launch })
  await h.agents.check('acp-old')
  await h.call('DELETE', '/api/acp-agents/acp-old')
  const before = h.stored()
  /** Undefined when a definition is accepted, which is tried on the rules alone: nothing starts. */
  const refused = async (launch: Partial<AcpLaunch>) => {
    const answers = await Promise.all([
      h.refusal('POST', '/api/acp-agents', { source: 'command', name: 'Kimi', launch: { ...PLAIN, ...launch } }),
      h.refusal('PATCH', `/api/acp-agents/${GOOSE}`, { launch: { ...PLAIN, ...launch } }),
      h.refusal('POST', '/api/acp-agents/acp-old/restore', { source: 'command', name: 'Old', launch: { ...PLAIN, ...launch } }),
      h.refusal('POST', '/api/acp-agents/test', { launch: { ...PLAIN, ...launch } }),
    ])
    assert.deepEqual(answers, Array(4).fill(answers[0]))
    return answers[0]
  }
  const key = 'sk-live-0123456789abcdef'
  const inArgs: string[][] = [
    ['--api-key', 'x'], ['--api-key=x'], ['-token', 'x'], ['--openai.api_key=x'], ['OPENAI_API_KEY=x'], ['--env=OPENAI_API_KEY=x'], ['--auth', 'user:pass'],
    [key], [`--header=Authorization: Bearer x`], [`{"key":"${key}"}`], ['--db', 'postgres://user:pass@host/db'], [refer('SHARED')], [`--key=${refer('SHARED')}`],
  ]
  for (const args of inArgs) {
    // The third is a whole command line, pasted where only the program goes.
    for (const given of [{ args }, { signInArgs: args }, { command: `goose ${args.join(' ')}` }]) assert.deepEqual(await refused(given), { refused: '400 agent_secret_in_args', params: undefined }, args.join(' '))
  }
  for (const [name, value] of [['OPENAI_API_KEY', 'x'], ['GH_PAT', 'x'], ['ANYTHING', key], ['DATABASE_URL', 'postgres://user:pass@host/db'], ['KEY_FILE', join(h.dir, 'missing')], ['PRIVATE_KEY', `0x${'1'.repeat(64)}`]] as const) {
    assert.deepEqual(await refused({ env: { FIRST: 'fine', [name]: value } }), { refused: '400 agent_secret_in_clear', params: { name } }, name)
  }
  assert.equal(h.stored(), before)

  // A limit, a kind, an address or a file is not a secret, nor is an option that has no value.
  const args = ['--max-tokens', 'auto', '--auth-type=openai', '--key-file', file, '--token', file, '--api-key', '--verbose', '--port=80', 'token', 'x', 'https://example.test/a:b', '/opt/task-runner-for-everything', '--no-key']
  const env = { GOOSE_MAX_TOKENS: '4000', AUTH_PORT: '80', OPENAI_API_KEY: '', KEY_FILE: file, HTTPS_PROXY: 'http://user:pass@proxy:80', OPENAI_API_KEY_2: refer('SHARED') }
  const accepted = await h.call('PATCH', `/api/acp-agents/${GOOSE}`, { launch: { ...h.launch, args: [...h.launch.args, ...args], signInArgs: args, env } })
  assert.equal(accepted.status, 200, accepted.text)
  await h.agents.check(GOOSE)
  // Sent back as it is stored, a definition passes, whatever became of the file it names.
  await rm(file)
  const { launch } = h.agents.list()[0]!
  assert.equal((await h.call('PATCH', `/api/acp-agents/${GOOSE}`, { name: 'Renamed', launch: launch! })).status, 200)
  assert.equal((await h.call('PATCH', `/api/acp-agents/${GOOSE}`, { launch: { ...PLAIN, command: '/opt/the token tools/agent' } })).status, 200)
  await h.agents.check(GOOSE)
})

test('a refused form leaves nothing typed in the log', async (t) => {
  const h = await acpRoutes(t)
  const launch = { command: 'goose --key typed-command', args: ['--key', 'typed-argument'], signInArgs: ['typed-sign-in'], env: { KEY: 'typed-value', 'KEY=typed-line': '' } }
  // The names are what the schema refuses, one of them for the value pasted in it: the rest comes with them.
  const { refused } = await h.refusal('POST', '/api/acp-agents', { source: 'command', name: '', launch, secrets: { KEY: 'typed-secret', 'typed-swapped': 'KEY' } })
  assert.equal(refused, '400 validation_failed')
  const line = h.lines.find(({ msg }) => msg === 'request rejected by validation')!
  assert.deepEqual((line.body as { launch: AcpLaunch }).launch, { command: '[redacted]', args: '[redacted]', signInArgs: '[redacted]', env: '[redacted]' })
  assert.deepEqual((line.issues as { path: string[] }[]).map(({ path }) => path.join('.')).sort(), ['launch.env.[redacted]', 'name', 'secrets.[redacted]'])
  assert.doesNotMatch(JSON.stringify(h.lines), /typed-/)
})

test('a null character is refused where it is typed, and a stored one is told without its value', async (t) => {
  const h = await acpRoutes(t)
  const launch = await h.launch({})
  const typed = 'typed\0value'
  for (const [field, body] of Object.entries({
    'launch.command': { launch: { ...launch, command: typed } },
    'launch.args.0': { launch: { ...launch, args: [typed] } },
    'launch.signInArgs.0': { launch: { ...launch, signInArgs: [typed] } },
    'launch.env.MODE': { launch: { ...launch, env: { MODE: typed } } },
    'secrets.KEY': { launch, secrets: { KEY: typed } },
  })) {
    assert.deepEqual(await h.refusal('POST', '/api/acp-agents/test', body), { refused: '400 validation_failed', params: { detail: `${field}: Remove the null character.` } })
  }
  // The page of the secrets takes any value.
  h.secrets.put('KEY', typed)
  const { body } = await h.call<AcpCheckDto>('POST', '/api/acp-agents/test', { launch: { ...launch, env: { AGENT_KEY: refer('KEY') } } })
  assert.ok(body.outcome === 'failed')
  assert.deepEqual([body.failure.code, body.failure.message], ['acp_start_failed', 'The value of AGENT_KEY contains a null character, which no program can be given.'])
})

test('on Windows, a script that npm did not write is refused when it is saved', async (t) => {
  const h = await acpRoutes(t)
  const script = async (name: string, content: string) => {
    const path = join(h.dir, name)
    await writeFile(path, content, { mode: 0o755 })
    return path
  }
  const own = await script('own.cmd', '@echo off\r\nnode agent.js\r\n')
  const batch = await script('own.bat', '@echo off\r\n')
  const npm = await script('npm.cmd', '@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\goose\\cli.js" %*\r\n')
  const { platform } = process
  t.after(() => { Object.defineProperty(process, 'platform', { value: platform }) })
  const save = async (command: string) => {
    Object.defineProperty(process, 'platform', { value: 'win32' })
    const answer = await h.call<{ error?: { code: string } }>('POST', '/api/acp-agents', { source: 'command', name: 'Goose', launch: { command } })
    Object.defineProperty(process, 'platform', { value: platform })
    return answer.body.error?.code ?? answer.status
  }
  assert.deepEqual([await save(own), await save(batch)], Array(2).fill('agent_command_unsupported'))
  assert.equal(h.agents.list().length, 0)
  assert.equal(await save('nothing-here'), 201, 'one that is not installed yet can be')
  assert.equal(await save(npm), 201)
})
