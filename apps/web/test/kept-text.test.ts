import assert from 'node:assert/strict'
import { test } from 'node:test'
import { forgetKept, keptTexts, keptUnder } from '../src/lib/kept-text'

test('the texts of a page are there when it is opened again, each project having its own', () => {
  keptTexts('instructions:a').set('AGENTS.md', 'Half a line')
  assert.equal(keptTexts('instructions:a').get('AGENTS.md'), 'Half a line')
  assert.equal(keptTexts('instructions:b').get('AGENTS.md'), undefined)
})

test('nothing of what was being written is left for the next account', () => {
  keptTexts('instructions').set('personal', 'Mine')
  forgetKept()
  assert.equal(keptUnder('instructions'), undefined)
  assert.equal(keptTexts('instructions').size, 0)
})
