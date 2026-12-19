import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test, type TestContext } from 'node:test'
import type { OpencodeCustomProviderDto } from '@sillage/protocol'
import { probeEndpoint, toProviderConfig } from '../src/agents/opencode/custom-providers.js'
import { OpencodeCatalog } from '../src/agents/opencode/model-catalog.js'
import { OpencodeProviders, OpencodeProvidersUnsupported } from '../src/agents/opencode/providers.js'
import { DomainError } from '../src/http/errors.js'
import { OpencodeRunnerSwitch } from '../src/agents/opencode/runner-switch.js'
import { context, fixture } from './opencode-support.js'
import { fixture2, runner2Fixture } from './opencode2-support.js'

/** Providers on the fake 2.x server; the kept server is closed with the test. */
async function providersFixture(t: TestContext, declared: Record<string, unknown> = {}) {
  const transport = await fixture2(t)
  let changes = 0
  const providers = new OpencodeProviders(async () => transport.binary, () => { changes++ }, () => declared)
  transport.onClose(() => providers.close())
  return { ...transport, providers, changes: () => changes, find: async (id: string) => (await providers.list()).find((provider) => provider.id === id)! }
}

test('fournisseurs OpenCode 2 : clé transmise une fois, jamais relue, catalogue invalidé', async (t) => {
  const { providers, records, changes, find } = await providersFixture(t)

  // Connected providers first: an environment variable counts. `env` is no method to start.
  const listed = await providers.list()
  assert.deepEqual(listed.slice(0, 2).map((provider) => [provider.id, provider.methods.length, provider.connections]),
    [['vertex', 0, [{ type: 'env', name: 'GOOGLE_CLOUD_PROJECT', needsAuth: null }]], ['anthropic', 1, []]])
  assert.deepEqual((await find('zeta')).methods, [{ type: 'key', label: null, fields: [] }])

  await providers.connect('anthropic', { method: 'key', key: 'sk-typed', label: 'Work' })
  assert.deepEqual((await find('anthropic')).connections,
    [{ type: 'credential', id: 'cred_1', label: 'Work', method: 'key', active: true, identity: null, needsAuth: null }])
  assert.equal(JSON.stringify(await providers.list()).includes('sk-typed'), false)
  const sent = (await records()).filter((record) => record.path === '/api/integration/anthropic/connect/key')
  assert.deepEqual(sent.map((record) => record.body), [{ key: 'sk-typed', label: 'Work' }])
  // Keys are read back by GET /api/credential: Sillage never asks.
  assert.equal((await records()).some((record) => record.method === 'GET' && record.path === '/api/credential'), false)

  await providers.disconnect('cred_1')
  assert.deepEqual((await find('anthropic')).connections, [])
  assert.equal(changes(), 2)
})

test("fournisseurs OpenCode 2 : formulaire d'une méthode, transmis avec la clé", async (t) => {
  const { providers, records, find } = await providersFixture(t)
  const [method] = (await find('azure')).methods
  assert.deepEqual(method, { type: 'key', label: 'API key', fields: [{
    key: 'resourceName', type: 'string', title: 'Enter Azure Resource Name', description: null, required: true,
    placeholder: 'e.g. my-models', options: [], custom: false, default: null, hidden: false, when: [],
  }] })
  // OpenCode names the field it misses: its words reach the caller.
  await assert.rejects(providers.connect('azure', { method: 'key', key: 'k' }), /Missing required form field: resourceName/)
  await providers.connect('azure', { method: 'key', key: 'k', answer: { resourceName: 'my-models' } })
  assert.deepEqual((await records()).filter((record) => record.path === '/api/integration/azure/connect/key').at(-1)?.body,
    { key: 'k', answer: { resourceName: 'my-models' } })
})

test('fournisseurs OpenCode 2 : plusieurs comptes, le premier listé est l’actif', async (t) => {
  const { providers, find } = await providersFixture(t)
  await providers.connect('anthropic', { method: 'key', key: 'one', label: 'Perso' })
  await providers.connect('anthropic', { method: 'key', key: 'two', label: 'Pro' })
  const accounts = async () => (await find('anthropic')).connections.map((connection) => connection.type === 'credential' ? [connection.label, connection.active] : null)
  assert.deepEqual(await accounts(), [['Pro', true], ['Perso', false]])
  await providers.activate('cred_1')
  await providers.rename('cred_1', 'Maison')
  assert.deepEqual(await accounts(), [['Maison', true], ['Pro', false]])
  await providers.disconnectAll('anthropic')
  assert.deepEqual(await accounts(), [])
})

