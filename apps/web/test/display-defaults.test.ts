import { resetStorage } from './helpers/storage'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { thinkingDisplay } from '../src/lib/thinking-display'
import { toolStyle } from '../src/lib/tool-style'

const stored = () => [localStorage.getItem('sillage.thinkingDisplay'), localStorage.getItem('sillage.toolStyle')]
const current = () => [thinkingDisplay.current(), toolStyle.current()]

// Card 285: someone who is not technical starts with hidden reasoning and minimal tool lines. The
// default thus depends on the profile, and a choice must survive it, even one matching a default.
test('without a choice the profile decides, and a choice outlives the profile', () => {
  resetStorage()
  thinkingDisplay.apply(null)
  toolStyle.apply(null)
  thinkingDisplay.setFallback('hidden')
  toolStyle.setFallback('sober')
  assert.deepEqual(current(), ['hidden', 'sober'])
  assert.deepEqual([thinkingDisplay.choice.current(), toolStyle.choice.current()], [null, null])

  thinkingDisplay.apply('folded')
  toolStyle.apply('inline')
  assert.deepEqual(stored(), ['folded', 'inline'])
  assert.deepEqual(current(), ['folded', 'inline'])

  thinkingDisplay.apply(null)
  toolStyle.apply(null)
  assert.deepEqual(stored(), [null, null])
  assert.deepEqual(current(), ['hidden', 'sober'])

  thinkingDisplay.setFallback('folded')
  toolStyle.setFallback('inline')
  assert.deepEqual(current(), ['folded', 'inline'])
})

test('a new default redraws the threads that follow it, once', () => {
  let calls = 0
  const stop = toolStyle.subscribe(() => { calls += 1 })
  toolStyle.setFallback('sober')
  toolStyle.setFallback('sober')
  assert.equal(calls, 1)
  stop()
  toolStyle.setFallback('inline')
})
