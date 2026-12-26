import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { McpServer } from '@sillage/protocol'
import { AcpClient } from '../src/agents/acp/client.js'
import { agentErrorText, mcpHiddenValues, redactor, redactWords } from '../src/agents/acp/generic/redact.js'
import { captureProcessLogs } from './log-support.js'

/** What an added agent repeats of the values it was given (docs/ACP-AGENTS.md, « Secrets »). */

const PRIVATE_KEY = ['-----BEGIN PRIVATE KEY-----', 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC', 'BKcwggSjAgEAAoIBAQC7', '-----END PRIVATE KEY-----', ''].join('\n')

test('a value is replaced wherever it appears, by the name of its secret', () => {
  const redact = redactor(new Map([['sk-live-01', '{{secret.OPENAI}}'], ['sk-live-0123', '{{secret.LONGER}}'], ['a.b*c', '[redacted]'], ['', '{{secret.EMPTY}}']]))
  assert.equal(redact('sk-live-0123, "sk-live-01" and a.b*c, not aXbbc'), '{{secret.LONGER}}, "{{secret.OPENAI}}" and [redacted], not aXbbc')
  assert.equal(redactor(new Map())('unchanged'), 'unchanged')
})

test('a value reads the same inside a structured log', () => {
  const credential = JSON.stringify({ type: 'service_account', private_key: 'MIIEvQ\n' })
  const redact = redactor(new Map([[credential, '{{secret.GOOGLE}}']]))
  assert.equal(redact(JSON.stringify({ level: 'error', value: credential })), '{"level":"error","value":"{{secret.GOOGLE}}"}')
})

test('a value of several lines is replaced line by line, except what every text holds', () => {
  const pretty = JSON.stringify({ user: 'svc', nested: { password: 'hunter22' } }, null, 2)
  const redact = redactor(new Map([[pretty, '{{secret.JSON}}'], [PRIVATE_KEY, '{{secret.KEY}}']]))
  assert.equal(redact('function () {\n  "password": "hunter22"\n}'), 'function () {\n  {{secret.JSON}}\n}')
  for (const line of PRIVATE_KEY.trim().split('\n')) assert.equal(redact(`> ${line}\r`), '> {{secret.KEY}}\r')
})

test('a private key an agent prints line by line reaches neither the log nor the exit reason', async (t) => {
  const logs = captureProcessLogs(t)
  const agent = `
    const lines = ${JSON.stringify(PRIVATE_KEY.trim().split('\n'))}
    const next = () => lines.length ? process.stderr.write(lines.shift() + '\\n', () => setTimeout(next, 20)) : process.exit(1)
    next()
  `
  const client = new AcpClient({ label: 'scripted', binary: process.execPath, args: ['-e', agent], redact: redactor(new Map([[PRIVATE_KEY, '{{secret.KEY}}']])) })
  await assert.rejects(client.initialize({ name: 'test', version: '1' }), { message: `scripted stopped (code 1): ${Array(3).fill('{{secret.KEY}}').join('\n')}` })
  assert.equal(logs.flatMap(({ stderr }) => String(stderr).split('\n')).join(), Array(4).fill('{{secret.KEY}}').join())
})

test('what MCP servers were given is hidden too, except the short values that say nothing', () => {
  const server = (name: string, transport: McpServer['transport']): McpServer => ({ id: name, name, enabled: true, projectId: null, transport, createdAt: 0, updatedAt: 0 })
  const redact = redactor(mcpHiddenValues([
    server('files', { type: 'stdio', command: 'files', args: ['--fast'], env: { FILES_LOGIN: 'correct horse', FILES_PASS: 'abc', FILES_PORT: '80' } }),
    server('tracker', { type: 'http', url: 'https://tracker.example/mcp', headers: { Authorization: 'Bearer tr-0123', 'X-Api-Key': 'k9', 'X-Trace': '1' } }),
  ]))
  assert.equal(redact('correct horse, abc and tr-0123 refused by tracker.example:80 (Bearer tr-0123, key k9, 1 try)'),
    '[redacted], [redacted] and [redacted] refused by tracker.example:80 (Bearer [redacted], key [redacted], 1 try)')
})

test('a list hides a value in its words, and keeps what goes back to the agent', () => {
  const redact = redactor(new Map([['sk-live', '[redacted]']]))
  assert.deepEqual(redactWords({
    agent: { name: 'goose sk-live', title: null, version: '1 (sk-live)' },
    options: [{ id: 'sk-live', name: 'Key sk-live', current: 'sk-live', choices: [{ value: 'sk-live', name: 'sk-live', description: 'Uses sk-live', group: 'On sk-live' }] }],
    commands: [{ name: 'login', argumentHint: '<sk-live>' }],
    authMethods: [{ id: 'sk-live', variables: [{ name: 'KEY', label: 'As sk-live', secret: true }] }],
  }, redact), {
    agent: { name: 'goose [redacted]', title: null, version: '1 ([redacted])' },
    options: [{ id: 'sk-live', name: 'Key [redacted]', current: 'sk-live', choices: [{ value: 'sk-live', name: '[redacted]', description: 'Uses [redacted]', group: 'On [redacted]' }] }],
    commands: [{ name: 'login', argumentHint: '<[redacted]>' }],
    authMethods: [{ id: 'sk-live', variables: [{ name: 'KEY', label: 'As [redacted]', secret: true }] }],
  })
})

test('an agent’s error is told by its message and the cause it holds, redacted', () => {
  const redact = redactor(new Map([['sk-live', '[redacted]']]))
  const told = (message: string, data?: unknown) => agentErrorText({ message, data }, redact)
  assert.equal(told('Internal error', 'No provider for sk-live'), 'Internal error: No provider for [redacted]')
  assert.equal(told('Authentication required', { message: 'Run `pool login`.' }), 'Authentication required: Run `pool login`.')
  assert.equal(told('Internal error', { details: 'invalid modeId' }), 'Internal error: invalid modeId')
  assert.equal(told('Internal error', { error: 'connection refused' }), 'Internal error: connection refused')
  assert.equal(told('Unknown sessionId: 12', { sessionId: '12' }), 'Unknown sessionId: 12')
  assert.equal(told('Failed: no key', 'no key'), 'Failed: no key', 'said once')
  assert.equal(told('Bad key sk-live'), 'Bad key [redacted]')
})