test('fournisseurs OpenCode 2 : connexion par code d’appareil, suivie jusqu’au bout', async (t) => {
  const { providers, changes, find, records } = await providersFixture(t)
  const [method] = (await find('github-copilot')).methods
  assert.equal(method?.type, 'oauth')
  assert.deepEqual(method?.type === 'oauth' && method.fields.map((field) => [field.key, field.options.map((option) => option.value), field.when]), [
    ['deploymentType', ['github.com', 'enterprise'], []],
    ['enterpriseUrl', [], [{ key: 'deploymentType', op: 'eq', value: 'enterprise' }]],
  ])

  const attempt = await providers.begin('github-copilot', { method: 'oauth', methodId: 'device', answer: { deploymentType: 'github.com' }, label: 'Travail' })
  assert.deepEqual({ ...attempt, expiresAt: 0 }, { id: 'con_1', url: 'https://github.com/login/device', instructions: 'Enter code: 6D96-40AE', notice: null, input: 'none', expiresAt: 0 })
  assert.deepEqual(await providers.status(attempt.id), { status: 'pending', message: null })
  assert.equal(changes(), 0)
  assert.deepEqual(await providers.status(attempt.id), { status: 'complete', message: null })
  assert.equal(changes(), 1)
  // Over: the attempt is forgotten, and asking again does not reach OpenCode.
  const polls = (await records()).length
  assert.deepEqual(await providers.status(attempt.id), { status: 'expired', message: null })
  assert.equal((await records()).length, polls)
  assert.deepEqual((await find('github-copilot')).connections,
    [{ type: 'credential', id: 'cred_1', label: 'Travail', method: 'oauth', active: true, identity: 'octocat', needsAuth: null }])
})

test('fournisseurs OpenCode 2 : navigateur ailleurs, l’adresse de retour se colle', async (t) => {
  const { providers, find } = await providersFixture(t)
  const attempt = await providers.begin('openai', { method: 'oauth', methodId: 'chatgpt-browser' })
  assert.equal(attempt.input, 'redirect')
  // What the provider wants read first comes along, in its words.
  assert.equal(attempt.notice, 'Requests on this plan follow the Unpaid Services Terms.')
  assert.equal((await providers.status(attempt.id)).status, 'pending')
  await assert.rejects(providers.complete(attempt.id, 'wrong'), /Invalid authorization code/)
  await providers.complete(attempt.id, 'http://localhost:1455/auth/callback?code=abc')
  // The automatic attempt reports through its status.
  assert.equal((await providers.status(attempt.id)).status, 'complete')
  assert.equal((await find('openai')).connections.length, 1)

  // A code-based attempt is stored by the paste itself, and OpenCode forgets it at once.
  const coded = await providers.begin('openai', { method: 'oauth', methodId: 'pasted-code' })
  assert.equal(coded.input, 'code')
  await providers.complete(coded.id, '1234')
  assert.equal((await providers.status(coded.id)).status, 'complete')
  assert.equal((await find('openai')).connections.length, 2)
})

test('fournisseurs OpenCode 2 : abandon, commande et identifiants externes', async (t) => {
  const { providers, records, find } = await providersFixture(t)
  const abandoned = await providers.begin('openai', { method: 'oauth', methodId: 'chatgpt-browser' })
  await providers.cancel(abandoned.id)
  assert.ok((await records()).some((record) => record.method === 'DELETE' && record.path === `/api/integration/openai/connect/oauth/${abandoned.id}`))
  assert.equal((await providers.status(abandoned.id)).status, 'expired')

  const [command] = (await find('gcloud')).methods
  assert.deepEqual(command, { type: 'command', id: 'token', label: 'gcloud token', command: ['gcloud', 'auth', 'print-access-token'] })
  const attempt = await providers.begin('gcloud', { method: 'command', methodId: 'token' })
  assert.deepEqual({ url: attempt.url, input: attempt.input }, { url: null, input: 'none' })
  // What the command prints while it runs is shown as it comes.
  assert.deepEqual(await providers.status(attempt.id), { status: 'pending', message: 'Waiting for gcloud…' })
  assert.equal((await providers.status(attempt.id)).status, 'complete')

  await providers.connect('claude-agent', { method: 'external', methodId: 'claude-login' })
  assert.deepEqual((await find('claude-agent')).connections, [{
    type: 'credential', id: 'cred_2', label: 'claude-agent', method: 'external', active: true, identity: null,
    needsAuth: { message: 'Claude Code is not logged in.', url: null },
  }])
})

