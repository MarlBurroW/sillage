import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MachineActivity, MachineReply } from '@sillage/protocol'
import { canStartRemote, draftAgents } from '../src/lib/machine-draft'

const list: MachineActivity = {
  version: 1, writable: true, personal: false, more: false, composer: 1, draft: 1, projects: [],
  agents: ['claude', 'codex', 'opencode', 'acp-studio'],
  sessions: [
    { id: 'one', title: '', agent: 'codex', projectId: 'target', updatedAt: 12, status: 'running' },
    { id: 'two', title: '', agent: 'opencode', projectId: 'target', updatedAt: 20, status: 'idle' },
  ],
}
test('a discussion needs explicit host support even when the link includes every project', () => {
  const personal = { ...list, personal: true }
  assert.equal(canStartRemote(personal, null), false)
  const current = { ...personal, personalDraft: 1 as const }
  assert.equal(canStartRemote(current, null), true)
  assert.equal(canStartRemote({ ...current, writable: false }, null), false)
  assert.equal(canStartRemote({ ...current, personal: false }, null), false)
  assert.equal(canStartRemote({ ...current, agents: [] }, null), false)
  assert.equal(canStartRemote(current, 'unknown'), false)
})

const context: MachineReply<'draft'> = {
  projectId: 'target', worktrees: [], topics: [],
  agents: [
    { agent: 'claude', version: '2', lastUsed: null, installed: true },
    { agent: 'codex', version: '1', lastUsed: 12, installed: true },
    { agent: 'opencode', version: null, lastUsed: 20, installed: false },
    { agent: 'acp-studio', version: null, lastUsed: 15, installed: true },
    { agent: 'grok', version: null, lastUsed: 88, installed: true },
  ],
}

test('the draft waits for actual installation status and honors the latest activity across the pages of this project', () => {
  assert.deepEqual(draftAgents(list, undefined, null), { agents: [], agent: null })
  const { agent, agents } = draftAgents(list, context, null)
  assert.deepEqual(agents.map(row => row.agent), ['claude', 'codex', 'acp-studio'])
  assert.equal(agent, 'acp-studio')
  assert.equal(draftAgents(list, context, 'codex').agent, 'codex')
  assert.equal(draftAgents(list, context, 'opencode').agent, null)
  assert.equal(draftAgents(list, context, 'grok').agent, null)
  assert.equal(draftAgents(list, { ...context, agents: [] }, null).agent, null)
})

test('old hosts use the available project history and support choosing a CLI before any conversations exist', () => {
  const old = { ...list, draft: undefined, composer: undefined }
  assert.equal(draftAgents(old, undefined, null).agent, 'opencode')
  assert.equal(draftAgents({ ...old, sessions: [] }, undefined, null).agent, 'claude')
  assert.equal(draftAgents({ ...old, agents: ['codex'], sessions: [] }, undefined, null).agent, 'codex')
})
