import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { acpConfigSchema, type AcpAgentConfig } from '@sillage/protocol'
import { AcpClient } from '../src/agents/acp/client.js'
import { fields } from '../src/agents/acp/content.js'
import { readOptions, SessionOptions } from '../src/agents/acp/generic/options.js'

/** The options of an added agent, read and applied (docs/ACP-AGENTS.md, « Options »). */

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-agent.mjs', import.meta.url))

const select = (id: string, category: string | null, currentValue: string, values: string[]) =>
  ({ id, name: `${id} option`, type: 'select', ...(category ? { category } : {}), currentValue, options: values.map((value) => ({ value, name: value.toUpperCase() })) })
const modes = (currentModeId: string, ids: string[]) => ({ currentModeId, availableModes: ids.map((id) => ({ id, name: id.toUpperCase() })) })
const models = (currentModelId: string, ids: string[]) => ({ currentModelId, availableModels: ids.map((modelId) => ({ modelId, name: modelId.toUpperCase() })) })
const config = (chosen: Partial<AcpAgentConfig>): AcpAgentConfig => acpConfigSchema.parse({ agent: 'acp-goose', ...chosen })

/** What identifies each option read, and its value. */
const summary = (session: unknown) => readOptions(session).map(({ id, role, source, current, choices }) => [id, role, source, current, choices.map(({ value }) => value)])

test('options are read by category, in the agent’s own words', () => {
  assert.deepEqual(readOptions({
    configOptions: [
      { id: 'provider', name: 'Provider', type: 'select', currentValue: 'openai', options: [
        { group: 'cloud', name: 'Cloud', options: [{ value: 'openai', name: 'OpenAI', description: 'By key' }] },
        { group: 'local', name: 'Local', options: [{ value: 'ollama' }] },
      ] },
      { id: 'thinking_effort', name: 'Thinking effort', description: 'How long it thinks', category: 'thought_level', type: 'select', currentValue: 'off', options: [{ value: 'off', name: 'Off' }] },
      { id: 'auto_approve', name: 'Auto-approve tools', type: 'boolean', category: 'mode', currentValue: true },
    ],
  }), [
    { id: 'provider', role: 'other', source: 'config', name: 'Provider', description: null, type: 'select', current: 'openai', choices: [
      { value: 'openai', name: 'OpenAI', description: 'By key', group: 'Cloud' }, { value: 'ollama', name: 'ollama', description: null, group: 'Local' },
    ] },
    { id: 'thinking_effort', role: 'effort', source: 'config', name: 'Thinking effort', description: 'How long it thinks', type: 'select', current: 'off', choices: [{ value: 'off', name: 'Off', description: null, group: null }] },
    { id: 'auto_approve', role: 'other', source: 'config', name: 'Auto-approve tools', description: null, type: 'boolean', current: true, choices: [] },
  ])
})

test('the older lists fill the roles left empty, and a list sent twice is shown once', () => {
  // gemini has the older lists alone, glm-acp-agent both, deepagents one of them.
  assert.deepEqual(summary({ modes: modes('default', ['default', 'yolo']), models: models('auto', ['auto', 'pro']) }), [
    ['legacy-model', 'model', 'legacy-model', 'auto', ['auto', 'pro']],
    ['legacy-mode', 'mode', 'legacy-mode', 'default', ['default', 'yolo']],
  ])
  assert.deepEqual(summary({
    modes: modes('default', ['default', 'yolo']), models: models('glm-5.4', ['glm-5.4']),
    configOptions: [select('mode', 'mode', 'yolo', ['default', 'yolo'])],
  }), [
    ['mode', 'mode', 'config', 'yolo', ['default', 'yolo']],
    ['legacy-model', 'model', 'legacy-model', 'glm-5.4', ['glm-5.4']],
  ])
})

