import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { eq } from 'drizzle-orm'
import { events } from '@sillage/db'
import type { AcpCheckStage, AcpHandshake, AcpLaunch, ExportDraftDto, SillageEvent } from '@sillage/protocol'
import { ConversationExports } from '../src/exports/service.js'
import { acpSessions, GOOSE } from './acp-session-support.js'

/**
 * An added agent that does not start: whoever reads the conversation reads what they can do, and the
 * administrator reads why with the agent (docs/ACP-AGENTS.md, « Errors »).
 */

interface Case {
  scenario?: object
  launch?: Partial<AcpLaunch>
  code: string
  stage: AcpCheckStage
  outcome: AcpHandshake['outcome']
  message: RegExp
  stderr?: string
}

const loads = { initialize: { agentCapabilities: { loadSession: true } } }
const CASES: Record<string, Case> = {
  'a command that is gone': {
    launch: { command: '/opt/private/goose' },
    code: 'agent_not_installed', stage: 'command', outcome: 'failed', message: /^\/opt\/private\/goose does not exist/,
  },
  'a secret that is not stored': {
    launch: { env: { GOOSE_KEY: '{{secret.ACP_GOOSE_GONE}}' } },
    code: 'agent_secret_missing', stage: 'command', outcome: 'failed', message: /^GOOSE_KEY refers to the secret ACP_GOOSE_GONE/,
  },
  'an agent that leaves at once': {
    scenario: { stderr: 'reads /opt/private\npanic: k-0123', exit: 3 },
    code: 'acp_start_failed', stage: 'start', outcome: 'failed', message: /stopped \(code 3\)/, stderr: 'reads /opt/private\npanic: {{secret.ACP_GOOSE_KEY}}',
  },
  'an agent that leaves while it opens the session': {
    scenario: { replies: { 'session/new': { before: [{ stderr: 'panic: /opt/private\n' }, { exit: 3 }] } } },
    code: 'acp_start_failed', stage: 'session', outcome: 'failed', message: /stopped \(code 3\)/, stderr: 'panic: /opt/private',
  },
  'another version of the protocol': {
    scenario: { initialize: { protocolVersion: 2 } },
    code: 'acp_protocol_unsupported', stage: 'initialize', outcome: 'protocol', message: /version 2/,
  },
  'an agent that is not signed in': {
    scenario: { ...loads, signIn: { variable: 'NONE', error: { code: -32000, message: 'Run /opt/private/goose login' } } },
    code: 'acp_sign_in_required', stage: 'session', outcome: 'sign_in', message: /^Run \/opt\/private\/goose login$/,
  },
  'a refusal in its own words': {
    scenario: { replies: { 'session/new': { before: [{ stderr: 'k-0123 refused\n' }], error: { code: -32603, message: 'Internal error', data: { details: 'no model for k-0123 in /opt/private' } } } } },
    code: 'acp_start_failed', stage: 'session', outcome: 'failed',
    message: /^Internal error: no model for \{\{secret\.ACP_GOOSE_KEY\}\} in \/opt\/private$/,
    // Asked again without Sillage's server.
    stderr: '{{secret.ACP_GOOSE_KEY}} refused\n{{secret.ACP_GOOSE_KEY}} refused',
  },
}
const PRIVATE = /private|ACP_GOOSE|GOOSE_KEY|k-0123|panic|refused|acp-agent\.mjs/
const SENTENCES: Record<string, string> = {
  agent_not_installed: 'Goose is not installed on this server.',
  agent_secret_missing: 'Goose is missing a setting. Ask an administrator.',
  acp_sign_in_required: 'Goose is not signed in. Ask an administrator.',
  acp_protocol_unsupported: 'Goose speaks a version of the protocol that Sillage does not support.',
  acp_start_failed: 'Goose could not start. Try again, or ask an administrator.',
}
const errors = (journal: SillageEvent[]) => journal.flatMap((event) => (event.type === 'error' ? [event] : []))