test('fournisseurs OpenCode 2 : un fournisseur déclaré dans Sillage arrive partout', async (t) => {
  const acme: OpencodeCustomProviderDto = { id: 'acme', name: 'Acme', kind: 'openai', baseUrl: 'http://127.0.0.1:9/v1', models: ['qwen3-coder', 'tiny'] }
  const declared = { acme: toProviderConfig(acme), ollama: toProviderConfig({ id: 'ollama', name: 'Ollama', kind: 'ollama', baseUrl: 'http://gpu:11434/v1', models: [] }) }
  assert.deepEqual(declared, {
    acme: { name: 'Acme', package: '@opencode/ai/providers/openai-compatible', settings: { baseURL: 'http://127.0.0.1:9/v1' }, models: { 'qwen3-coder': {}, tiny: {} } },
    // A runtime keeps OpenCode's package and discovery: only its address moves.
    ollama: { settings: { baseURL: 'http://gpu:11434/v1' } },
  })

  // The providers page: listed as declared, and connectable by key like any other.
  const { providers, find, launch, binary } = await providersFixture(t, declared)
  assert.deepEqual([(await find('acme')).custom, (await find('anthropic')).custom], [true, false])
  assert.deepEqual((await launch()).config, { update: 'disable', providers: declared })
  await providers.connect('acme', { method: 'key', key: 'sk-acme' })
  assert.equal((await find('acme')).connections.length, 1)
  // A change of declaration starts the kept server over, with the new configuration.
  const first = (await launch() as { pid?: number }).pid
  providers.reset()
  await providers.list()
  assert.notEqual((await launch() as { pid?: number }).pid, first)

  // Catalogs too, or the models of a declared provider would never be offered. They come after
  // the first list, the runtime's once it has answered: the probe waits for them.
  const mine = (listing: { models: { value: string; provider: string }[] }) => listing.models.filter((model) => model.provider in declared).map((model) => model.value)
  assert.deepEqual(mine(await new OpencodeCatalog(async () => binary, () => declared).list()), ['acme/qwen3-coder', 'acme/tiny', 'ollama/qwen3-coder:latest'])
  assert.deepEqual((await launch()).config, { update: 'disable', providers: declared })

  // A runtime that is off lists nothing: the probe gives up, and asks again sooner than usual.
  const off = { ...declared, ollama: { settings: { baseURL: 'http://off:11434/v1' } } }
  const catalog = new OpencodeCatalog(async () => binary, () => off, { fillMs: 2000, partialTtlMs: 300 })
  assert.deepEqual(mine(await catalog.list()), ['acme/qwen3-coder', 'acme/tiny'])
  const probed = (await launch() as { pid?: number }).pid
  await catalog.list()
  assert.equal((await launch() as { pid?: number }).pid, probed, 'kept while it is fresh')
  await new Promise((resolve) => setTimeout(resolve, 400))
  await catalog.list()
  assert.notEqual((await launch() as { pid?: number }).pid, probed, 'asked again once the short delay has passed')
  catalog.invalidate()
})

test('fournisseurs OpenCode 2 : une conversation reçoit les fournisseurs déclarés à son lancement', async (t) => {
  const declared = { acme: { name: 'Acme' } }
  const transport = await fixture2(t)
  const runner = new OpencodeRunnerSwitch(context({ cwd: transport.cwd, binary: transport.binary }).ctx, () => declared)
  transport.onClose(() => runner.stop())
  await runner.start()
  assert.deepEqual((await transport.launch()).config.providers, declared)

  // Without any, the launch configuration is what it always was.
  const plain = await runner2Fixture(t)
  assert.equal('providers' in (await plain.launch()).config, false)
})

test('fournisseurs OpenCode : la 1.x est refusée, sans rien écrire', async (t) => {
  const { binary } = await fixture(t)
  const providers = new OpencodeProviders(async () => binary, () => assert.fail('nothing changed'))
  await assert.rejects(providers.list(), OpencodeProvidersUnsupported)
  await assert.rejects(providers.connect('anthropic', { method: 'key', key: 'sk-typed' }), OpencodeProvidersUnsupported)
  await assert.rejects(providers.begin('openai', { method: 'oauth', methodId: 'x' }), OpencodeProvidersUnsupported)
})

test('adresse personnalisée : les modèles se lisent avant d’enregistrer, avec la clé tapée', async (t) => {
  const seen: { url: string | undefined; authorization: string | undefined; apiKey: string | undefined }[] = []
  const server = createServer((request, response) => {
    seen.push({ url: request.url, authorization: request.headers.authorization, apiKey: request.headers['x-api-key'] as string | undefined })
    response.setHeader('content-type', 'application/json')
    if (request.url === '/v1/models') return response.end(JSON.stringify({ data: [{ id: 'tiny' }, { id: 'qwen3-coder' }, { id: 'tiny' }] }))
    if (request.url === '/api/tags') return response.end(JSON.stringify({ models: [{ name: 'llama4:8b', model: 'llama4:8b' }] }))
    if (request.url === '/broken/models') return response.end('<html>')
    response.statusCode = 401
    response.end('{}')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  assert.deepEqual(await probeEndpoint('openai', `${base}/v1/`, 'sk-typed'), ['qwen3-coder', 'tiny'])
  assert.deepEqual(await probeEndpoint('anthropic', `${base}/v1`, 'sk-ant'), ['qwen3-coder', 'tiny'])
  // Ollama's own listing, at the address its `/v1` is derived from.
  assert.deepEqual(await probeEndpoint('ollama', `${base}/v1`), ['llama4:8b'])
  assert.deepEqual(seen.map((request) => [request.url, request.authorization, request.apiKey]), [
    ['/v1/models', 'Bearer sk-typed', undefined], ['/v1/models', undefined, 'sk-ant'], ['/api/tags', undefined, undefined],
  ])

  const refused = (promise: Promise<unknown>, reason: RegExp) => assert.rejects(promise, (err: unknown) =>
    err instanceof DomainError && err.code === 'opencode_endpoint_unreachable' && reason.test(String(err.params?.reason)))
  await refused(probeEndpoint('openai', `${base}/denied`), /HTTP 401/)
  await refused(probeEndpoint('openai', `${base}/broken`), /not JSON/)
  await refused(probeEndpoint('openai', 'http://127.0.0.1:9/v1'), /./)
})
