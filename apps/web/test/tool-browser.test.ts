import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ToolItem } from '../src/lib/chat-fold'
import { isAgentBrowser, toolIntent, toolLabel, toolOrigin, toolQualifiers, toolSummary } from '../src/lib/tool-presentation'

function tool(name: string, input: Record<string, unknown> = {}): ToolItem {
  return { kind: 'tool', id: 't', name, ts: 0, input, output: null, outputBytes: null, status: 'done', durationMs: 10, parentToolCallId: null } as ToolItem
}

test("the user's browser tools are Sillage tools, under every CLI's spelling", () => {
  // Claude keeps the server name; others turn `-` into `_`, or report `server/tool`.
  for (const name of ['mcp__user-browser__browser_evaluate', 'mcp__user_browser__browser_evaluate', 'user-browser/browser_evaluate']) {
    const origin = toolOrigin(name)
    assert.equal(origin.kind, 'sillage', name)
    assert.equal(origin.name, 'browser_evaluate')
    assert.equal(toolLabel(name), 'Run JavaScript')
    assert.equal(toolIntent(tool(name)), 'browse')
    assert.equal(isAgentBrowser(origin), false, 'no live view for the user’s own browser')
  }
})

test("a call in the user's browser says so; the agent's browser needs no pill", () => {
  assert.deepEqual(toolQualifiers(tool('mcp__user-browser__browser_click', { target: 'e3' })).map((pill) => pill.text), ['Your browser'])
  const [named] = toolQualifiers(tool('mcp__user-browser__browser_tabs', { action: 'new', browser: 'MacBook' }))
  assert.match(named?.hint ?? '', /MacBook/)
  assert.deepEqual(toolQualifiers(tool('mcp__sillage-browser__browser_click', { target: 'e3' })), [])
  assert.equal(isAgentBrowser(toolOrigin('mcp__sillage-browser__browser_click')), true)
})

test('a browsing sequence is one kind of work, reads and actions alike', () => {
  for (const name of ['browser_navigate', 'browser_snapshot', 'browser_click', 'browser_type']) {
    assert.equal(toolIntent(tool(`mcp__sillage-browser__${name}`)), 'browse')
    assert.equal(toolIntent(tool(`mcp__user-browser__${name}`)), 'browse')
  }
})

test('browser calls are summed up by what they act on, scripts included', () => {
  assert.deepEqual(toolSummary(tool('mcp__user-browser__browser_evaluate', { function: '() => document.title' })), { text: '() => document.title', mono: true })
  assert.deepEqual(toolSummary(tool('mcp__user-browser__browser_type', { element: 'Message', target: 'e2', text: 'Bonjour' })), { text: 'Message', mono: true })
})

test("the offer to set up the user's browser has a label, and other servers stay external", () => {
  assert.equal(toolLabel('mcp__sillage__offer_user_browser'), 'Offer to use your browser')
  assert.equal(toolOrigin('mcp__github__search_issues').kind, 'mcp')
  assert.equal(toolOrigin('mcp__browser_tools__browser_click').kind, 'mcp')
})

test('project transfers name the destination instead of repeating a follow-up prompt', () => {
  const summary = { text: 'Studio', mono: false }
  assert.deepEqual(toolSummary(tool('sillage/continue_in_project', { project: { name: 'Studio' }, prompt: 'Check the draft' })), summary)
  assert.deepEqual(toolSummary(tool('mcp__sillage__move_session', { project: 'Studio' })), summary)
})
