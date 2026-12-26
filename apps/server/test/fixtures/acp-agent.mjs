#!/usr/bin/env node
// An agent an administrator added, speaking ACP as the ten probed for docs/ACP-AGENTS.md do. No
// network, no model, no account. `acp-agent.mjs <scenario.json>`: the file says all that it does,
// and `trace.jsonl` beside it receives the launch, every frame sent to it and every answer to what
// it asked. An empty scenario is an agent that announces nothing and answers every prompt.
//
// The scenario, every key optional:
//   delay         milliseconds before it reads its input
//   stderr, exit  text written at start, and the code it leaves with at once
//   orphan        starts a child that ignores SIGTERM and holds its stderr; its PID is traced
//   deaf          stays after the end of its input, as gemini does with a live MCP server
//   env           names of the variables to trace with the launch
//   initialize    laid over the answer to `initialize`
//   signIn        {error, variable, kept}: opening a session answers `error` until `authenticate` was called or the variable
//                 is set; with `kept`, a sign-in holds for the starts that follow, as it does for the agents that write it down
//   login         {args, screen, code}: started with a command line that ends with `args`, it signs in at its terminal instead:
//                 it shows `screen`, and leaves with 0 once `code` is typed, with 1 for any other line
//   session       {configOptions, modes, models} of each session; the calls that set them change them
//   commands      listed after each opening
//   titled        names the session after each prompt with its first characters, that many, as kimi does
//   mcp           {breaks: {<server>: error}, starts}: an opening given that server answers the error;
//                 with `starts`, the stdio ones are launched, otherwise they are accepted and ignored
//   replies       what a method does instead, by `<method>`, or `<method> <option ID>` for
//                 `session/set_config_option`; a list serves one call after the other, its last entry the rest
//
// A reply is {before, wait, error | result | silent, keeps, session, after}: `before` and `after`
// are steps; `keeps` answers as if the value was taken, and `session` changes the lists, as a new
// model does.
//
// A prompt starting with `fixture:{…}` (JSON on its first line) plays its `steps`, then ends with
// `stop` (default `end_turn`) and plays `after`. `cancelAfter` delays the answer to a cancellation,
// `ignoreCancel` never gives it. A step is one of:
//   {update}      a `session/update` of the session
//   {frame}       any frame, for the unknown ones and those of another session
//   {line}        a line that is no frame
//   {stderr}      text on stderr
//   {ask}         a request {method, params}, whose answer it waits for unless `detached`; an
//                 elicitation is only sent if the client announced its mode, which ACP requires
//   {call}        {id, title, kind, input, asks, sentence, output}: a tool call frame by frame as kimi 2.11.0 sends it. Its
//                 arguments are a text that grows, given as `rawInput` once it runs, under its `sentence`; before, a
//                 permission with the blocks of `asks` and nothing else about it. `detached`, the next steps do not wait
//                 With `as`, another agent sends it, `name` being the tool's own name:
//                 `goose` 1.64.0 {as, id, name, title, input, output}: all of it at once, then a permission of kind `other`
//                 `qwen` 0.31.1 {as, id, name, kind, title, input, asks, scope, sentence, output}: a first frame without its arguments, an
//                 MCP tool under the name of the one that calls it, then a permission titled `asks` and kept for `scope`, then its `sentence`
//   {steered}     waits for a message steered into the turn
//   {browser}     {address, elicit}: listens on the loopback and gives `address` to open, with where to come back and a state
//                 added, on stderr or by a URL elicitation; goes on once the browser came back with them
//   {wait}        milliseconds
//   {exit}        leaves with this code
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'

