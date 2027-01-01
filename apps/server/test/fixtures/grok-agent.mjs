#!/usr/bin/env node
// Deterministic fake `grok agent stdio`: Grok Build 1.0.122 ACP without models or networking.
//
// Prompts `fixture:{"steps":[…]}` play scenarios: each step emits
// an update (`update`, under `session` for a sub-agent's), raw notification (`notify`), client request
// (`permission` for `session/request_permission`, `request` otherwise, with
// journaled responses), consumption outside the prompt (`consume`, e.g. a background
// sub-agent), a turn Grok runs by itself once idle (`wake`: `{promptId, steps, usage}`,
// ended by `turn_completed`, cancelled by `session/cancel`), or pause (`wait`). `later`
// steps play after the prompt answered.
// `session/prompt` responses carry scenario `stopReason` and `usage`; the session totals
// of `_x.ai/session/usage` take in `spent` (default `usage`) and every `consume`, like
// Grok's own. `FIXTURE_NO_SESSION_USAGE=1` plays a CLI without those totals,
// `FIXTURE_SESSION_USAGE_FAILS=n` one whose nth reading fails.
import { appendFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'

if (process.argv.includes('--version')) {
  console.log('grok 1.0.122 (fixture)')
  process.exit(0)
}

// `grok login --device-auth` and `grok logout` as probed on 1.0.62: URL and code,
// then authentication written to `$GROK_HOME/auth.json`. `FIXTURE_LOGIN=fail` simulates
// rejections; `FIXTURE_LOGIN_DELAY` simulates user confirmation delays.
const grokHome = process.env.GROK_HOME ?? process.cwd()
if (process.argv[2] === 'login') {
  process.stdout.write('To sign in, open this URL in your browser:\n\n  \x1b[1mhttps://accounts.x.ai/oauth2/device?user_code=W68V-VRXD\x1b[0m\n\n')
  process.stdout.write('Confirm this code in your browser:\n\n  W68V-VRXD\n\nWaiting for authorization...\n')
  setTimeout(() => {
    if (process.env.FIXTURE_LOGIN === 'fail') {
      process.stderr.write('Error: authorization denied\n')
      process.exit(1)
    }
    writeFileSync(`${grokHome}/auth.json`, '{"fixture":true}')
    process.stdout.write('\x1b[K\u2713 Signed in as fixture@example.com\n')
    process.exit(0)
  }, Number(process.env.FIXTURE_LOGIN_DELAY ?? 50))
} else if (process.argv[2] === 'logout') {
  appendFileSync(`${grokHome}/logout.log`, 'logout\n')
  process.exit(0)
}

// Beside scripts rather than cwd: catalogs launch CLIs from HOME,
// where these traces do not belong.
const here = dirname(process.argv[1])
writeFileSync(join(here, 'launch.json'), JSON.stringify({
  args: process.argv.slice(2),
  env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith('GROK_'))),
  pid: process.pid,
}))

const record = (entry) => appendFileSync(join(here, 'rpc.jsonl'), `${JSON.stringify(entry)}\n`)
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
const notify = (method, params) => send({ jsonrpc: '2.0', method, params })

// The account's list: only those carry `contextWindows` (probed on 1.0.62 and 1.0.94).
const MODELS = {
  currentModelId: 'grok-test',
  availableModels: [
    { modelId: 'grok-test', name: 'Grok Test', description: 'fixture', _meta: { totalContextTokens: 1000, contextWindows: [1000], reasoningEffort: 'high', reasoningEfforts: [
      { id: 'high', value: 'high', label: 'High', default: true }, { id: 'low', value: 'low', label: 'Low', default: false },
    ] } },
    { modelId: 'grok-fast', name: 'Grok Fast', _meta: { totalContextTokens: 2000, contextWindows: [2000], reasoningEfforts: [] } },
  ],
}

// `FIXTURE_STALE_MODELS=1`: a stale `models_cache.json`. `initialize` gives the list built into the
// binary, and the account's arrives 50 ms later in `_x.ai/models/update`. Until then, sessions
// only know the built-in models: `session/new` falls back to its default for any other, and
// `session/set_config_option` refuses them with -32602, as Grok does.
const BUILT_IN = {
  currentModelId: 'grok-builtin',
  availableModels: [{ modelId: 'grok-builtin', name: 'Grok Built-in', _meta: { totalContextTokens: 5000, reasoningEfforts: [] } }],
}
let listing = process.env.FIXTURE_STALE_MODELS ? BUILT_IN : MODELS
const known = (id) => listing.availableModels.find((entry) => entry.modelId === id)

