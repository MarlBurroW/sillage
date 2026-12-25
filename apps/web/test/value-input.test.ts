import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ValueInput } from '../src/components/ui/ValueInput'

/** Pasting into it is tried in scripts/mcp-auth-ui-check.mjs, which has a clipboard. */
const field = (value: string, hidden: boolean) => renderToStaticMarkup(createElement(ValueInput, { value, hidden, onValue: () => {}, 'aria-label': 'Value', pattern: 'a.*', required: true }))

test('a value of one line has a field of one line, and any other keeps its lines', () => {
  assert.match(field('abc', false), /^<input[^>]* type="text" pattern="a\.\*"[^>]* value="abc"\/>$/)
  assert.match(field('abc', true), /^<input[^>]* type="password"/)
  const lines = field('one\ntwo\n', false)
  assert.match(lines, /^<textarea[^>]*aria-label="Value"[^>]* required=""[^>]*>one\ntwo\n<\/textarea>$/)
  assert.doesNotMatch(lines, /text-security/)
  assert.match(field('one\ntwo', true), /text-security:disc/)
})