test('modes that are the thinking levels are not modes', () => {
  const effort = select('thought_level', 'thought_level', 'medium', ['low', 'medium', 'high'])
  assert.deepEqual(summary({ configOptions: [effort], modes: modes('medium', ['high', 'low', 'medium']) }).map(([, role]) => role), ['effort'])
  assert.deepEqual(summary({ configOptions: [effort], modes: modes('medium', ['low', 'medium']) }).map(([, role]) => role), ['effort', 'mode'])
})

test('what cannot be chosen or understood is no option', () => {
  for (const session of [null, {}, { configOptions: null, modes: null, models: null }, { modes: modes('', []), models: { currentModelId: 'x' } }]) assert.deepEqual(readOptions(session), [])
  assert.deepEqual(summary({
    configOptions: [
      null, { name: 'No ID', type: 'select', options: [{ value: 'a' }] }, select('empty', 'model', 'a', []), { ...select('dial', null, 'a', ['a']), type: 'range' },
      select('model', 'model', 'a', ['a', 'b']), select('small_model', 'model', 'b', ['a', 'b']), { ...select('odd', 'constructor', 'a', ['a']), currentValue: null },
    ],
  }), [
    ['model', 'model', 'config', 'a', ['a', 'b']],
    ['small_model', 'other', 'config', 'b', ['a', 'b']],
    ['odd', 'other', 'config', '', ['a']],
  ])
})

/** A session of the scripted agent, and the calls that set its options. */
async function opened(t: TestContext, scenario: object) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-acp-options-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(join(dir, 'scenario.json'), JSON.stringify(scenario))
  const redact = (text: string) => text.replaceAll('sk-live', '[redacted]')
  let options: SessionOptions | null = null
  const client = new AcpClient({
    label: 'scripted', binary: process.execPath, args: [FIXTURE, join(dir, 'scenario.json')],
    onNotification: (_method, params) => options?.update(fields(fields(params).update)),
  })
  t.after(() => client.closeAndWait())
  await client.initialize({ name: 'test', version: '1' })
  const session = await client.request<{ sessionId: string }>('session/new', { cwd: dir, mcpServers: [] })
  const read = options = new SessionOptions(session)
  return {
    options: read,
    values: () => Object.fromEntries(read.current.map(({ id, current }) => [id, current])),
    apply: async (chosen: Partial<AcpAgentConfig>) => {
      const given = config(chosen)
      const applied = await read.apply(given, (method, params) => client.request(method, { sessionId: session.sessionId, ...params }), redact)
      assert.deepEqual(given, config(chosen), 'what was chosen is left as it was')
      return applied
    },
    calls: async () => (await readFile(join(dir, 'trace.jsonl'), 'utf8')).split('\n').slice(0, -1).flatMap((line) => {
      const { method, params } = fields(fields(JSON.parse(line)).received)
      if (typeof method !== 'string' || !method.startsWith('session/set_')) return []
      const { sessionId, ...rest } = fields(params)
      assert.equal(sessionId, session.sessionId)
      return [[method.slice('session/'.length), ...Object.values(rest)]]
    }),
  }
}

test('options are applied from the freest to the mode, and only what changes is sent', async (t) => {
  const session = await opened(t, {
    session: {
      configOptions: [
        select('mode', 'mode', 'ask', ['ask', 'auto']), select('effort', 'thought_level', 'low', ['low', 'high']), select('model', 'model', 'small', ['small', 'large']),
        select('provider', null, 'a', ['a', 'b']), select('tone', null, 'plain', ['plain', 'dry']), { id: 'fast', name: 'Fast', type: 'boolean', currentValue: false },
      ],
    },
  })
  const chosen = { model: 'large', effort: '', mode: 'auto', options: { provider: 'b', tone: 'plain', fast: true } }
  const { config: applied, kept } = await session.apply(chosen)
  assert.deepEqual(await session.calls(), [
    ['set_config_option', 'provider', 'b'], ['set_config_option', 'fast', true, 'boolean'], ['set_config_option', 'model', 'large'], ['set_config_option', 'mode', 'auto'],
  ])
  assert.deepEqual(session.values(), { mode: 'auto', effort: 'low', model: 'large', provider: 'b', tone: 'plain', fast: true })
  assert.deepEqual([applied, kept], [config(chosen), []], 'an effort left to the agent stays so')
})

