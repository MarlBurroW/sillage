import assert from 'node:assert/strict'
import { test } from 'node:test'
import { unrestrictedAgent, type ApiExecutionPolicy } from '@sillage/protocol'
import { keyDefaultField, keyModelEfforts, keyModelField } from '../src/lib/api-tokens'
import { translate } from '../src/lib/i18n'

test('a key can return to the CLI default without storing a UI value or confusing a model named default', () => {
  const choices: string[] = []
  const named = { value: 'default', label: 'Default model' }
  const field = keyDefaultField('', (value) => choices.push(value), [{ value: '', label: 'Use CLI settings' }, named])
  assert.ok(field.value)
  assert.equal(field.options[0]?.value, field.value)
  field.onChange(named.value)
  field.onChange(field.value)
  assert.deepEqual(choices, ['default', ''])
  const limited = keyDefaultField(named.value, () => {}, [named])
  assert.deepEqual(limited.options, [named])
})

test('inheriting a project model is distinct from a CLI default or a model called project', () => {
  const rule = unrestrictedAgent('codex')
  const choices: [string, ApiExecutionPolicy][] = []
  const field = (policy: ApiExecutionPolicy) => keyModelField(translate, policy, { agent: 'codex', model: '' },
    [{ value: 'project', displayName: 'Project model' }], (value, next) => choices.push([value, next]))
  const native = field({ agents: [rule] })
  const inherited = field({ agents: [rule], inheritProjectModel: true })
  assert.notEqual(native.value, inherited.value)
  assert.notEqual(inherited.value, 'project')
  native.onChange(inherited.value)
  inherited.onChange(native.value)
  inherited.onChange('project')
  assert.deepEqual(choices, [
    ['', { agents: [rule], inheritProjectModel: true }], ['', { agents: [rule] }], ['project', { agents: [rule] }],
  ])
  const limited = field({ agents: [{ ...rule, models: ['other'] }], inheritProjectModel: true })
  assert.deepEqual(limited.options.map((option) => option.value), [inherited.value, 'other'])
})

test('a project-dependent model offers the efforts of allowed models once each', () => {
  const levels = (...values: string[]) => values.map((value) => ({ value, label: value, hint: null }))
  const models = [{ value: 'alpha', efforts: levels('low', 'medium') }, { value: 'beta', efforts: levels('medium', 'high') }]
  assert.deepEqual(keyModelEfforts(models), levels('low', 'medium', 'high'))
  assert.deepEqual(keyModelEfforts(models, ['beta']), levels('medium', 'high'))
})
