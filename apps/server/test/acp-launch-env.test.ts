import assert from 'node:assert/strict'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { AcpLaunchError, inheritedEnv, launchEnv, resolveCommand, withheldEnv } from '../src/agents/acp/generic/launch-env.js'
import { redactor } from '../src/agents/acp/generic/redact.js'
import { sessionGitEnv } from '../src/git-credential/session-env.js'

/** The environment of an added agent (docs/ACP-AGENTS.md, « Launch environment »). */

const SERVER = {
  PATH: '/usr/bin', HOME: '/home/service', NODE_ENV: 'production', OPENAI_API_KEY: 'sk-server', GH_TOKEN: 'gho_server', GOOSE_MAX_TOKENS: '100',
  DATABASE_URL: 'postgres://app:hunter2@db/app', HTTPS_PROXY: 'http://me:secret@proxy:3128', SSH_AUTH_SOCK: '/run/agent.sock',
}
const launch = { registryEnv: {}, env: {}, passEnv: [], githubToken: false, secrets: {} }

test('the server’s environment is passed without its mode nor what looks like a secret', () => {
  const plain = { PATH: '/usr/bin', HOME: '/home/service', GOOSE_MAX_TOKENS: '100', HTTPS_PROXY: SERVER.HTTPS_PROXY, SSH_AUTH_SOCK: '/run/agent.sock' }
  assert.deepEqual(inheritedEnv([], SERVER).env, plain)
  assert.deepEqual(withheldEnv([], SERVER), ['DATABASE_URL', 'GH_TOKEN', 'OPENAI_API_KEY'])

  assert.deepEqual(inheritedEnv(['OPENAI_API_KEY', 'NOT_SET'], SERVER).env, { ...plain, OPENAI_API_KEY: 'sk-server' })
  assert.deepEqual(withheldEnv(['OPENAI_API_KEY', 'NOT_SET'], SERVER), ['DATABASE_URL', 'GH_TOKEN'])
  assert.equal('NODE_ENV' in inheritedEnv(['NODE_ENV'], SERVER).env, false)
})

test('the registry, the administrator, then Sillage each have the last word', () => {
  const { env } = launchEnv({
    ...launch,
    registryEnv: { HOME: '/registry', AGENT_HOME: '/registry', AGENT_MODE: 'registry', AGENT_RAW: '{{secret.KEY}}' },
    env: { AGENT_HOME: '/admin', AGENT_MODE: 'admin', AGENT_KEY: '{{secret.KEY}}', ALSO: '{{ secret.KEY }}' },
    secrets: { KEY: 'k-0123' },
  }, { server: SERVER, session: () => ({ AGENT_MODE: 'session' }) })
  assert.deepEqual([env.PATH, env.HOME, env.AGENT_HOME, env.AGENT_MODE], ['/usr/bin', '/registry', '/admin', 'session'])
  assert.deepEqual([env.AGENT_KEY, env.ALSO], ['k-0123', 'k-0123'])
  assert.equal(env.AGENT_RAW, '{{secret.KEY}}', 'the registry reaches no secret')
})

test('a reference to a missing secret refuses the launch and names it', () => {
  for (const name of ['LOST', 'constructor']) {
    assert.throws(() => launchEnv({ ...launch, env: { AGENT_KEY: `{{secret.${name}}}` } }, { server: SERVER }), (error: unknown) => {
      assert.ok(error instanceof AcpLaunchError)
      assert.deepEqual([error.code, error.message], ['agent_secret_missing', `AGENT_KEY refers to the secret ${name}, which is not stored.`])
      return true
    })
  }
})

test('a value no program can be given refuses the launch and is not repeated', () => {
  for (const given of [{ registryEnv: { AGENT_KEY: 'k\0-0123' } }, { env: { AGENT_KEY: '{{secret.KEY}}' }, secrets: { KEY: 'k\0-0123' } }]) {
    assert.throws(() => launchEnv({ ...launch, ...given }, { server: SERVER }), (error: unknown) => {
      assert.ok(error instanceof AcpLaunchError)
      assert.deepEqual([error.code, error.message], ['acp_start_failed', 'The value of AGENT_KEY contains a null character, which no program can be given.'])
      return true
    })
  }
})

