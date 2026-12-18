import { resetStorage } from './helpers/storage'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyThinkingDisplay, chosenThinkingDisplay, currentThinkingDisplay, setThinkingDisplayFallback } from '../src/lib/thinking-display'
import { applyToolStyle, chosenToolStyle, currentToolStyle, setToolStyleFallback, subscribeToolStyle } from '../src/lib/tool-style'

const stored = () => [localStorage.getItem('sillage.thinkingDisplay'), localStorage.getItem('sillage.toolStyle')]
const current = () => [currentThinkingDisplay(), currentToolStyle()]

// Card 285: someone who is not technical starts with hidden reasoning and minimal tool lines. The
// default thus depends on the profile, and a choice must survive it, even one matching a default.
test('without a choice the profile decides, and a choice outlives the profile', () => {
  resetStorage()
  applyThinkingDisplay(null)
  applyToolStyle(null)
  setThinkingDisplayFallback('hidden')
  setToolStyleFallback('sober')
  assert.deepEqual(current(), ['hidden', 'sober'])
  assert.deepEqual([chosenThinkingDisplay(), chosenToolStyle()], [null, null])

  applyThinkingDisplay('folded')
  applyToolStyle('inline')
  assert.deepEqual(stored(), ['folded', 'inline'])
  assert.deepEqual(current(), ['folded', 'inline'])

  applyThinkingDisplay(null)
  applyToolStyle(null)
  assert.deepEqual(stored(), [null, null])
  assert.deepEqual(current(), ['hidden', 'sober'])

  setThinkingDisplayFallback('folded')
  setToolStyleFallback('inline')
  assert.deepEqual(current(), ['folded', 'inline'])
})

test('a new default redraws the threads that follow it, once', () => {
  let calls = 0
  const stop = subscribeToolStyle(() => { calls += 1 })
  setToolStyleFallback('sober')
  setToolStyleFallback('sober')
  assert.equal(calls, 1)
  stop()
  setToolStyleFallback('inline')
})
