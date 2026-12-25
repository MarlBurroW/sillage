import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CLI_SETTINGS_TABS, builtinAgentSchema, cliSettingsPath } from '@sillage/protocol'
import { cliSettingsTabs } from '../src/lib/cli-settings'

test('a CLI page opens on General, other tabs come first in the query', () => {
  assert.equal(cliSettingsPath('claude'), '/settings/claude')
  assert.equal(cliSettingsPath('claude', 'general'), '/settings/claude')
  assert.equal(cliSettingsPath('grok', 'accounts'), '/settings/grok?section=accounts')
  // The link the expiring Claude sign-in sends: the tab, then what starts the sign-in.
  assert.equal(cliSettingsPath('claude', 'accounts', { reconnect: '1' }), '/settings/claude?section=accounts&reconnect=1')
  assert.equal(cliSettingsPath('codex', 'general', { from: 'a b&c' }), '/settings/codex?from=a%20b%26c')
})

test('every CLI has General, Defaults and Accounts; OpenCode providers add two tabs for administrators', () => {
  for (const agent of builtinAgentSchema.options) {
    assert.deepEqual(cliSettingsTabs(agent, false), ['general', 'defaults', 'accounts'])
    for (const tab of cliSettingsTabs(agent, true)) assert.ok(CLI_SETTINGS_TABS.includes(tab))
  }
  assert.deepEqual(cliSettingsTabs('opencode', true), ['general', 'defaults', 'accounts', 'endpoints', 'models'])
  assert.deepEqual(cliSettingsTabs('claude', true), ['general', 'defaults', 'accounts'])
})

test('an added agent has General and Defaults, and a member only the settings that are theirs', () => {
  assert.deepEqual(cliSettingsTabs('acp-goose', true), ['general', 'defaults'])
  assert.deepEqual(cliSettingsTabs('acp-goose', false), ['defaults'])
})