for (const [what, { scenario = {}, launch, code, stage, outcome, message, stderr = '' }] of Object.entries(CASES)) {
  test(`${what}: the conversation says what to do, the agent keeps why`, async (t) => {
    const h = await acpSessions(t)
    h.secrets.put('ACP_GOOSE_KEY', 'k-0123')
    await h.add(await h.launch(scenario, { env: { GOOSE_KEY: '{{secret.ACP_GOOSE_KEY}}' }, ...launch }))
    h.converse('c')
    await h.say('c', 'Hello')

    assert.deepEqual(errors(h.journal('c')), [{ type: 'error', code, message: SENTENCES[code], recoverable: true }])
    assert.deepEqual(h.journal('c').map(({ type }) => type), ['message.completed', 'turn.started', 'message.queued', 'error', 'turn.completed'])
    assert.doesNotMatch(JSON.stringify(h.db.select().from(events).where(eq(events.conversationId, 'c')).all()), PRIVATE)
    assert.equal(h.row('c').agentSessionId, null)

    const exports = new ConversationExports(h, h.log)
    t.after(() => exports.stop())
    const step = async (id: string, status: ExportDraftDto['status']) => {
      await h.until(() => exports.get(id, 'owner', true).status === status, `the export's ${status}`)
      return exports.get(id, 'owner', true)
    }
    const draft = await step(exports.create('c', 'owner', 'en').id, 'ready')
    exports.analyze(draft.id, 'owner', draft.options)
    const { revision } = await step(draft.id, 'review')
    exports.render(draft.id, 'owner', { revision, kept: [], manual: [], reviewedImages: [] })
    const html = await readFile(exports.artifact(draft.id, 'owner', (await step(draft.id, 'complete')).revision).file, 'utf8')
    assert.ok(html.includes('Hello'))
    assert.doesNotMatch(html, PRIVATE)

    const [agent] = h.agents.list()
    assert.deepEqual({ ...agent!.failure, at: 0, message: '' }, { at: 0, code, stage, message: '', stderr })
    assert.match(agent!.failure!.message, message)
    assert.equal(agent!.handshake!.outcome, outcome)
  })
}

test('a queued message says why it did not leave in the same words', async (t) => {
  const h = await acpSessions(t)
  await h.add(await h.launch(loads))
  h.converse('c')
  const queue = async (change: () => unknown) => {
    const failed = errors(h.journal('c')).length
    await h.sessions.sendMessage('c', `long-${failed}`, `fixture:${JSON.stringify({ steps: [{ wait: 400 }] })}`)
    await h.sessions.sendMessage('c', `queued-${failed}`, 'Next')
    change()
    await h.until(() => errors(h.journal('c')).length > failed, 'the error')
    await h.until(() => h.row('c').status === 'idle', 'the end')
    return errors(h.journal('c')).at(-1)
  }
  const launch = await h.launch(loads)
  assert.deepEqual(await queue(() => h.agents.update(GOOSE, { launch: { ...launch, command: '/opt/private/goose' } })), {
    type: 'error', code: 'agent_not_installed', message: SENTENCES.agent_not_installed, recoverable: true,
  })
  h.agents.update(GOOSE, { launch })
  assert.deepEqual(await queue(() => h.agents.update(GOOSE, { enabled: false })), {
    type: 'error', code: 'agent_disabled', message: 'Goose is turned off on this server.', recoverable: true,
  })
})

test('a reopening that fails keeps the native session, and the next message tries again', async (t) => {
  const h = await acpSessions(t)
  await h.add(await h.launch({ ...loads, replies: { 'session/load': { error: { code: -32603, message: 'getaddrinfo ENOTFOUND example.com' } } } }))
  h.converse('c', { agentSessionId: 'former' })
  await h.say('c', 'One')
  assert.deepEqual(errors(h.journal('c')).map(({ code }) => code), ['acp_start_failed'])
  assert.equal(h.row('c').agentSessionId, 'former')
  assert.match(h.agents.list()[0]!.failure!.message, /ENOTFOUND/)

  await h.launch(loads)
  await h.say('c', 'Two')
  assert.equal(errors(h.journal('c')).length, 1)
  assert.deepEqual([h.row('c').agentSessionId, h.agents.list()[0]!.failure], ['former', null])
})

// Until the conversation can be carried over to a new native session.
test('a session that cannot be reopened fails like any other start', async (t) => {
  const h = await acpSessions(t)
  await h.add(await h.launch({}))
  h.converse('c', { agentSessionId: 'former' })
  await h.say('c', 'One')
  assert.deepEqual(errors(h.journal('c')).map(({ code }) => code), ['acp_start_failed'])
  assert.equal(h.agents.list()[0]!.failure!.message, 'The agent announces no way to reopen a session.')
})
