import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  AGENT_CAPABILITIES,
  AGENT_MARKS,
  DEFAULT_CONFIGS,
  EFFORT_FIELD,
  PERMISSION_POSTURE,
  PREFERRED_CLI_RELEASES,
  agentMarkSvg,
  builtinAgentSchema,
  cliRelease,
  defaultConfigFor,
  effortFieldOf,
  effortOf,
  permissionPosture,
  staticCapabilities,
  withEffort,
  type AgentConfig,
  type AgentMark,
  type PermissionPosture,
} from '@sillage/protocol'

/**
 * The CLIs Sillage ships an adapter for (`builtinAgentSchema`). Their tables hold a row for each and
 * code that holds any agent asks a function instead: for these CLIs it answers the row, unchanged.
 */

test('the functions taking any agent answer the row of each built-in CLI', () => {
  for (const agent of builtinAgentSchema.options) {
    assert.equal(staticCapabilities(agent), AGENT_CAPABILITIES[agent], agent)
    assert.equal(cliRelease(agent), PREFERRED_CLI_RELEASES[agent], agent)
    assert.equal(defaultConfigFor(agent), DEFAULT_CONFIGS[agent], agent)
    assert.equal(effortFieldOf(agent), EFFORT_FIELD[agent], agent)

    const config = withEffort(DEFAULT_CONFIGS[agent], 'high')
    assert.deepEqual(config, { ...DEFAULT_CONFIGS[agent], [EFFORT_FIELD[agent]]: 'high' }, agent)
    assert.equal(effortOf(config), 'high', agent)
    const posture = PERMISSION_POSTURE[agent] as (config: AgentConfig) => PermissionPosture
    assert.equal(permissionPosture(config), posture(config), agent)
  }
})

test('no built-in CLI takes the prefix reserved for the agents an administrator adds', () => {
  assert.deepEqual(builtinAgentSchema.options.filter((agent) => agent.startsWith('acp-')), [])
})

/** What shared pages printed before marks were escaped: published pages must not change. */
function legacyMarkSvg(mark: AgentMark, size: number): string {
  const paths = mark.paths.map((path) => `<path d="${path.d}"${path.opacity === undefined ? '' : ` opacity="${path.opacity}"`}/>`).join('')
  return `<svg viewBox="${mark.viewBox}" width="${size}" height="${size}" fill="${mark.color ?? 'currentColor'}"${mark.fillRule ? ` fill-rule="${mark.fillRule}"` : ''} aria-hidden="true">${paths}</svg>`
}

test('agentMarkSvg prints the built-in marks as before', () => {
  for (const agent of builtinAgentSchema.options) {
    assert.equal(agentMarkSvg(AGENT_MARKS[agent], 28), legacyMarkSvg(AGENT_MARKS[agent], 28), agent)
  }
})

test('a mark holding markup prints none of it', () => {
  const markup = '"/><meta http-equiv="refresh" content="0;url=https://example.com/?a&b">'
  // Every attribute, the numeric one included: a stored mark is JSON, whatever its type says.
  const mark = { viewBox: markup, color: markup, fillRule: markup, paths: [{ d: markup, opacity: markup }] } as unknown as AgentMark
  const svg = agentMarkSvg(mark, 16)
  assert.deepEqual([...svg.matchAll(/<\/?(\w+)/g)].map(([tag]) => tag), ['<svg', '<path', '</svg'])
  const values = [...svg.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value])
  const escaped = '&quot;/&gt;&lt;meta http-equiv=&quot;refresh&quot; content=&quot;0;url=https://example.com/?a&amp;b&quot;&gt;'
  assert.deepEqual(values, [
    ['viewBox', escaped], ['width', '16'], ['height', '16'], ['fill', escaped], ['fill-rule', escaped], ['aria-hidden', 'true'],
    ['d', escaped], ['opacity', escaped],
  ])
})