const configOptions = (model, effort) => [
  { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: model, options: [] },
  { id: 'reasoning_effort', name: 'Reasoning Effort', category: 'thought_level', type: 'select', currentValue: effort, options: [] },
]

let sessionId = null
let model = listing.currentModelId
let effort = 'high'
let nextRequest = 0
const pendingRequests = new Map()
let cancelled = null
const USAGE_KEYS = ['inputTokens', 'cachedReadTokens', 'cacheCreationTokens', 'outputTokens', 'costUsdTicks']
let usageReads = 0
const totals = Object.fromEntries(USAGE_KEYS.map((key) => [key, 0]))
const spend = (usage) => { for (const key of USAGE_KEYS) totals[key] += usage?.[key] ?? 0 }

// A scenario's `ignoreCancel` plays a CLI that never honours `session/cancel` (the runner's
// watchdog must close the turn); otherwise a cancel also cuts a `wait` short.
let ignoreCancel = false
const sleep = async (ms) => {
  const end = Date.now() + ms
  while (Date.now() < end && !cancelled) await new Promise((resolve) => setTimeout(resolve, Math.min(10, end - Date.now())))
}

async function playSteps(steps) {
  for (const step of steps) {
    if (cancelled) break
    // The process dies mid-turn with this code (runner contract).
    if (step.exit !== undefined) { process.stdout.write('', () => process.exit(step.exit)); await new Promise(() => {}) }
    if (step.wait) await sleep(step.wait)
    else if (step.consume) spend(step.consume)
    else if (step.wake) await wake(step.wake)
    else if (step.update) notify('session/update', { sessionId: step.session ?? sessionId, update: step.update, ...(step.meta ? { _meta: step.meta } : {}) })
    else if (step.notify) notify(step.notify, step.params)
    else if (step.permission || step.request) {
      const requestId = nextRequest++
      const answer = new Promise((resolve) => pendingRequests.set(requestId, resolve))
      const method = step.permission ? 'session/request_permission' : step.request.method
      send({ jsonrpc: '2.0', id: requestId, method, params: { sessionId, ...(step.permission ?? step.request.params) } })
      record({ answer: { method, result: await answer } })
    }
    // Asked without waiting for the answer: the process may die before it comes (runner contract).
    else if (step.prompt) send({ jsonrpc: '2.0', id: nextRequest++, method: 'session/request_permission', params: { sessionId, ...step.prompt } })
  }
}

async function wake({ promptId, steps = [], usage = {} }) {
  cancelled = null
  await playSteps(steps)
  const stopReason = cancelled ? 'cancelled' : 'end_turn'
  cancelled = null
  spend(usage)
  notify('_x.ai/session_notification', { sessionId, update: { sessionUpdate: 'turn_completed', prompt_id: promptId, stop_reason: stopReason, usage } })
}

async function play(id, scenario) {
  ignoreCancel = scenario.ignoreCancel === true
  await playSteps(scenario.steps ?? [])
  const stopReason = cancelled ? 'cancelled' : (scenario.stopReason ?? 'end_turn')
  cancelled = null
  spend(scenario.spent ?? scenario.usage)
  send({ jsonrpc: '2.0', id, result: { stopReason, _meta: { usage: scenario.usage ?? {} } } })
  await playSteps(scenario.later ?? [])
}

