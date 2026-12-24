import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isSensitiveName, isSensitiveValue, isSensitiveVariable } from '@sillage/protocol'

/**
 * What is held back from an added agent, and refused in clear in its environment
 * (docs/ACP-AGENTS.md, « Launch environment »). Both directions matter: a key let through can be
 * spent, and a harmless variable held back stops an agent that worked in a terminal.
 */

test('a credential’s name is recognised', () => {
  const secrets = [
    'OPENAI_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GH_PAT', 'GH_TOKEN', 'GITHUB_TOKEN', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY',
    'AWS_SESSION_TOKEN', 'DB_PASSWORD', 'DB_PASS', 'PGPASSWORD', 'SENTRY_DSN', 'NPM_AUTH', 'NPM_TOKEN', 'JWT_SECRET', 'SESSION_COOKIE',
    'GOOGLE_APPLICATION_CREDENTIALS', 'MYAPIKEY', 'SSH_PRIVATE_KEY', 'PROXY_AUTHORIZATION', 'CLAUDE_CODE_OAUTH_TOKEN', 'openai_api_key', 'Api_Key', 'KEY',
  ]
  assert.deepEqual(secrets.filter((name) => !isSensitiveName(name)), [])
})

test('a setting, a limit, a path or a socket is not', () => {
  const plain = [
    'GOOSE_MAX_TOKENS', 'GOOSE_MODEL', 'GOOSE_PROVIDER', 'SSH_AUTH_SOCK', 'PWD', 'OLDPWD', 'PATH', 'HOME', 'LANG', 'KEYBOARD', 'KEYMAP', 'MONKEY',
    'PASSENGER_ENV', 'AUTHOR', 'GIT_AUTHOR_NAME', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0', 'GIT_ASKPASS', 'HTTPS_PROXY', 'https_proxy', 'NO_PROXY',
    'XDG_CONFIG_HOME', 'NODE_EXTRA_CA_CERTS', 'PATTERN', 'COMPASS', 'DATABASE_URL',
  ]
  assert.deepEqual(plain.filter(isSensitiveName), [])
})

test('a known credential is recognised by its value, whatever holds it', () => {
  const secrets = [
    `sk-${'a'.repeat(20)}`, `sk-proj-${'a1_-'.repeat(8)}`, `sk-ant-api03-${'a'.repeat(20)}`, `sk_live_${'a'.repeat(24)}`, `ghp_${'A'.repeat(36)}`,
    `github_pat_${'A'.repeat(30)}`, `glpat-${'a'.repeat(20)}`, `xoxb-${'1'.repeat(12)}`, `xai-${'a'.repeat(40)}`, `AKIA${'A1'.repeat(8)}`,
    `AIza${'a'.repeat(35)}`, 'eyJhbGciOiJIUzI1NiJ9.e30.x', 'Bearer abc', '-----BEGIN OPENSSH PRIVATE KEY-----', 'postgres://user:hunter2@db.example/app',
  ]
  assert.deepEqual(secrets.filter((value) => !isSensitiveValue(value)), [])
  const plain = ['', 'sk_SK.UTF-8', 'sk-short', 'gpt-6', 'ghost', 'task-list', '64000', 'https://api.example.com/v1?key=1', 'http://localhost:11434', 'git@github.com:acme/app.git', 'ssh://git@github.com/acme/app', '/home/user/.ssh/id_ed25519']
  assert.deepEqual(plain.filter(isSensitiveValue), [])
})

test('a variable is held back for either, except where git or the network would stop', () => {
  assert.equal(isSensitiveVariable('DATABASE_URL', 'postgres://user:hunter2@db.example/app'), true)
  assert.equal(isSensitiveVariable('DATABASE_URL', 'postgres://db.example/app'), false)
  assert.equal(isSensitiveVariable('OPENAI_API_KEY', 'anything'), true)
  assert.equal(isSensitiveVariable('LANG', 'sk_SK.UTF-8'), false)
  assert.equal(isSensitiveVariable('HTTPS_PROXY', 'http://user:hunter2@proxy.example:3128'), false)
  assert.equal(isSensitiveVariable('GIT_CONFIG_VALUE_0', 'Bearer abc'), false)
})