test('every credential passed is hidden from what the agent writes', () => {
  const { hidden } = launchEnv({
    ...launch, githubToken: true, passEnv: ['OPENAI_API_KEY'], secrets: { KEY: 'k-0123' },
    env: { AGENT_KEY: '{{secret.KEY}}', AGENT_MODE: 'fast', ALL_PROXY: 'socks5://me:typed@proxy:1080' },
  }, { server: SERVER, session: () => ({ GH_TOKEN: 'gho_account', SILLAGE_PROJECT: 'alpha' }) })
  assert.equal(redactor(hidden)(`k-0123 sk-server gho_account ${SERVER.HTTPS_PROXY} socks5://me:typed@proxy:1080 fast alpha 100`), '{{secret.KEY}} [redacted] [redacted] [redacted] [redacted] fast alpha 100')
})

async function scratch(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-acp-launch-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

/** The session's git settings, as the account that connected GitHub gets them. */
async function gitSettings(t: TestContext) {
  const data = await scratch(t)
  const credentials = { resolve: () => ({ username: 'x', token: 'gho_account' }) } as never
  return (env: NodeJS.ProcessEnv) => sessionGitEnv({ paths: { data, database: join(data, 'sillage.db') }, ownerId: 'u1', agent: 'acp-goose', credentials, env, ghSignedIn: () => false })
}

test('`gh` acts with the project’s access only when the agent’s switch says so', async (t) => {
  const git = await gitSettings(t)
  const { GH_TOKEN: _none, ...without } = SERVER
  for (const server of [SERVER, without]) {
    assert.equal(launchEnv({ ...launch, githubToken: true }, { server, session: git }).env.GH_TOKEN, 'gho_account')
    assert.equal('GH_TOKEN' in launchEnv(launch, { server, session: git }).env, false)
  }
  assert.equal(launchEnv({ ...launch, passEnv: ['GH_TOKEN'] }, { server: SERVER, session: () => ({ GH_TOKEN: 'gho_account' }) }).env.GH_TOKEN, 'gho_server', 'chosen by the administrator')
  assert.equal('GH_TOKEN' in launchEnv({ ...launch, githubToken: true }, { server: without }).env, false, 'nor for a check')
})

test('the git helper is numbered after the settings really passed', async (t) => {
  const git = await gitSettings(t)
  const { env } = launchEnv({ ...launch, env: { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'a.b', GIT_CONFIG_VALUE_0: '1', GIT_CONFIG_KEY_1: 'c.d', GIT_CONFIG_VALUE_1: '2' } }, {
    server: { ...SERVER, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'server.own', GIT_CONFIG_VALUE_0: 'yes' }, session: git,
  })
  assert.deepEqual([env.GIT_CONFIG_COUNT, env.GIT_CONFIG_KEY_0, env.GIT_CONFIG_KEY_1, env.GIT_CONFIG_KEY_2], ['3', 'a.b', 'c.d', 'credential.helper'])
})

test('a command is looked up on the PATH it is launched with', async (t) => {
  const dir = await scratch(t)
  const file = join(dir, 'goose')
  await writeFile(file, '#!/bin/sh\n')
  // `Path` is how Windows writes it.
  for (const name of ['PATH', 'Path']) assert.throws(() => resolveCommand('goose', { [name]: dir }), { code: 'agent_not_installed', message: `goose was not found on the PATH: ${dir}` })
  assert.throws(() => resolveCommand(file, {}), { code: 'agent_not_installed', message: `${file} does not exist, or cannot be executed.` })
  await chmod(file, 0o700)
  assert.equal(resolveCommand('goose', { PATH: `/nowhere:${dir}` }), file)
  assert.equal(resolveCommand(file, {}), file)
})
