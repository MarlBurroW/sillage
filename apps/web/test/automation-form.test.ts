import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultConfigFor, renderTemplate, type AgentConfig, type AutomationEvent } from '@sillage/protocol'
import { childrenOf, leafPaths, valuePreview } from '../src/components/automation/payload'
import type { SettingGroup } from '../src/components/chat/ComposerSettings'
import { settingOrder, settingsMoved } from '../src/components/schedule/setting-order'
import { mayWaitForSomeone } from '../src/components/schedule/waits'
import { automaticGap, newRule, ruleError, windowsCandidate, windowsDraftFrom } from '../src/components/schedule/windows-draft'
import { promptParts } from '../src/lib/automations'

const group = (key: string, value = 'a', fixed = false) => ({ key, label: key, value, fixed, options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], onChange: () => {} }) as unknown as SettingGroup

test('an automation settles the model, the effort, the permissions and the account first', () => {
  const { daily, others } = settingOrder([group('account'), group('model'), group('budget'), group('effort'), group('permission'), group('own', 'a', true)])
  assert.deepEqual(daily.map((entry) => entry.key), ['model', 'effort', 'permission', 'own', 'account'])
  assert.deepEqual(others.map((entry) => entry.key), ['budget'])
})

test('the folded settings say what is not as a new conversation starts, and nothing else', () => {
  assert.deepEqual(settingsMoved([group('budget', 'b'), group('sandbox'), group('new', 'b')], [group('budget'), group('sandbox')]), [{ label: 'budget', value: 'B' }])
})

test('only the modes that decide by themselves never wait for somebody', () => {
  const claude = defaultConfigFor('claude') as Extract<AgentConfig, { agent: 'claude' }>
  assert.equal(mayWaitForSomeone({ ...claude, permissionMode: 'manual' }), true)
  assert.equal(mayWaitForSomeone({ ...claude, permissionMode: 'acceptEdits' }), true)
  assert.equal(mayWaitForSomeone({ ...claude, permissionMode: 'bypassPermissions' }), false)
  const codex = defaultConfigFor('codex') as Extract<AgentConfig, { agent: 'codex' }>
  assert.equal(mayWaitForSomeone({ ...codex, askForApproval: 'never' }), false)
  assert.equal(mayWaitForSomeone({ ...codex, askForApproval: 'on-request', approvalsReviewer: 'user' }), true)
  assert.equal(mayWaitForSomeone({ ...codex, askForApproval: 'on-request', approvalsReviewer: 'auto_review' }), false)
})

test('the prompt of a call comes in pieces that say where its values are, and joined are what the server renders', () => {
  const scope = { payload: { issue: { number: 42, body: '' } }, vars: {} }
  const template = 'Take #{{payload.issue.number}}{{payload.issue.body}}, {{ payload.issue.missing }} and {{vars.name}}.'
  const parts = promptParts(template, scope)
  assert.deepEqual(parts, [
    { text: 'Take #' }, { text: '42', filled: 'value' }, { text: ', ' }, { text: '{{ payload.issue.missing }}', filled: 'missing' }, { text: ' and ' }, { text: '{{vars.name}}', filled: 'missing' }, { text: '.' },
  ])
  assert.equal(parts.map((part) => part.text).join(''), renderTemplate(template, scope, { keepMissing: true }))
})

test('the paths proposed for a condition are the fields that hold something, headers after the payload', () => {
  const event = { headers: { 'x-github-event': 'issues' }, payload: { action: 'opened', issue: { labels: [{ name: 'bug' }], body: null, assignees: [] } } } as Pick<AutomationEvent, 'headers' | 'payload'>
  assert.deepEqual(leafPaths(event), ['payload.action', 'payload.issue.labels.0.name', 'payload.issue.body', 'payload.issue.assignees', 'headers.x-github-event'])
  assert.deepEqual(leafPaths({ headers: {}, payload: null }), ['headers'])
  assert.deepEqual(childrenOf('text'), [])
  assert.deepEqual([valuePreview([1, 2]), valuePreview({ a: 1 }), valuePreview(null), valuePreview('a')], ['[2]', '{1}', 'null', '"a"'])
})

test('a time window comes back as it was written, and says what is wrong with it before the server does', () => {
  const cadence = { kind: 'windows' as const, timeZone: 'Europe/Paris', seed: 'abc123', rules: [
    { days: [1, 2], from: '08:00', to: '12:00', mode: 'every' as const, minutes: 30, jitterMinutes: 5 },
    { days: [6], from: '00:00', to: '00:00', mode: 'random' as const, count: 2, per: 'day' as const },
  ] }
  const draft = windowsDraftFrom(cadence as never)
  assert.deepEqual(windowsCandidate(draft), cadence)
  assert.deepEqual(draft.rules.map((rule) => rule.allDay), [false, true])
  assert.equal(ruleError(draft.rules[0]!), null)
  assert.equal(ruleError({ ...newRule(), days: [] }), 'schedule.windows.noDay')
  assert.equal(ruleError({ ...newRule(), count: '' }), 'schedule.windows.invalid')
  assert.ok((automaticGap(draft.rules[1]!) ?? 0) > 0)
  assert.equal(automaticGap(draft.rules[0]!), null)
})