const file = process.argv[2]
const scenario = JSON.parse(readFileSync(file, 'utf8'))
// A long line shows page by page while it is written: readers take the lines that have their end.
const trace = (entry) => appendFileSync(join(dirname(file), 'trace.jsonl'), `${JSON.stringify(entry)}\n`)
const write = (frame) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...frame })}\n`)

let client = {}
const signedInFile = join(dirname(file), 'signed-in')
let signedIn = scenario.signIn?.kept === true && existsSync(signedInFile)
let sessionId
let opened = 0
let active = null
let asked = 0
const answers = new Map()
const served = new Map()
let lists = scenario.session ?? {}

const update = (value) => write({ method: 'session/update', params: { sessionId, update: value } })
const text = (words) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: words } })

async function ask({ method, params }) {
  if (method === 'elicitation/create' && !client.elicitation?.[params.mode]) return trace({ unannounced: params.mode })
  const id = `ask-${++asked}`
  write({ id, method, params: { sessionId, ...params } })
  const answer = await new Promise((resolve) => answers.set(id, resolve))
  trace({ answer })
  return answer
}

const APPROVALS = [
  { optionId: 'approve_once', name: 'Approve once', kind: 'allow_once' },
  { optionId: 'approve_always', name: 'Approve for this session', kind: 'allow_always' },
  { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
]

/** goose names its choices by their bare kind, the lasting one first. */
const KINDS = ['allow_always', 'allow_once', 'reject_once', 'reject_always'].map((kind) => ({ optionId: kind, name: kind, kind }))
/** qwen offers two lasting choices for each command and each MCP tool. */
const proceeds = (scope) => [
  { optionId: 'proceed_always_project', name: `Always Allow in project: ${scope}`, kind: 'allow_always' },
  { optionId: 'proceed_always_user', name: `Always Allow for user: ${scope}`, kind: 'allow_always' },
  { optionId: 'proceed_once', name: 'Allow', kind: 'allow_once' },
  { optionId: 'cancel', name: 'Reject', kind: 'reject_once' },
]

const words = (text) => [{ type: 'content', content: { type: 'text', text } }]
const refuses = ({ outcome }) => !/^(?:allow|proceed)/.test(outcome.optionId ?? '')

async function gooseCall({ id: toolCallId, name, title, input: rawInput, output }) {
  update({ sessionUpdate: 'tool_call', toolCallId, title, rawInput, _meta: { goose: { toolCall: { toolName: name, extensionName: name.includes('__') ? name.split('__')[0] : 'developer' } } } })
  const refused = refuses(await ask({ method: 'session/request_permission', params: { options: KINDS, toolCall: { toolCallId, kind: 'other', status: 'pending', title, rawInput } } }))
  if (!refused) update({ sessionUpdate: 'tool_call_update', toolCallId, status: 'in_progress', _meta: { toolNotification: { type: 'live_output', params: { sequence: 1, truncated: false } } } })
  update({ sessionUpdate: 'tool_call_update', toolCallId, status: refused ? 'failed' : 'completed', content: words(refused ? 'The user has declined to run this tool.' : output) })
}

async function qwenCall({ id: toolCallId, name, kind, title, input: rawInput, asks, scope, sentence, output }) {
  const shown = { content: [], locations: [], kind }
  const next = (changes) => update({ sessionUpdate: 'tool_call_update', toolCallId, ...changes })
  update({ sessionUpdate: 'tool_call', toolCallId, status: 'pending', title, ...shown, rawInput: {}, _meta: { toolName: name.startsWith('mcp__') ? 'tool_call' : name, provenance: 'builtin', phase: 'preparing' } })
  const refused = refuses(await ask({ method: 'session/request_permission', params: { options: proceeds(scope), toolCall: { toolCallId, status: 'pending', title: asks, ...shown, rawInput, _meta: { toolName: name } } } }))
  if (!refused) {
    next({ status: 'in_progress', title: sentence, ...shown, rawInput, _meta: { toolName: name } })
    next({ _meta: { toolLifecycle: { v: 1, kind: 'tool', callId: toolCallId, toolName: name, phase: 'started' } } })
  }
  next({ status: refused ? 'failed' : 'completed', content: words(refused ? `Tool "${name}" was canceled by the user.` : output), _meta: { toolName: name } })
}

async function kimiCall({ id: toolCallId, title, kind, input, asks, sentence = title, output }) {
  const next = (changes) => update({ sessionUpdate: 'tool_call_update', toolCallId, ...changes })
  update({ sessionUpdate: 'tool_call', toolCallId, title, kind, status: 'pending', content: words('') })
  const written = JSON.stringify(input)
  for (const end of [2, Math.ceil(written.length / 2), written.length]) next({ status: 'in_progress', content: words(written.slice(0, end)) })
  const answer = asks && await ask({ method: 'session/request_permission', params: { options: APPROVALS, toolCall: { toolCallId, title, content: asks.flatMap((block) => (typeof block === 'string' ? words(block) : block)) } } })
  next({ title: sentence, kind, status: 'in_progress', rawInput: input, content: words(written) })
  const refused = answer && !answer.outcome.optionId?.startsWith('approve')
  const said = refused ? `Tool "${title}" was not run because the user rejected the approval request.` : output
  if (!refused) next({ content: words(said) })
  next({ status: refused ? 'failed' : 'completed', content: words(said), rawOutput: said })
}

const CALLS = { goose: gooseCall, qwen: qwenCall }

function signIn() {
  signedIn = true
  if (scenario.signIn?.kept) writeFileSync(signedInFile, '')
}

async function browse({ address, elicit }) {
  const state = `state-${process.pid}`
  const { promise, resolve } = Promise.withResolvers()
  const server = createServer((request, response) => {
    trace({ browser: request.url })
    const { pathname, searchParams } = new URL(request.url, 'http://localhost')
    const returned = pathname === '/callback' && searchParams.get('state') === state && searchParams.get('code') !== 'refused'
    response.writeHead(returned ? 200 : 400).end()
    if (returned) resolve()
  })
  await new Promise((listening) => server.listen(0, '127.0.0.1', listening))
  const url = new URL(address)
  url.searchParams.set('redirect_uri', `http://127.0.0.1:${server.address().port}/callback`)
  url.searchParams.set('state', state)
  if (elicit) await ask({ method: 'elicitation/create', params: { mode: 'url', elicitationId: 'sign-in', url: url.href, message: elicit } })
  else process.stderr.write(`Open ${url.href} in your browser.\n`)
  await promise
  server.close()
}

