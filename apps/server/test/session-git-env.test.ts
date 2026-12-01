import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { ghHasGitHubSignIn, sessionGitEnv } from '../src/git-credential/session-env.js'

const data = mkdtempSync(join(tmpdir(), 'sillage-session-git-env-'))
const paths = { data, database: join(data, 'sillage.db') }
const connected = { resolve: (_owner: string, host: string) => (host === 'github.com' ? { username: 'pierre', token: 'gho_secret' } : undefined) }
const notSignedIn = () => false

test('Sillage’s git helper goes after the helpers the environment already declares', () => {
  const env = sessionGitEnv({ paths, ownerId: 'u1', agent: 'claude', credentials: null, env: {}, ghSignedIn: notSignedIn })
  assert.equal(env.GIT_CONFIG_COUNT, '1')
  assert.equal(env.GIT_CONFIG_KEY_0, 'credential.helper')
  assert.ok(env.GIT_CONFIG_VALUE_0!.startsWith('!') && env.GIT_CONFIG_VALUE_0!.includes('u1'))
  const after = sessionGitEnv({ paths, ownerId: 'u1', agent: 'claude', credentials: null, env: { GIT_CONFIG_COUNT: '2' }, ghSignedIn: notSignedIn })
  assert.equal(after.GIT_CONFIG_COUNT, '3')
  assert.equal(after.GIT_CONFIG_KEY_2, 'credential.helper')
  assert.equal(after.GIT_CONFIG_KEY_0, undefined, 'existing entries are left to the inherited environment')
})

test('gh gets the connected GitHub token only when nothing else signs it in', () => {
  assert.equal(sessionGitEnv({ paths, ownerId: 'u1', agent: 'codex', credentials: connected, env: {}, ghSignedIn: notSignedIn }).GH_TOKEN, 'gho_secret')
  assert.equal(sessionGitEnv({ paths, ownerId: 'u1', agent: 'codex', credentials: connected, env: { GH_TOKEN: 'mine' }, ghSignedIn: notSignedIn }).GH_TOKEN, undefined)
  assert.equal(sessionGitEnv({ paths, ownerId: 'u1', agent: 'codex', credentials: connected, env: { GITHUB_TOKEN: 'mine' }, ghSignedIn: notSignedIn }).GH_TOKEN, undefined)
  assert.equal(sessionGitEnv({ paths, ownerId: 'u1', agent: 'codex', credentials: connected, env: {}, ghSignedIn: () => true }).GH_TOKEN, undefined)
  assert.equal(sessionGitEnv({ paths, ownerId: 'u1', agent: 'copilot', credentials: connected, env: {}, ghSignedIn: notSignedIn }).GH_TOKEN, undefined)
  assert.equal(sessionGitEnv({ paths, ownerId: 'u1', agent: 'codex', credentials: { resolve: () => undefined }, env: {}, ghSignedIn: notSignedIn }).GH_TOKEN, undefined)
})

test('a gh sign-in is read from hosts.yml in GH_CONFIG_DIR', () => {
  const dir = join(data, 'gh')
  mkdirSync(dir, { recursive: true })
  assert.equal(ghHasGitHubSignIn({ GH_CONFIG_DIR: dir }), false)
  writeFileSync(join(dir, 'hosts.yml'), 'github.example.com:\n    user: x\n')
  assert.equal(ghHasGitHubSignIn({ GH_CONFIG_DIR: dir }), false)
  writeFileSync(join(dir, 'hosts.yml'), 'github.com:\n    git_protocol: https\n    user: pierre\n')
  assert.equal(ghHasGitHubSignIn({ GH_CONFIG_DIR: dir }), true)
})

test.after(() => rmSync(data, { recursive: true, force: true }))
