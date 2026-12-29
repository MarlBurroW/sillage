import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import type { InstanceCapabilities } from '@sillage/protocol'
import { installSockets } from './helpers/fake-socket'
import './helpers/storage'
import { installLayout, installTab } from './helpers/tab'

// These modules reach the socket client, which listens to the tab as it loads.
installSockets()
installTab()
installLayout()
// Components import stylesheets and a voice model, which Vite bundles and Node cannot load: they become empty modules.
registerHooks({
  load: (url, context, next) => (/\.(css|bin)(\?|$)/.test(url) ? { format: 'module', source: 'export default ""', shortCircuit: true } : next(url, context)),
})
const { translate } = await import('../src/lib/i18n')
const { en } = await import('../src/lib/i18n/catalog-en')
const { SETTINGS, settingsFound } = await import('../src/components/settings/setting-index')
const { visibleSections } = await import('../src/components/settings/sections')
const { typedWords } = await import('../src/lib/typed-words')
const { EMPTY_MCP_FORM, mcpFormLacks, writesSecretInClear } = await import('../src/components/mcp/McpServerForm')
const { delayOption, gainOf } = await import('../src/lib/storage')

const edition = (served: boolean): InstanceCapabilities => ({
  passwordAuth: served, webPush: served, pwa: served, sharedProjects: served, publicConversationSharing: served, previewProxy: served, remoteAccess: !served, automaticRestartResume: served,
})
const server = edition(true)
const desktop = edition(false)
const search = (query: string, { admin = true, capabilities = server } = {}) =>
  settingsFound(visibleSections(admin, capabilities), typedWords(query), translate, { admin, capabilities })
const pages = (query: string, who?: Parameters<typeof search>[1]) => search(query, who).map(({ section }) => section.to)

test('a single setting is found by its name and by what people call it, with the tab it is under', () => {
  const font = search('interface font').find(({ section }) => section.to === 'apparence')
  assert.deepEqual(font?.settings.map(({ id, tab }) => [id, tab]), [['fonts.sans.title', 'fonts']])
  assert.equal(pages('time zone')[0], 'general')
  assert.equal(pages('password')[0], 'compte')
})

test('a category named by what was typed comes before the ones that only mention it', () => {
  assert.equal(pages('sounds')[0], 'sons')
  assert.equal(search('sounds')[0]?.named, true)
  assert.equal(pages('tailscale', { capabilities: desktop })[0], 'acces-distant')
})

test('words are looked for at the start of the interface’s, accents and apostrophes aside', () => {
  // « son » is not looked for inside « personal ».
  assert.ok(!search('ersonal').some(({ settings }) => settings.length > 0))
  assert.deepEqual(pages('Voïce mode'), pages('voice mode'))
  assert.deepEqual(search('no such setting'), [])
})

test('what an account or an edition does not have is not proposed', () => {
  assert.ok(pages('storage').includes('stockage'))
  assert.ok(!pages('storage', { admin: false }).includes('stockage'))
  assert.ok(!pages('password', { capabilities: desktop }).includes('compte'))
  assert.ok(!pages('tailscale').includes('acces-distant'))
  assert.ok(search('custom endpoints').some(({ section, settings }) => section.to === 'opencode' && settings.length > 0))
  assert.ok(!search('custom endpoints', { admin: false }).some(({ section, settings }) => section.to === 'opencode' && settings.length > 0))
})

test('every page with an index is a page of the settings, and no setting is there twice', () => {
  const known = new Set(visibleSections(true, undefined).map(({ to }) => to))
  for (const [page, entries] of Object.entries(SETTINGS)) {
    assert.ok(known.has(page), page)
    const lines = entries!.map(({ tab, name }) => `${tab ?? ''}/${name}`)
    assert.equal(new Set(lines).size, lines.length, page)
    for (const { name } of entries!) assert.ok(name in en, name)
  }
})

test('an MCP server says what it still needs, and warns only about a secret kept as it is written', () => {
  const local = { ...EMPTY_MCP_FORM, name: 'github', command: 'npx' }
  assert.equal(mcpFormLacks(EMPTY_MCP_FORM), 'name')
  assert.equal(mcpFormLacks({ ...local, command: ' ' }), 'command')
  assert.equal(mcpFormLacks({ ...local, type: 'http' }), 'url')
  assert.equal(mcpFormLacks(local), null)
  const row = (key: string, value: string) => ({ id: key, key, value })
  assert.equal(writesSecretInClear({ ...local, env: [row('GITHUB_TOKEN', 'ghp_something')] } as typeof local), true)
  assert.equal(writesSecretInClear({ ...local, env: [row('GITHUB_TOKEN', '{{secret.GITHUB}}')] } as typeof local), false)
  assert.equal(writesSecretInClear({ ...local, env: [row('LOG_LEVEL', 'debug')] } as typeof local), false)
  assert.equal(writesSecretInClear({ ...local, type: 'http', auth: 'bearer', token: 'abc' }), true)
})

test('a delay of the storage says what it would free', () => {
  assert.equal(delayOption(translate, null), translate('storage.never'))
  assert.equal(delayOption(translate, 0), translate('storage.atArchive'))
  assert.equal(delayOption(translate, 365), translate('storage.afterYear'))
  const list = [{ days: 30, sessions: 2, bytes: null }, { days: 90, sessions: 0, bytes: 0 }, { days: 7, sessions: 3, bytes: 2 * 1024 ** 2 }]
  assert.equal(gainOf(translate, list, 30), translate('storage.sessions', { count: 2 }))
  assert.equal(gainOf(translate, list, 90), null)
  assert.match(gainOf(translate, list, 7)!, /^≈ 2/)
  assert.equal(gainOf(translate, list, null), null)
})