async function play(steps = [], alive = () => true) {
  for (const step of steps) {
    if (!alive()) return
    if (step.update) update(step.update)
    if (step.frame) write(step.frame)
    if (step.line) process.stdout.write(`${step.line}\n`)
    if (step.stderr) process.stderr.write(step.stderr)
    if (step.ask) {
      const answered = ask(step.ask)
      if (!step.detached) await answered
    }
    if (step.call) {
      const made = (CALLS[step.call.as] ?? kimiCall)(step.call)
      if (!step.detached) await made
    }
    if (step.steered) await active.steered.promise
    if (step.browser) await browse(step.browser)
    if (step.wait) await sleep(step.wait)
    if (step.exit !== undefined) await new Promise(() => process.stdout.write('', () => process.exit(step.exit)))
  }
}

/** The reply of the scenario for this call, if it has one. */
function scripted(method, { configId }) {
  const key = [`${method} ${configId}`, method].find((name) => scenario.replies?.[name])
  if (!key) return {}
  const uses = served.get(key) ?? 0
  served.set(key, uses + 1)
  const replies = [scenario.replies[key]].flat()
  return replies[Math.min(uses, replies.length - 1)]
}

function startServer({ command, args, env }) {
  const server = spawn(command, args, { env: { ...process.env, ...Object.fromEntries(env.map(({ name, value }) => [name, value])) }, stdio: ['pipe', 'ignore', 'inherit'] })
  server.on('error', () => {})
  server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'scripted', version: '1' } } })}\n`)
}

const refused = (message) => ({ error: { code: -32602, message: `Invalid params: ${message}` } })

function open({ mcpServers }) {
  if (scenario.signIn && !signedIn && !process.env[scenario.signIn.variable]) return { error: scenario.signIn.error }
  if (!Array.isArray(mcpServers)) return refused('mcpServers is required')
  const broken = mcpServers.find(({ name }) => scenario.mcp?.breaks?.[name])
  if (broken) return { error: scenario.mcp.breaks[broken.name] }
  if (scenario.mcp?.starts) mcpServers.filter(({ command }) => command).forEach(startServer)
  return { result: { sessionId, ...lists } }
}

function setOption({ configId, value }, { keeps }) {
  const option = lists.configOptions?.find(({ id }) => id === configId)
  if (!option) return refused(`Unknown config option: ${configId}`)
  const listed = option.type === 'boolean' ? typeof value === 'boolean' : option.options.flatMap((entry) => entry.options ?? [entry]).some((entry) => entry.value === value)
  if (!listed) return refused(`Unknown value: ${value}`)
  if (!keeps) lists = { ...lists, configOptions: lists.configOptions.map((entry) => (entry === option ? { ...entry, currentValue: value } : entry)) }
  return { result: { configOptions: lists.configOptions } }
}

/** What each method does when the scenario says nothing. */
const METHODS = {
  initialize: ({ clientCapabilities }) => {
    client = clientCapabilities
    return { result: { protocolVersion: 1, agentCapabilities: {}, agentInfo: { name: 'scripted', title: 'Scripted agent', version: '1.0.0' }, authMethods: [], ...scenario.initialize } }
  },
  authenticate: () => {
    signIn()
    return { result: {} }
  },
  'session/new': open,
  'session/load': open,
  'session/resume': open,
  'session/set_config_option': setOption,
  // As most agents do: `{}` for any value, and no word of what is in force.
  'session/set_mode': () => ({ result: {} }),
  'session/set_model': () => ({ result: {} }),
  'session/list': () => ({ result: { sessions: [] } }),
  'session/delete': () => ({ result: {} }),
  '_session/steering': () => {
    if (!active) return { result: { outcome: 'promptRequired', reason: 'noRunningTurn' } }
    active.steered.resolve()
    // What it says next leaves in the write that answers.
    process.stdout.cork()
    setImmediate(() => process.stdout.uncork())
    return { result: { outcome: 'injected' } }
  },
}

async function prompt(id, blocks) {
  const [first] = blocks.filter(({ type }) => type === 'text')
  const script = first.text.startsWith('fixture:') ? JSON.parse(first.text.slice('fixture:'.length).split('\n')[0]) : { steps: [{ update: text('Fixture reply.') }] }
  active = { id, script, steered: Promise.withResolvers() }
  if (scenario.titled) update({ sessionUpdate: 'session_info_update', title: blocks.flatMap((block) => block.text ?? []).join('\n').replaceAll(/\s+/g, ' ').slice(0, scenario.titled) })
  const running = () => active?.id === id
  await play(script.steps, running)
  if (!running()) return
  active = null
  write({ id, result: { stopReason: script.stop ?? 'end_turn' } })
  await play(script.after)
}

async function cancel() {
  // The prompt it stops may have come in the same read, and not have started yet.
  await sleep(0)
  if (!active || active.script.ignoreCancel) return
  const { id, script } = active
  active = null
  if (script.cancelAfter) await sleep(script.cancelAfter)
  write({ id, result: { stopReason: 'cancelled' } })
}

async function answer({ id, method, params = {} }) {
  if (method === 'session/cancel') return cancel()
  const opens = METHODS[method] === open
  // Updates sent before the answer already carry the session's ID.
  if (opens) sessionId = params.sessionId ?? `session-${process.pid}-${++opened}`
  const reply = scripted(method, params)
  await play(reply.before)
  if (reply.wait) await sleep(reply.wait)
  if (reply.silent) return
  if (reply.session) lists = { ...lists, ...reply.session }
  if (method === 'session/prompt' && !reply.error) return prompt(id, params.prompt)
  const { error, result } = reply.error || reply.result ? reply
    : METHODS[method]?.(params, reply) ?? { error: { code: -32601, message: `"Method not found": ${method}`, data: { method } } }
  write({ id, ...(error ? { error } : { result }) })
  await play(reply.after)
  if (opens && !error && scenario.commands) update({ sessionUpdate: 'available_commands_update', availableCommands: scenario.commands })
}

trace({ launch: { pid: process.pid, args: process.argv.slice(3), cwd: process.cwd(), env: Object.fromEntries((scenario.env ?? []).map((name) => [name, process.env[name] ?? null])) } })
if (scenario.orphan) {
  // It gives up by itself in the end, for the test that failed to stop it.
  const child = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); setTimeout(() => {}, 60_000)"], { stdio: ['ignore', 'ignore', 'inherit'] })
  trace({ orphan: child.pid })
}
if (scenario.stderr) process.stderr.write(scenario.stderr)
if (scenario.exit !== undefined) process.exit(scenario.exit)
if (scenario.delay) await sleep(scenario.delay)
if (scenario.deaf) setInterval(() => {}, 60_000)

const { login } = scenario
if (login && isDeepStrictEqual(process.argv.slice(-login.args.length), login.args)) {
  process.stdout.write(login.screen)
  // A terminal hands over a whole line.
  const [typed] = await once(process.stdin.setEncoding('utf8'), 'data')
  if (typed.trim() !== login.code) process.exit(1)
  signIn()
  process.exit(0)
}

// Not `readline`, which on Node 24 cuts a line at U+2028.
let rest = ''
process.stdin.setEncoding('utf8').on('data', (chunk) => {
  const lines = (rest + chunk).split('\n')
  rest = lines.pop()
  for (const line of lines) {
    const frame = JSON.parse(line)
    trace({ received: frame })
    if (frame.method) void answer(frame)
    else {
      answers.get(frame.id)?.(frame.result ?? { error: frame.error })
      answers.delete(frame.id)
    }
  }
}).on('end', () => { if (!scenario.deaf) process.exit(0) })
