import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_CLAUDE_CONFIG, type AgentConfig, type McpServer } from '@sillage/protocol'
import { defaultableConfig, sameConfig } from '../src/lib/agent-defaults'

const servers = [
  { id: 'global', projectId: null },
  { id: 'project', projectId: 'p1' },
] as McpServer[]

test('project directories and project MCP servers never become account defaults', () => {
  const session: AgentConfig = { ...DEFAULT_CLAUDE_CONFIG, additionalDirectories: ['/srv/p1'], mcpServers: ['global', 'project'] }
  const saved = defaultableConfig(session, servers)
  assert.deepEqual(saved.additionalDirectories, [])
  assert.deepEqual(saved.mcpServers, ['global'])
  // Before the registry loads, nothing is dropped on a guess.
  assert.deepEqual(defaultableConfig(session, undefined).mcpServers, ['global', 'project'])
})

test('settings compare by value, whatever the key order', () => {
  const reordered = Object.fromEntries(Object.entries(DEFAULT_CLAUDE_CONFIG).reverse()) as AgentConfig
  assert.ok(sameConfig(DEFAULT_CLAUDE_CONFIG, reordered))
  assert.ok(!sameConfig(DEFAULT_CLAUDE_CONFIG, { ...DEFAULT_CLAUDE_CONFIG, permissionMode: 'acceptEdits' }))
  // Only project-bound fields differ: still the defaults.
  const session: AgentConfig = { ...DEFAULT_CLAUDE_CONFIG, additionalDirectories: ['/srv/p1'], mcpServers: ['project'] }
  assert.ok(sameConfig(defaultableConfig(session, servers), defaultableConfig(DEFAULT_CLAUDE_CONFIG, servers)))
})