test('what a model undoes gets a second pass, and never a third', async (t) => {
  const large = [select('model', 'model', 'large', ['small', 'large']), select('effort', 'thought_level', 'low', ['low', 'max']), select('tone', null, 'plain', ['plain', 'dry'])]
  const lists = { session: { configOptions: [select('model', 'model', 'small', ['small', 'large']), select('tone', null, 'plain', ['plain', 'dry'])] } }
  // The large model brings the effort, and resets the tone the first time only.
  const settled = await opened(t, { ...lists, replies: { 'session/set_config_option model': { session: { configOptions: large } } } })
  assert.deepEqual((await settled.apply({ model: 'large', effort: 'max', options: { tone: 'dry' } })).kept, [])
  assert.deepEqual((await settled.calls()).map(([, id, value]) => [id, value]), [['tone', 'dry'], ['model', 'large'], ['effort', 'max'], ['tone', 'dry']])

  // Here the tone brings the small model back, each time.
  const endless = await opened(t, {
    ...lists,
    replies: {
      'session/set_config_option model': { session: { configOptions: large } },
      'session/set_config_option tone': { session: { configOptions: [select('model', 'model', 'small', ['small', 'large']), select('tone', null, 'plain', ['plain', 'dry'])] } },
    },
  })
  const { config: applied, kept } = await endless.apply({ model: 'large', options: { tone: 'dry' } })
  assert.deepEqual((await endless.calls()).map(([, id]) => id), ['tone', 'model', 'tone', 'model'])
  assert.deepEqual([applied.model, applied.options], ['large', { tone: 'plain' }])
  assert.deepEqual(kept, [{ requested: 'DRY', kept: 'PLAIN', reason: null }])
})

test('a value the agent refuses, ignores or no longer lists gives way to the one in force', async (t) => {
  const session = await opened(t, {
    session: {
      configOptions: [
        select('mode', 'mode', 'ask', ['ask', 'auto']), select('model', 'model', 'small', ['small', 'large']), select('provider', null, 'a', ['a', 'b']),
        { id: 'fast', name: 'Fast', type: 'boolean', currentValue: false },
      ],
    },
    replies: {
      // qwen says why, goose answers success and changes nothing.
      'session/set_config_option mode': { error: { code: -32603, message: 'Internal error', data: { details: 'Not with sk-live in an untrusted folder.' } } },
      'session/set_config_option provider': { keeps: true },
      'session/set_config_option fast': { keeps: true },
    },
  })
  const { config: applied, kept } = await session.apply({ model: 'gone', effort: 'high', mode: 'auto', options: { provider: 'b', fast: true, removed: 'x' } })
  assert.deepEqual([applied.model, applied.mode, applied.options], ['small', 'ask', { provider: 'a', fast: false, removed: 'x' }])
  assert.equal(applied.effort, 'high', 'this session has no effort: the choice waits for a model that has one')
  assert.deepEqual(kept, [
    { requested: 'B', kept: 'A', reason: null },
    { requested: 'Fast: on', kept: 'Fast: off', reason: null },
    { requested: 'gone', kept: 'SMALL', reason: null },
    { requested: 'AUTO', kept: 'ASK', reason: 'Internal error: Not with [redacted] in an untrusted folder.' },
  ])
  assert.ok(!(await session.calls()).flat().includes('gone'), 'a value it does not list is never sent')
})