if (process.env.FIXTURE_EXIT_MARKER === '1') {
  // Native history can still be flushed after the client sends EOF.
  process.stdin.once('end', () => setTimeout(() => writeFileSync(join(here, 'stopped'), 'ok'), 60))
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line)
  if (message.method === undefined) {
    pendingRequests.get(message.id)?.(message.result ?? message.error)
    pendingRequests.delete(message.id)
    return
  }
  record({ method: message.method, params: message.params })
  const reply = (result) => send({ jsonrpc: '2.0', id: message.id, result })
  switch (message.method) {
    case 'initialize':
      if (listing === BUILT_IN) setTimeout(() => { listing = MODELS; notify('_x.ai/models/update', MODELS) }, 50)
      return reply({
        protocolVersion: 1,
        agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {}, close: {} } },
        authMethods: [],
        _meta: { modelState: listing, availableCommands: [{ name: 'compact', description: 'Compact', input: null }, { name: 'goal', description: 'Goal', input: { hint: '<objective>' } }] },
      })
    case 'session/new':
    case 'session/resume':
      sessionId = message.params.sessionId ?? 'ses_fixture'
      model = known(message.params._meta?.modelId) ? message.params._meta.modelId : listing.currentModelId
      effort = message.params._meta?.reasoningEffort ?? effort
      notify('session/update', { sessionId, update: { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact', description: 'Compact' }] } })
      notify('_x.ai/mcp/server_status', { sessionId, name: 'declared', source: 'local', status: 'ready', reason: 'initialized', tools: null })
      return reply({ ...(message.method === 'session/new' ? { sessionId } : {}), models: listing, configOptions: configOptions(model, effort) })
    case 'session/set_config_option': {
      const { configId, value } = message.params
      const efforts = (known(model)?._meta.reasoningEfforts ?? []).map((entry) => entry.id)
      const refused = configId === 'model' ? !known(value) : configId === 'reasoning_effort' && efforts.length > 0 && !efforts.includes(value)
      if (refused) return send({ jsonrpc: '2.0', id: message.id, error: { code: -32602, message: 'Invalid params', data: configId === 'model' ? 'unknown model id' : 'unknown reasoning_effort value' } })
      if (configId === 'model') model = value
      if (configId === 'reasoning_effort') effort = value
      return reply({ configOptions: configOptions(model, effort) })
    }
    case 'session/prompt': {
      const text = message.params.prompt.map((block) => block.text ?? '').join('\n')
      const marker = text.indexOf('fixture:')
      // JSON on the marker's line: Sillage may add its context after the prompt.
      // UI checks can bind a scenario to a natural prompt without displaying the steps in the thread.
      const named = process.env.FIXTURE_NAMED_PROMPT ? JSON.parse(process.env.FIXTURE_NAMED_PROMPT) : null
      const scenario = marker >= 0 ? JSON.parse(text.slice(marker + 'fixture:'.length).split('\n')[0])
        : named?.match && text.includes(named.match) ? named : { steps: [] }
      void play(message.id, scenario)
      return
    }
    case 'session/cancel':
      if (!ignoreCancel) cancelled = true
      return
    case 'session/set_mode':
      notify('session/update', { sessionId, update: { sessionUpdate: 'current_mode_update', currentModeId: message.params.modeId } })
      return reply({})
    case '_x.ai/interject':
      return reply({ result: { status: 'queued' } })
    // Like 1.0.106: one answer, no notification.
    case '_x.ai/btw':
      return reply({ result: { answer: `answer to ${message.params.question}` } })
    case '_x.ai/compact_conversation':
      notify('_x.ai/session_notification', { sessionId, update: { sessionUpdate: 'auto_compact_completed', tokens_before: 900, tokens_after: 300 } })
      return reply({})
    case 'authenticate':
      if (message.params.methodId === 'xai.api_key' && process.env.XAI_API_KEY) {
        writeFileSync(`${grokHome}/auth.json`, JSON.stringify({ apiKey: '***' }))
        return reply({})
      }
      return send({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: 'Authentication required' } })
    case '_x.ai/billing':
      return reply({
        config: { creditUsagePercent: 8, currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: '2026-10-12T22:23:39Z', end: '2026-10-19T22:23:39Z' },
          onDemandCap: { val: 2000 }, onDemandUsed: { val: 500 }, prepaidBalance: {} },
        subscription_tier: 'X Premium',
      })
    case '_x.ai/session/usage':
      usageReads++
      if (process.env.FIXTURE_NO_SESSION_USAGE || usageReads === Number(process.env.FIXTURE_SESSION_USAGE_FAILS)) return send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } })
      return reply({ usage: { ...totals, totalTokens: totals.inputTokens + totals.outputTokens, modelUsage: {} } })
    case '_x.ai/session/fork':
      return reply({ newSessionId: 'ses_forked', parentSessionId: message.params.sourceSessionId })
    default:
      if (message.id !== undefined) reply({})
  }
})
