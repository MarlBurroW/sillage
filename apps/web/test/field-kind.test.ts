import assert from 'node:assert/strict'
import test from 'node:test'
import { fieldAttributes, kindOfType, numberKeypad } from '../src/lib/field-kind'

test('a command, a search, an address and a key are kept as typed', () => {
  for (const kind of ['code', 'search', 'url', 'token'] as const) {
    const { autoCapitalize, autoCorrect, spellCheck, autoComplete } = fieldAttributes(kind)
    assert.deepEqual({ autoCapitalize, autoCorrect, spellCheck, autoComplete }, { autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false, autoComplete: 'off' }, kind)
  }
  // The help of the keyboard stays where one writes sentences.
  assert.deepEqual(fieldAttributes('prose'), {})
})

test('Return says what it does in a search, and the address keyboard comes for an address', () => {
  assert.equal(fieldAttributes('search').enterKeyHint, 'search')
  assert.equal(fieldAttributes('url').inputMode, 'url')
})

test('the type of an input is enough where it already says what it takes', () => {
  assert.equal(kindOfType('number'), 'number')
  assert.equal(kindOfType('password'), 'code')
  assert.equal(kindOfType('email'), 'prose')
  assert.equal(kindOfType(undefined), 'prose')
})

test('a keypad without a minus sign or a separator never comes where one is needed', () => {
  assert.equal(numberKeypad(undefined, 1), 'numeric')
  assert.equal(numberKeypad(1, '0'), 'numeric')
  assert.equal(numberKeypad('0.01', '0.01'), 'decimal')
  assert.equal(numberKeypad('any', 0), 'decimal')
  assert.equal(numberKeypad(1, -5), undefined)
  assert.equal(numberKeypad('any', undefined), undefined)
})