test('an older list answers nothing: its value holds, unless the agent reports another mode', async (t) => {
  const lists = { modes: modes('default', ['default', 'plan', 'yolo']), models: models('auto', ['auto', 'pro']) }
  const plain = await opened(t, { session: lists, replies: { 'session/set_mode': { before: [{ update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '[MODE_UPDATE] plan' } } }] } } })
  const chosen = { model: 'pro', mode: 'plan' }
  assert.deepEqual(await plain.apply(chosen), { config: config(chosen), kept: [] })
  assert.deepEqual(await plain.calls(), [['set_model', 'pro'], ['set_mode', 'plan']])
  assert.deepEqual(plain.values(), { 'legacy-model': 'pro', 'legacy-mode': 'plan' })

  const reporting = await opened(t, { session: lists, replies: { 'session/set_mode': { before: [{ update: { sessionUpdate: 'current_mode_update', currentModeId: 'default' } }] } } })
  const { config: applied, kept } = await reporting.apply({ mode: 'yolo' })
  assert.deepEqual([applied.mode, kept], ['default', [{ requested: 'YOLO', kept: 'DEFAULT', reason: null }]])

  const refusing = await opened(t, { session: lists, replies: { 'session/set_mode': { error: { code: -32602, message: 'Unknown mode' } } } })
  assert.deepEqual((await refusing.apply({ mode: 'yolo' })).kept, [{ requested: 'YOLO', kept: 'DEFAULT', reason: 'Unknown mode' }])

  const falling = { before: [{ update: { sessionUpdate: 'current_mode_update', currentModeId: 'plan' } }], error: { code: -32602, message: 'Not here' } }
  const moved = await opened(t, { session: lists, replies: { 'session/set_mode': falling } })
  assert.deepEqual((await moved.apply({ mode: 'yolo' })).kept, [{ requested: 'YOLO', kept: 'PLAN', reason: 'Not here' }], 'what it reported before it refused')

  const mixed = await opened(t, { session: { modes: lists.modes, configOptions: [select('model', 'model', 'small', ['small', 'large'])] } })
  assert.deepEqual((await mixed.apply({ model: 'large', mode: 'yolo' })).kept, [])
  assert.deepEqual(mixed.values(), { model: 'large', 'legacy-mode': 'yolo' }, 'an answer about the options says nothing of the older list')
})

test('an agent that dies while its options are applied is not a refusal', async (t) => {
  const session = await opened(t, { session: { modes: modes('ask', ['ask', 'auto']) }, replies: { 'session/set_mode': { before: [{ exit: 1 }] } } })
  await assert.rejects(session.apply({ mode: 'auto' }), /scripted stopped \(code 1\)/u)
})

test('what the agent reports between turns is followed', () => {
  const options = new SessionOptions({ configOptions: [select('model', 'model', 'small', ['small', 'large']), select('mode', 'mode', 'act', ['plan', 'act'])], modes: modes('act', ['plan', 'act']) })
  const values = () => options.current.map(({ id, current }) => [id, current])
  options.update({ sessionUpdate: 'current_mode_update', currentModeId: 'plan' })
  assert.deepEqual(values(), [['model', 'small'], ['mode', 'plan']])
  options.update({ sessionUpdate: 'current_mode_update', currentModeId: 'https://example.com/modes#act' })
  assert.deepEqual(values(), [['model', 'small'], ['mode', 'plan']], 'a name its options do not have')
  options.update({ sessionUpdate: 'config_option_update', configOptions: [select('model', 'model', 'large', ['large'])] })
  assert.deepEqual(values(), [['model', 'large']], 'the whole state, without the older list it replaced')
  options.update({ sessionUpdate: 'config_option_update' })
  options.update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'x' } })
  assert.deepEqual(values(), [['model', 'large']])

  const older = new SessionOptions({ modes: modes('act', ['plan', 'act']) })
  older.update({ sessionUpdate: 'current_mode_update', currentModeId: 'review' })
  assert.deepEqual(older.current.map(({ current }) => current), ['review'], 'the only channel of the older list, so its word is taken')
})
